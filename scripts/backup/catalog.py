"""Small per-snapshot files, partitioned by UTC hour; no database or inventory scan."""

import datetime as dt
import fcntl
import hashlib
import json
import math
import os
from pathlib import Path
import re
import secrets
import tempfile


APP_ROLE = "new-api:application"
LOG_ROLE = "new-api:logs"
LOG_NODE_PREFIX = "new-api:logs-node:"
NODE_PREFIX = "new-api:node:"
SNAPSHOT_ID = re.compile(r"[0-9a-f]{64}\Z")
MAX_CANDIDATES = 5000
MAX_READ_BYTES = 8 * 1024 * 1024
MAX_ENTRY_BYTES = 64 * 1024
QUERY_ERRORS = frozenset({
    "Invalid snapshot filters", "Invalid numeric filter", "Numeric filter is out of range",
    "Date filters require an ISO timestamp with a timezone", "Filter minimum must not exceed maximum",
    "Choose a date range of at most 31 days, or search for a complete snapshot ID",
    "Too many snapshots in this range; narrow the date range or select a backup type",
    "Snapshot metadata in this range is too large; narrow the date range or select a backup type",
    "The local snapshot index is damaged; rebuild it with the backup import command",
})


class CatalogError(ValueError):
    pass


def timestamp(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            return None
        epoch = parsed.timestamp()
        dt.datetime.fromtimestamp(epoch, dt.timezone.utc)
        return epoch
    except (ValueError, OverflowError):
        return None


def normalize_snapshot(raw, config):
    if not isinstance(raw, dict):
        return None
    snapshot_id, tags = raw.get("id"), raw.get("tags")
    if (not isinstance(snapshot_id, str) or not SNAPSHOT_ID.fullmatch(snapshot_id)
            or raw.get("hostname") != config.host or not isinstance(tags, list) or len(tags) > 64
            or not all(isinstance(tag, str) and len(tag) <= 512 for tag in tags) or config.tag not in tags
            or ((APP_ROLE in tags) == (LOG_ROLE in tags)) or timestamp(raw.get("time")) is None):
        return None
    paths = raw.get("paths")
    if (not isinstance(paths, list) or len(paths) > 256
            or not all(isinstance(path, str) and len(path) <= 4096 for path in paths)):
        return None
    summary = raw.get("summary")
    summary = summary if isinstance(summary, dict) else {}
    start, end = summary.get("backup_start") or raw["time"], summary.get("backup_end")
    start_epoch, end_epoch = timestamp(start), timestamp(end)
    duration = round(end_epoch - start_epoch, 3) if start_epoch is not None and end_epoch is not None and end_epoch >= start_epoch else None
    excludes = raw.get("excludes", [])
    if not isinstance(excludes, list) or len(excludes) > 256:
        return None
    node_tags = [tag.removeprefix(NODE_PREFIX) for tag in tags if tag.startswith(NODE_PREFIX)]
    log_nodes = [tag.removeprefix(LOG_NODE_PREFIX) for tag in tags if tag.startswith(LOG_NODE_PREFIX)]
    if (len(node_tags) > 1 or len(log_nodes) > 1
            or any(not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", value) for value in node_tags + log_nodes)
            or (node_tags and log_nodes and node_tags != log_nodes)
            or (LOG_ROLE in tags and node_tags and not log_nodes)
            or (APP_ROLE in tags and log_nodes)):
        return None
    node_id = (node_tags or log_nodes or [None])[0]
    item = {
        "id": snapshot_id, "short_id": snapshot_id[:8], "kind": "logs" if LOG_ROLE in tags else "application",
        "time": raw["time"], "hostname": raw["hostname"], "node_id": node_id,
        "tags": tags, "paths": paths,
        "backup_start": start if start_epoch is not None else None,
        "backup_end": end if end_epoch is not None else None, "duration_seconds": duration,
        "excludes": [value for value in excludes if isinstance(value, str) and len(value) <= 4096],
    }
    for key, source in (("files", "total_files_processed"), ("total_bytes", "total_bytes_processed"),
                        ("added_bytes", "data_added_packed")):
        value = summary.get(source)
        item[key] = value if isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= 2**63 - 1 else None
    return item


def catalog_identity(config):
    """Return the identity shared by every node in one backup deployment.

    The runtime status identity includes the execution mode and node ID because
    those values describe one scheduler instance.  The snapshot catalog has a
    wider scope: a writer and log-only replicas use the same repository and
    must be able to index the same application and per-node log snapshots.
    Keep only the repository endpoint and deployment labels here so a local
    index rebuilt on a writer can contain snapshots created by all nodes.
    """
    env = getattr(config, "env", {})
    repository = env.get("BACKUP_REPOSITORY", "")
    endpoint_name = "BACKUP_S3_ENDPOINT" if repository.startswith("rclone:s3:") else "BACKUP_OSS_ENDPOINT"
    value = [repository, env.get(endpoint_name, "").lower(),
             getattr(config, "host", env.get("BACKUP_HOST", "newapi")),
             getattr(config, "tag", env.get("BACKUP_TAG", "new-api"))]
    return hashlib.sha256(json.dumps(value, separators=(",", ":")).encode()).hexdigest()


def index_root(config):
    return config.state / "catalog" / catalog_identity(config)


def atomic_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, prefix=".index-", delete=False) as output:
            temporary = Path(output.name)
            json.dump(value, output, ensure_ascii=False, allow_nan=False)
            output.flush()
            os.fsync(output.fileno())
        temporary.replace(path)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def metadata(config):
    try:
        path = index_root(config) / "metadata.json"
        with path.open("rb") as source:
            raw = source.read(16385)
        data = json.loads(raw) if len(raw) <= 16384 else {}
        data = data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        data = {}
    return {
        "updated_at": data.get("updated_at") if timestamp(data.get("updated_at")) is not None else None,
        "coverage": "complete" if data.get("coverage") == "complete" else "partial",
        "imported_at": data.get("imported_at") if timestamp(data.get("imported_at")) is not None else None,
        "refreshing": False, "stale": False, "error": None,
        "total": None, "application_count": None, "logs_count": None, "scope": "index",
    }


def update_metadata(config, coverage=None, imported=False):
    root = index_root(config)
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (root / "metadata.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        previous = metadata(config)
        now = dt.datetime.now(dt.timezone.utc).isoformat()
        atomic_json(root / "metadata.json", {
            "updated_at": now, "coverage": coverage if coverage is not None else previous["coverage"],
            "imported_at": now if imported else previous["imported_at"],
        })


def mark_import_complete(config):
    update_metadata(config, coverage="complete", imported=True)


def mark_partial(config):
    update_metadata(config, coverage="partial")


def entry_path(config, item):
    at = dt.datetime.fromtimestamp(timestamp(item["time"]), dt.timezone.utc)
    filename = at.strftime("%Y%m%dT%H%M%S.%fZ-") + item["id"] + ".json"
    return index_root(config) / item["kind"] / at.strftime("%Y-%m-%d") / at.strftime("%H") / filename


def record(config, raw_receipt):
    item = normalize_snapshot(raw_receipt, config)
    if item is None:
        return None
    data = json.dumps(item, ensure_ascii=False, allow_nan=False).encode()
    if len(data) > MAX_ENTRY_BYTES:
        raise CatalogError("Snapshot metadata in this range is too large; narrow the date range or select a backup type")
    path = entry_path(config, item)
    atomic_json(path, item)
    direct = index_root(config) / "ids" / item["id"][:2] / (item["id"] + ".json")
    direct.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = direct.parent / (".link-" + secrets.token_hex(16))
    try:
        os.link(path, temporary)
        temporary.replace(direct)
    finally:
        temporary.unlink(missing_ok=True)
    update_metadata(config)
    return item


def read_entry(config, path):
    try:
        if path.is_symlink():
            raise ValueError()
        with path.open("rb") as source:
            data = source.read(MAX_ENTRY_BYTES + 1)
        if len(data) > MAX_ENTRY_BYTES:
            raise ValueError()
        value = json.loads(data)
        if not isinstance(value, dict):
            raise ValueError()
        raw = {key: value.get(key) for key in ("id", "hostname", "time", "tags", "paths", "excludes")}
        raw["summary"] = {"backup_start": value.get("backup_start"), "backup_end": value.get("backup_end"),
                          "total_files_processed": value.get("files"), "total_bytes_processed": value.get("total_bytes"),
                          "data_added_packed": value.get("added_bytes")}
        item = normalize_snapshot(raw, config)
        if item is None or not path.name.endswith(item["id"] + ".json"):
            raise ValueError()
        return item, len(data)
    except FileNotFoundError:
        return None, 0
    except (OSError, ValueError):
        raise CatalogError("The local snapshot index is damaged; rebuild it with the backup import command") from None


def detail(config, snapshot_id):
    if not isinstance(snapshot_id, str) or not SNAPSHOT_ID.fullmatch(snapshot_id):
        return None
    item, _ = read_entry(config, index_root(config) / "ids" / snapshot_id[:2] / (snapshot_id + ".json"))
    if item is None:
        return None
    return restore_details(config, item)


def restore_details(config, item):
    """Build commands using the CLI's default local-node recovery boundary."""
    destination = item["kind"] + "-" + item["short_id"]
    reason = None
    if item["kind"] == "logs":
        node_id = item.get("node_id")
        if not node_id:
            reason = "This log snapshot has no source node tag and cannot be restored safely"
        elif node_id != config.node_id:
            reason = "This log snapshot belongs to another node; restore it on its source node or explicitly select --node in the CLI"
        action = "restore-logs"
    else:
        if config.mode == "logs-only":
            reason = "Application restore requires a database or recovery node"
        action = "restore-files"
    # Never silently override the configured node in a copied panel command.
    command = "" if reason else (
        "docker compose --profile backup run --rm --no-deps "
        f"-v ./restore:/restore backup {action} {item['id']} /restore/{destination}")
    return {**item, "restore_command": command, "restore_available": reason is None,
            "restore_reason": reason}


def remove(config, snapshot_id):
    item = detail(config, snapshot_id)
    if item is None:
        return False
    entry_path(config, item).unlink(missing_ok=True)
    (index_root(config) / "ids" / snapshot_id[:2] / (snapshot_id + ".json")).unlink(missing_ok=True)
    update_metadata(config)
    return True


def validate_query(params):
    allowed = {"kind", "q", "host", "node", "tag", "path", "from", "to", "min_bytes", "max_bytes",
               "min_duration", "max_duration", "sort", "order", "page", "page_size"}
    if not isinstance(params, dict) or set(params) - allowed or any(not isinstance(value, str) or len(value) > 512 for value in params.values()):
        raise CatalogError("Invalid snapshot filters")
    kind, order, sort = params.get("kind", "all"), params.get("order", "desc"), params.get("sort", "time")
    if kind not in ("all", "application", "logs") or order not in ("asc", "desc") or sort not in ("time", "size", "duration", "files"):
        raise CatalogError("Invalid snapshot filters")
    numbers = {}
    for key, default, low, high in (("page", 1, 1, 1000000), ("page_size", 20, 1, 100),
                                   ("min_bytes", 0, 0, 2**63 - 1), ("max_bytes", 2**63 - 1, 0, 2**63 - 1),
                                   ("min_duration", 0, 0, 10**12), ("max_duration", 10**12, 0, 10**12)):
        raw = params.get(key, str(default))
        if not re.fullmatch(r"[0-9]+", raw):
            raise CatalogError("Invalid numeric filter")
        value = int(raw)
        if not low <= value <= high:
            raise CatalogError("Numeric filter is out of range")
        numbers[key] = value
    exact = params.get("q", "").strip().lower()
    exact = exact if SNAPSHOT_ID.fullmatch(exact) else None
    now = dt.datetime.now(dt.timezone.utc).timestamp()
    lower = timestamp(params["from"]) if "from" in params else None
    upper = timestamp(params["to"]) if "to" in params else None
    if ("from" in params and lower is None) or ("to" in params and upper is None):
        raise CatalogError("Date filters require an ISO timestamp with a timezone")
    upper = upper if upper is not None else now
    lower = lower if lower is not None else upper - 7 * 86400
    if lower > upper or numbers["min_bytes"] > numbers["max_bytes"] or numbers["min_duration"] > numbers["max_duration"]:
        raise CatalogError("Filter minimum must not exceed maximum")
    if not exact and upper - lower > 31 * 86400:
        raise CatalogError("Choose a date range of at most 31 days, or search for a complete snapshot ID")
    try:
        dt.datetime.fromtimestamp(lower, dt.timezone.utc)
        dt.datetime.fromtimestamp(upper + 3600, dt.timezone.utc)
    except (ValueError, OverflowError):
        raise CatalogError("Date filters require an ISO timestamp with a timezone") from None
    return {"kind": kind, "order": order, "sort": sort, "numbers": numbers, "exact": exact, "lower": lower, "upper": upper}


def query(config, params, *, direct_item=None):
    options = validate_query(params)
    kind, lower, upper = options["kind"], options["lower"], options["upper"]
    scoped = []
    if options["exact"]:
        item = direct_item if direct_item is not None else detail(config, options["exact"])
        if item is not None and (not isinstance(item, dict) or item.get("id") != options["exact"]
                                 or item.get("hostname") != config.host):
            raise CatalogError("Invalid snapshot filters")
        if item:
            scoped.append(item)
    else:
        candidates, read_bytes = 0, 0
        hour = dt.datetime.fromtimestamp(lower, dt.timezone.utc).replace(minute=0, second=0, microsecond=0)
        last = dt.datetime.fromtimestamp(upper, dt.timezone.utc)
        # Each request opens only explicitly selected UTC hour partitions.
        while hour <= last:
            for selected_kind in ((kind,) if kind != "all" else ("application", "logs")):
                directory = index_root(config) / selected_kind / hour.strftime("%Y-%m-%d") / hour.strftime("%H")
                try:
                    with os.scandir(directory) as entries:
                        for entry in entries:
                            if not entry.name.endswith(".json"):
                                continue
                            try:
                                filename_time = dt.datetime.strptime(entry.name.split("-", 1)[0], "%Y%m%dT%H%M%S.%fZ").replace(tzinfo=dt.timezone.utc)
                            except ValueError:
                                raise CatalogError("The local snapshot index is damaged; rebuild it with the backup import command") from None
                            if not lower <= filename_time.timestamp() <= upper:
                                continue
                            candidates += 1
                            if candidates > MAX_CANDIDATES:
                                raise CatalogError("Too many snapshots in this range; narrow the date range or select a backup type")
                            item, size = read_entry(config, Path(entry.path))
                            read_bytes += size
                            if read_bytes > MAX_READ_BYTES:
                                raise CatalogError("Snapshot metadata in this range is too large; narrow the date range or select a backup type")
                            if item and lower <= timestamp(item["time"]) <= upper:
                                scoped.append(item)
                except FileNotFoundError:
                    continue
            hour += dt.timedelta(hours=1)
    selected = []
    search = params.get("q", "").casefold().strip()
    numbers = options["numbers"]
    for item in scoped:
        if kind != "all" and item["kind"] != kind:
            continue
        if params.get("host") and item["hostname"] != params["host"]:
            continue
        if params.get("node") and item.get("node_id") != params["node"]:
            continue
        if params.get("tag") and params["tag"] not in item["tags"]:
            continue
        if params.get("path") and not any(params["path"].casefold() in path.casefold() for path in item["paths"]):
            continue
        if search and search not in " ".join([item["id"], item["hostname"], *item["tags"], *item["paths"]]).casefold():
            continue
        if any(key in params for key in ("min_bytes", "max_bytes")):
            if item["total_bytes"] is None or not numbers["min_bytes"] <= item["total_bytes"] <= numbers["max_bytes"]:
                continue
        if any(key in params for key in ("min_duration", "max_duration")):
            if item["duration_seconds"] is None or not numbers["min_duration"] <= item["duration_seconds"] <= numbers["max_duration"]:
                continue
        selected.append(item)
    field = {"size": "total_bytes", "duration": "duration_seconds", "files": "files", "time": "time"}[options["sort"]]
    known, unknown = [item for item in selected if item[field] is not None], [item for item in selected if item[field] is None]
    known.sort(key=lambda item: (timestamp(item[field]) if options["sort"] == "time" else item[field], item["id"]),
               reverse=options["order"] == "desc")
    selected = known + unknown
    total, page, size = len(selected), numbers["page"], numbers["page_size"]
    status = metadata(config)
    status.update(total=len(scoped), application_count=sum(item["kind"] == "application" for item in scoped),
                  logs_count=sum(item["kind"] == "logs" for item in scoped), scope="exact" if options["exact"] else "range")
    return {
        "items": [{key: value for key, value in item.items() if key not in ("excludes", "restore_command")}
                  for item in selected[(page - 1) * size:page * size]],
        "total": total, "page": page, "page_size": size, "pages": math.ceil(total / size), "catalog": status,
        "range_from": None if options["exact"] else dt.datetime.fromtimestamp(lower, dt.timezone.utc).isoformat(),
        "range_to": None if options["exact"] else dt.datetime.fromtimestamp(upper, dt.timezone.utc).isoformat(),
        "facets": {"hosts": sorted({item["hostname"] for item in scoped}),
                   "nodes": sorted({item["node_id"] for item in scoped if item.get("node_id")}),
                   "tags": sorted({tag for item in scoped for tag in item["tags"]})},
    }

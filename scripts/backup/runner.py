#!/usr/bin/env python3
"""Online PostgreSQL/file backups. This process never controls application containers."""

import argparse
import contextlib
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


class BackupError(Exception):
    """Messages are deliberately safe to persist: never include subprocess stderr."""

    def __init__(self, message, retryable=False, exit_code=None):
        super().__init__(message)
        self.retryable = retryable
        self.exit_code = exit_code


STOPPING = False
MB = 1024 * 1024
# Snapshot roles are stable names.  They describe what a snapshot contains;
# format revisions are intentionally not encoded in tags.
APP_ROLE = "new-api:application"
LOG_ROLE = "new-api:logs"
LOG_NODE_PREFIX = "new-api:logs-node:"
NODE_PREFIX = "new-api:node:"
BACKUP_MODES = frozenset(("database-and-logs", "database-only", "logs-only"))


def stop(_signum, _frame):
    global STOPPING
    STOPPING = True


def utcnow():
    return dt.datetime.now(dt.timezone.utc).isoformat()


def integer(env, name, default, minimum=1, maximum=2**31 - 1):
    try:
        value = int(env.get(name, str(default)))
    except ValueError:
        raise BackupError(f"Invalid {name}") from None
    if not minimum <= value <= maximum:
        raise BackupError(f"Invalid {name}")
    return value


def secret(env, name, default_file=""):
    filename = env.get(name + "_FILE", default_file)
    if filename:
        try:
            value = Path(filename).read_text().rstrip("\r\n")
        except OSError:
            raise BackupError(f"Cannot read {name}_FILE") from None
    else:
        value = env.get(name, "")
    if not value:
        raise BackupError(f"Missing {name} or {name}_FILE")
    return value


def log_node_tag(node_id):
    return LOG_NODE_PREFIX + node_id


def source_node_tag(node_id):
    return NODE_PREFIX + node_id


class Config:
    def __init__(self, env=None):
        self.env = dict(os.environ if env is None else env)
        self.runtime = None
        self.state = Path(self.env.get("BACKUP_STATE_DIR", "/state")).resolve()
        self.cache = Path(self.env.get("BACKUP_CACHE_DIR", "/cache")).resolve()
        self.source = Path(self.env.get("BACKUP_SOURCE_DIR", "/source")).resolve()
        for path in (self.state, self.cache):
            if path == self.source or path in self.source.parents or self.source in path.parents:
                raise BackupError("Backup writable directories must be outside sources")
        if self.state == self.cache or self.state in self.cache.parents or self.cache in self.state.parents:
            raise BackupError("State and cache directories must be separate")
        temp_path = self.env.get("BACKUP_TEMP_DIR", str(self.cache))
        if not Path(temp_path).is_absolute():
            raise BackupError("BACKUP_TEMP_DIR must be an absolute directory")
        self.temp = Path(temp_path).resolve()
        if self.temp != self.cache:
            for directory in (self.state, self.cache, self.source):
                if self.temp == directory or self.temp in directory.parents or directory in self.temp.parents:
                    raise BackupError("BACKUP_TEMP_DIR must be separate from state, cache and sources, or equal the cache directory")
        self.timeout = integer(self.env, "BACKUP_TIMEOUT_SECONDS", 7200, maximum=86400)
        self.retries = integer(self.env, "BACKUP_RETRIES", 2, minimum=0, maximum=5)
        self.retry_delay = integer(self.env, "BACKUP_RETRY_DELAY_SECONDS", 10, maximum=300)
        self.min_free = integer(self.env, "BACKUP_MIN_FREE_MB", 1024) * MB
        self.max_dump = integer(self.env, "BACKUP_MAX_DUMP_MB", 4096) * MB
        self.max_cache = integer(self.env, "BACKUP_MAX_CACHE_MB", 512) * MB
        # PostgreSQL custom-format dumps are compressed before Restic chunks and
        # encrypts them.  Level 9 minimizes dump storage; operators can lower it
        # when backup CPU time matters more than space.
        self.db_compression = integer(self.env, "BACKUP_DB_COMPRESSION", 9, minimum=0, maximum=9)
        # Rclone uploads independent Restic pack files concurrently.  Keep this
        # bounded because each in-flight upload consumes memory in addition to
        # the cache and the container's process overhead.
        self.upload_concurrency = integer(self.env, "BACKUP_UPLOAD_CONCURRENCY", 2, minimum=1, maximum=16)
        self.host = self.env.get("BACKUP_HOST", "newapi")
        self.tag = self.env.get("BACKUP_TAG", "new-api")
        self.mode = self.env.get("BACKUP_MODE", "database-and-logs").strip().lower()
        if self.mode not in BACKUP_MODES:
            raise BackupError("BACKUP_MODE must be database-and-logs, database-only or logs-only")
        self.node_id = self.env.get("BACKUP_NODE_ID", self.env.get("NODE_NAME", self.host)).strip()
        if (not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", self.node_id)
                or self.node_id in (APP_ROLE, LOG_ROLE)):
            raise BackupError("BACKUP_NODE_ID must be a stable identifier using letters, numbers, dot, underscore or hyphen")
        include_data = self.env.get("BACKUP_INCLUDE_DATA", "false").strip().lower()
        if include_data not in ("true", "false"):
            raise BackupError("BACKUP_INCLUDE_DATA must be true or false")
        self.include_data = include_data == "true"
        if not self.host or not self.tag or "," in self.tag:
            raise BackupError("BACKUP_HOST and a single BACKUP_TAG are required")
        if self.tag in (APP_ROLE, LOG_ROLE) or self.tag.startswith((LOG_NODE_PREFIX, NODE_PREFIX)):
            raise BackupError("BACKUP_TAG must not use a reserved snapshot role or node tag")
        try:
            self.zone = ZoneInfo(self.env.get("TZ", "Asia/Shanghai"))
        except (ValueError, ZoneInfoNotFoundError):
            raise BackupError("Invalid TZ") from None
        self.schedule_mode = self.env.get("BACKUP_SCHEDULE_MODE", "daily").strip().lower()
        self.times = ()
        self.interval = 0
        if self.schedule_mode == "daily":
            # Keep existing BACKUP_TIME deployments working; the plural setting wins.
            explicit_times = self.env.get("BACKUP_TIMES", "").strip()
            times = explicit_times or self.env.get("BACKUP_TIME", "03:30")
            pattern = r"[0-9]{1,2}:[0-9]{2}" if explicit_times else r"[0-9]{1,2}:[0-9]{1,2}"
            values = []
            for value in times.split(","):
                value = value.strip()
                if not re.fullmatch(pattern, value):
                    raise BackupError("Invalid BACKUP_TIMES/BACKUP_TIME (expected comma-separated HH:MM)")
                try:
                    hour, minute = map(int, value.split(":"))
                    values.append(dt.time(hour, minute))
                except ValueError:
                    raise BackupError("Invalid BACKUP_TIMES/BACKUP_TIME (expected comma-separated HH:MM)") from None
            self.times = tuple(sorted(set(values)))
        elif self.schedule_mode == "interval":
            value = self.env.get("BACKUP_INTERVAL", "6h").strip().lower()
            match = re.fullmatch(r"([0-9]+)([mhd])", value)
            if not match:
                raise BackupError("Invalid BACKUP_INTERVAL (expected e.g. 30m, 6h or 1d)")
            self.interval = int(match.group(1)) * {"m": 60, "h": 3600, "d": 86400}[match.group(2)]
            if not 60 <= self.interval <= 30 * 86400:
                raise BackupError("BACKUP_INTERVAL must be between 1m and 30d")
        else:
            raise BackupError("BACKUP_SCHEDULE_MODE must be daily or interval")

        # A long interval must not turn an on-schedule backup unhealthy before it is due.
        # Existing explicit thresholds are still honored; daily keeps its 30-hour default.
        if self.env.get("BACKUP_HEALTH_MAX_AGE_HOURS", "").strip():
            self.health_age = integer(self.env, "BACKUP_HEALTH_MAX_AGE_HOURS", 30, maximum=8760) * 3600
        else:
            self.health_age = max(30 * 3600, self.interval + self.timeout + 3600)
        auto_init = self.env.get("BACKUP_AUTO_INIT", "true").strip().lower()
        if auto_init not in ("true", "false"):
            raise BackupError("BACKUP_AUTO_INIT must be true or false")
        self.auto_init = auto_init == "true"

    def prepare(self):
        for path in (self.state, self.cache, self.temp):
            path.mkdir(mode=0o700, parents=True, exist_ok=True)

    def repository_env(self):
        env = {key: value for key, value in self.env.items() if not key.startswith("PANEL_")}
        repository = env.get("BACKUP_REPOSITORY", "")
        if repository.startswith(("rclone:oss:", "rclone:s3:")):
            remote = repository.split(":", 2)[1]
            config_prefix = "BACKUP_" + remote.upper()
            rclone_prefix = "RCLONE_CONFIG_" + remote.upper()
            if not re.fullmatch(r"rclone:" + remote + r":[a-z0-9][a-z0-9.-]+/[^\s:]+", repository):
                raise BackupError(f"BACKUP_REPOSITORY requires an {remote.upper()} bucket and dedicated prefix")
            endpoint = env.get(config_prefix + "_ENDPOINT", "")
            if endpoint.startswith("http://"):
                if env.get("BACKUP_ALLOW_INSECURE_" + remote.upper()) != "true":
                    raise BackupError(f"HTTP {remote.upper()} endpoint is disabled; use HTTPS")
                endpoint = endpoint.removeprefix("http://")
            if not re.fullmatch(r"(?:https://)?[a-zA-Z0-9.-]+(?::[0-9]+)?", endpoint):
                raise BackupError(f"Invalid {config_prefix}_ENDPOINT")
            if env.get(config_prefix + "_ENDPOINT", "").startswith("http://"):
                endpoint = "http://" + endpoint
            provider = "Alibaba"
            if remote == "s3":
                provider = env.get("BACKUP_S3_PROVIDER", "Minio")
                if provider not in ("Minio", "Alibaba", "AWS", "Other"):
                    raise BackupError("BACKUP_S3_PROVIDER must be Minio, Alibaba, AWS or Other")
                region = env.get("BACKUP_S3_REGION", "us-east-1")
                if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9-]*", region):
                    raise BackupError("Invalid BACKUP_S3_REGION")
                path_style = env.get("BACKUP_S3_FORCE_PATH_STYLE", "true").strip().lower()
                if path_style not in ("true", "false"):
                    raise BackupError("BACKUP_S3_FORCE_PATH_STYLE must be true or false")
                env.update({
                    rclone_prefix + "_REGION": region,
                    rclone_prefix + "_FORCE_PATH_STYLE": path_style,
                    # Explicit keys and normal TLS verification are required;
                    # do not inherit an instance role or disable certificate checks.
                    rclone_prefix + "_ENV_AUTH": "false",
                    "RCLONE_NO_CHECK_CERTIFICATE": "false",
                })
            env.update({
                rclone_prefix + "_TYPE": "s3",
                rclone_prefix + "_PROVIDER": provider,
                rclone_prefix + "_ENDPOINT": endpoint,
                rclone_prefix + "_ACCESS_KEY_ID": secret(env, config_prefix + "_ACCESS_KEY_ID"),
                rclone_prefix + "_SECRET_ACCESS_KEY": secret(env, config_prefix + "_ACCESS_KEY_SECRET"),
                # Buckets are provisioned by the operator. Alibaba may reject
                # CreateBucket even for an existing accessible bucket.
                rclone_prefix + "_NO_CHECK_BUCKET": "true",
                rclone_prefix + "_UPLOAD_CONCURRENCY": str(self.upload_concurrency),
                "RCLONE_CONFIG": "/dev/null",
                "RCLONE_BWLIMIT": env.get("BACKUP_BW_LIMIT", "8M"),
                "RCLONE_RETRIES": "1",
                "RCLONE_LOW_LEVEL_RETRIES": "2",
                "RCLONE_CONTIMEOUT": "15s",
                "RCLONE_TIMEOUT": "60s",
            })
        elif not Path(repository).is_absolute():
            raise BackupError("BACKUP_REPOSITORY must be rclone:oss:bucket/prefix, rclone:s3:bucket/prefix or an absolute local path")
        else:
            repo_path = Path(repository).resolve()
            for directory in (self.state, self.cache, self.source, self.temp):
                if repo_path == directory or directory in repo_path.parents or repo_path in directory.parents:
                    raise BackupError("Local repository must be separate from state, cache and sources")
        password_file = env.get("BACKUP_PASSWORD_FILE", "/run/secrets/restic-password")
        try:
            if not Path(password_file).read_bytes().strip():
                raise BackupError("Empty BACKUP_PASSWORD_FILE")
        except OSError:
            raise BackupError("Cannot read BACKUP_PASSWORD_FILE") from None
        env.update({
            "RESTIC_REPOSITORY": repository,
            "RESTIC_PASSWORD_FILE": password_file,
            "RESTIC_CACHE_DIR": str(self.cache),
            # Default to disk; a separately mounted tmpfs can be explicitly selected.
            "TMPDIR": str(self.temp),
            # Combined with --quiet, suppress periodic JSON without losing the
            # final summary. Otherwise long jobs can exhaust captured output.
            "RESTIC_PROGRESS_FPS": "0",
            "GOMAXPROCS": env.get("GOMAXPROCS", "2"),
        })
        # Prevent inherited Restic options from overriding the declared repository/password.
        env.pop("RESTIC_PASSWORD", None)
        env.pop("RESTIC_PASSWORD_COMMAND", None)
        env.pop("RESTIC_REPOSITORY_FILE", None)
        return env

    def identity(self):
        repository = self.env.get("BACKUP_REPOSITORY", "")
        endpoint_name = "BACKUP_S3_ENDPOINT" if repository.startswith("rclone:s3:") else "BACKUP_OSS_ENDPOINT"
        value = [repository, self.env.get(endpoint_name, "").lower(),
                 self.host, self.tag, self.env.get("BACKUP_DB_HOST", "postgres"),
                 self.env.get("BACKUP_DB_PORT", "5432"), self.env.get("BACKUP_DB_USER", "root"),
                 self.env.get("BACKUP_DATABASES", "new-api"), str(self.source),
                 self.mode, self.node_id, self.include_data]
        return hashlib.sha256(json.dumps(value).encode()).hexdigest()

    def database_env(self):
        env = {key: value for key, value in self.env.items() if not key.startswith("PANEL_")}
        password_file = env.get("BACKUP_DB_PASSWORD_FILE", "")
        env["PGPASSWORD"] = secret(env, "BACKUP_DB_PASSWORD", password_file)
        env["PGHOST"] = env.get("BACKUP_DB_HOST", "postgres")
        env["PGPORT"] = str(integer(env, "BACKUP_DB_PORT", 5432, maximum=65535))
        env["PGUSER"] = env.get("BACKUP_DB_USER", "root")
        env["PGCONNECT_TIMEOUT"] = "15"
        env["PGAPPNAME"] = "new-api-backup"
        env["PGSSLMODE"] = env.get("BACKUP_DB_SSLMODE", "prefer")
        if env["PGSSLMODE"] not in ("disable", "allow", "prefer", "require", "verify-ca", "verify-full"):
            raise BackupError("Invalid BACKUP_DB_SSLMODE")
        # A role with BYPASSRLS/superuser is required for a full export of RLS tables.
        env["PGOPTIONS"] = "-c statement_timeout=0 -c row_security=off"
        return env


@contextlib.contextmanager
def job_lock(config):
    config.prepare()
    with (config.state / "job.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise BackupError("Another backup operation is running") from None
        try:
            yield
        finally:
            fcntl.flock(lock, fcntl.LOCK_UN)


def read_status(config):
    try:
        result = json.loads((config.state / "status.json").read_text())
        return result if isinstance(result, dict) else {}
    except (OSError, ValueError):
        return {}


def write_status(config, status):
    path = config.state / "status.json.part"
    with path.open("w") as output:
        json.dump(status, output, ensure_ascii=False)
        output.flush()
        os.fsync(output.fileno())
    path.replace(config.state / "status.json")


class RuntimeStatus:
    """Best-effort, non-sensitive progress for readers; never backup authority."""

    def __init__(self, config):
        self.config = config
        self.current = {"state": "running", "phase": "repository", "kind": None,
                        "started_at": None, "next_run_at": None, "updated_at": None,
                        "identity": config.identity()}
        self.last_write = float("-inf")

    def update(self, state=None, phase=None, kind=None, started_at=None, next_run_at=None):
        if state is not None:
            self.current.update(state=state, phase=phase, kind=kind,
                                started_at=started_at, next_run_at=next_run_at)
        self.heartbeat(force=True)

    def heartbeat(self, force=False):
        now = time.monotonic()
        if not force and now - self.last_write < 10:
            return
        # A waiting scheduler must not mask a manual job using the shared state.
        # The shared lock spans the atomic write; it never delays that job.
        with contextlib.ExitStack() as stack:
            try:
                if self.current["state"] == "waiting":
                    lock = stack.enter_context((self.config.state / "job.lock").open("r"))
                    fcntl.flock(lock, fcntl.LOCK_SH | fcntl.LOCK_NB)
                value = self.current | {"updated_at": utcnow()}
                part = self.config.state / "runtime.json.part"
                with part.open("w") as output:
                    json.dump(value, output)
                part.replace(self.config.state / "runtime.json")
                self.current = value
            except OSError:
                # Full/unwritable state must not fail an otherwise valid backup.
                pass
            self.last_write = now


def directory_bytes(directory):
    size = 0
    for root, _dirs, files in os.walk(directory, followlinks=False):
        for name in files:
            path = Path(root) / name
            try:
                if not path.is_symlink():
                    size += path.stat().st_size
            except FileNotFoundError:
                continue
    return size


class Job:
    def __init__(self, config, previous_status=None, runtime=None):
        self.config = config
        self.runtime = runtime
        self.deadline = time.monotonic() + config.timeout
        self.work = None
        self.logs_snapshot_id = None
        self.application_snapshot_id = None
        self.previous_status = read_status(config) if previous_status is None else previous_status

    def space_guard(self):
        for directory in (self.config.state, self.config.cache):
            if shutil.disk_usage(directory).free < self.config.min_free:
                raise BackupError("Insufficient free space; backup stopped before exhausting disk")
        if self.work and directory_bytes(self.work) > self.config.max_dump:
            raise BackupError("Database export exceeded BACKUP_MAX_DUMP_MB")
        if directory_bytes(self.config.cache) > self.config.max_cache:
            raise BackupError("Restic cache exceeded BACKUP_MAX_CACHE_MB")

    def command(self, stage, args, env=None, monitor=True):
        """Own a process group so timeout/shutdown cannot leave pg_dump/rclone children."""
        if STOPPING:
            raise BackupError("Backup interrupted")
        if time.monotonic() >= self.deadline:
            raise BackupError("Backup operation timed out")
        if monitor:
            self.space_guard()
        with tempfile.TemporaryFile(dir=self.config.state) as output, tempfile.TemporaryFile(dir=self.config.state) as errors:
            try:
                process = subprocess.Popen(args, env=env, stdout=output,
                                           stderr=errors, start_new_session=True)
            except OSError:
                raise BackupError(f"{stage}: executable unavailable") from None
            try:
                while process.poll() is None:
                    if self.runtime:
                        self.runtime.heartbeat()
                    if STOPPING:
                        raise BackupError("Backup interrupted")
                    if time.monotonic() >= self.deadline:
                        raise BackupError(f"{stage}: timed out")
                    if monitor:
                        self.space_guard()
                    if output.tell() > 16 * MB or errors.tell() > MB:
                        raise BackupError(f"{stage}: excessive command output")
                    time.sleep(0.5)
                if process.returncode:
                    # Classify privately; never expose provider errors, URLs or credentials.
                    errors.seek(0)
                    detail = errors.read(65536).lower()
                    permanent = any(marker in detail for marker in (
                        b"accessdenied", b"access denied", b"invalidaccesskeyid", b"signaturedoesnotmatch",
                        b"wrong password", b"permission denied", b"password authentication failed",
                        b"repository does not exist", b"no such file", b"status code: 403", b"status code: 401",
                        b"bucketalreadyexists", b"bucketalreadyownedbyyou", b"nosuchbucket",
                        b"no space left on device", b"read-only file system", b"too many open files"))
                    transient = any(marker in detail for marker in (
                        b"timeout", b"timed out", b"connection reset", b"connection refused", b"unexpected eof",
                        b"temporary failure", b"broken pipe", b"no such host", b"503 service unavailable",
                        b"database system is starting up", b"database system is in recovery mode",
                        b"not yet accepting connections",
                        b"502 bad gateway", b"status code: 500", b"status code: 502", b"status code: 503",
                        b"status code: 504", b"429 too many requests"))
                    network_exit = process.returncode == 1 or (args[0] == "psql" and process.returncode == 2)
                    retryable = not permanent and (process.returncode == 11 or (network_exit and transient))
                    # Only fixed diagnostic text can leave this boundary; raw
                    # provider output may contain credentials or signed URLs.
                    hint = "check connectivity, credentials and permissions"
                    for marker, explanation in (
                        (b"no space left on device", "NoSpaceLeft: temporary storage or disk is full; verify cache and temporary storage capacity"),
                        (b"read-only file system", "ReadOnlyFilesystem: verify writable cache and state volume mounts"),
                        (b"too many open files", "TooManyOpenFiles: verify process file descriptor limits"),
                        (b"bucketalreadyexists", "BucketAlreadyExists: use the existing OSS bucket; do not create it again"),
                        (b"bucketalreadyownedbyyou", "BucketAlreadyOwnedByYou: use the existing OSS bucket; do not create it again"),
                        (b"nosuchbucket", "NoSuchBucket: create the OSS bucket and verify the endpoint"),
                        (b"invalidaccesskeyid", "InvalidAccessKeyId: verify OSS credentials"),
                        (b"signaturedoesnotmatch", "SignatureDoesNotMatch: verify OSS credentials and endpoint"),
                        (b"accessdenied", "AccessDenied: verify OSS bucket and object permissions"),
                    ):
                        if marker in detail:
                            hint = explanation
                            break
                    raise BackupError(f"{stage}: command failed (exit {process.returncode}); {hint}",
                                      retryable, exit_code=process.returncode)
                output.seek(0)
                result = output.read(16 * MB + 1)
                if len(result) > 16 * MB:
                    raise BackupError(f"{stage}: excessive command output")
                return result.decode("utf-8", errors="replace")
            finally:
                # Also signal the group if the leader exited but left child processes behind.
                try:
                    os.killpg(process.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    pass
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                process.wait()

    def retry_command(self, stage, args, env):
        """Retry transient connectivity/lock failures without repeating earlier stages."""
        for attempt in range(self.config.retries + 1):
            try:
                return self.command(stage, args, env)
            except BackupError as error:
                if not error.retryable or STOPPING or attempt == self.config.retries or time.monotonic() >= self.deadline:
                    raise
                delay_end = min(self.deadline, time.monotonic() + self.config.retry_delay * (attempt + 1))
                while time.monotonic() < delay_end and not STOPPING:
                    if self.runtime:
                        self.runtime.heartbeat()
                    time.sleep(min(0.5, max(0, delay_end - time.monotonic())))

    def restic(self, stage, args):
        # Initialization can have committed remotely even when its reply is lost.
        # Read back the repository instead of automatically repeating this write.
        if args == ["init"]:
            return self.command(stage, ["restic", "--retry-lock", "30s", *args], self.config.repository_env())
        return self.retry_command(stage, ["restic", "--retry-lock", "30s", *args], self.config.repository_env())

    def ensure_repository(self, explicit_init=False):
        """Open existing repositories; bootstrap only a positively empty destination.

        The caller holds the local job lock. A brand-new shared repository must have
        one bootstrap node: upstream Restic init is not atomic across separate hosts.
        """
        config = self.config
        env = config.repository_env()
        repository = env["RESTIC_REPOSITORY"]
        endpoint_name = "BACKUP_S3_ENDPOINT" if repository.startswith("rclone:s3:") else "BACKUP_OSS_ENDPOINT"
        location = hashlib.sha256(json.dumps([
            repository, config.env.get(endpoint_name, "").lower()
        ]).encode()).hexdigest()
        pin_file = config.state / "repository.json"
        try:
            pin = json.loads(pin_file.read_text())
            if (not isinstance(pin, dict) or not re.fullmatch(r"[0-9a-f]{64}", pin.get("id", ""))
                    or not re.fullmatch(r"[0-9a-f]{64}", pin.get("location", ""))):
                raise ValueError
        except FileNotFoundError:
            pin = None
        except (OSError, ValueError, TypeError):
            raise BackupError("Saved repository identity is unreadable; inspect the backup state directory") from None
        initialized = False
        try:
            output = self.restic("Repository access check", ["cat", "config"])
        except BackupError as error:
            # Only Restic's explicit missing-repository code permits an emptiness
            # check. Password, permission and network errors never trigger init.
            if error.exit_code != 10:
                raise
            if not explicit_init:
                if not config.auto_init:
                    raise BackupError("Repository is not initialized; run init or enable BACKUP_AUTO_INIT") from None
                if pin or self.previous_status.get("repository_used") or self.previous_status.get("success_at"):
                    raise BackupError("A previously used repository is missing; refusing automatic recreation") from None
            if repository.startswith(("rclone:oss:", "rclone:s3:")):
                listing = self.retry_command("Repository destination check", [
                    "rclone", "lsjson", repository.removeprefix("rclone:"),
                    "--max-depth", "1", "--no-mimetype", "--no-modtime"
                ], env)
                try:
                    entries = json.loads(listing)
                except ValueError:
                    raise BackupError("Cannot verify whether the repository destination is empty") from None
                if not isinstance(entries, list) or entries:
                    raise BackupError("Repository destination contains data; refusing initialization")
            else:
                path = Path(repository)
                try:
                    if path.exists() and (not path.is_dir() or next(path.iterdir(), None) is not None):
                        raise BackupError("Repository destination contains data; refusing initialization")
                except OSError:
                    raise BackupError("Cannot verify whether the repository destination is empty") from None
            try:
                self.restic("Repository initialization", ["init"])
            except BackupError as init_error:
                if STOPPING or time.monotonic() >= self.deadline:
                    raise
                # An existing config or a lost initialization reply is safe to
                # accept only after opening and verifying the actual repository.
                try:
                    output = self.restic("Repository access check", ["cat", "config"])
                except BackupError:
                    raise init_error from None
            else:
                # Verify both the password and the created repository before recording it.
                output = self.restic("Repository access check", ["cat", "config"])
                initialized = True

        try:
            metadata = json.loads(output)
            repository_id = metadata["id"]
            if not re.fullmatch(r"[0-9a-f]{64}", repository_id):
                raise ValueError
        except (ValueError, KeyError, TypeError):
            raise BackupError("Repository identity could not be verified") from None
        # Endpoint aliases or a copied repository can legitimately change location;
        # accepting the same verified ID supports redeployment without losing history.
        if pin and pin["id"] != repository_id and not explicit_init:
            raise BackupError("Repository identity changed; verify the destination and run init explicitly")
        receipt = {"location": location, "id": repository_id}
        part = pin_file.with_suffix(".json.part")
        with part.open("w") as stream:
            json.dump(receipt, stream)
            stream.flush()
            os.fsync(stream.fileno())
        part.replace(pin_file)
        print(json.dumps({"state": "repository_ready", "repository_id": repository_id,
                          "initialized": initialized}), flush=True)
        return repository_id

    def clear_cache(self):
        # The dedicated cache is disposable. Never touch application files or repository data.
        if directory_bytes(self.config.cache) > self.config.max_cache:
            for path in self.config.cache.iterdir():
                if path.is_symlink() or path.is_file():
                    path.unlink()
                elif path.is_dir():
                    shutil.rmtree(path)

    def snapshot_receipt(self, snapshot_id):
        if not isinstance(snapshot_id, str) or not re.fullmatch(r"[0-9a-f]{8,64}", snapshot_id):
            raise BackupError("Restore requires an explicit hexadecimal snapshot ID (not latest)")
        try:
            snapshots = json.loads(self.restic("Snapshot receipt verification", ["snapshots", "--json", snapshot_id]))
            if not isinstance(snapshots, list) or len(snapshots) != 1:
                raise ValueError
            receipt = snapshots[0]
            actual_id = receipt["id"]
            tags = receipt["tags"]
            if (not isinstance(actual_id, str) or not re.fullmatch(r"[0-9a-f]{64}", actual_id)
                    or not actual_id.startswith(snapshot_id) or receipt.get("hostname") != self.config.host
                    or not isinstance(tags, list) or not all(isinstance(tag, str) for tag in tags)
                    or self.config.tag not in tags):
                raise ValueError
        except (ValueError, TypeError, KeyError):
            raise BackupError("Snapshot does not belong to this backup host/tag or has an invalid receipt") from None
        return receipt

    def backup_snapshot(self, stage, paths, tags, exclude=()):
        args = ["backup", "--json", "--quiet", "--group-by", "host,tags",
                "--host", self.config.host, "--tag", ",".join(tags)]
        for path in exclude:
            args.extend(["--exclude", re.sub(r"([*?\[\]\\])", r"\\\1", str(path))])
        args.extend(str(path) for path in paths)
        output = self.restic(stage, args)
        summaries = []
        for line in output.splitlines():
            try:
                item = json.loads(line)
            except ValueError:
                continue
            if isinstance(item, dict) and item.get("message_type") == "summary":
                summaries.append(item)
        if (len(summaries) != 1 or not isinstance(summaries[0].get("snapshot_id"), str)
                or not re.fullmatch(r"[0-9a-f]{64}", summaries[0]["snapshot_id"])):
            raise BackupError("Backup completed without a unique snapshot receipt")
        print(json.dumps({"state": "verifying", "kind": "logs" if LOG_ROLE in tags else "application",
                          "at": utcnow()}), flush=True)
        if self.runtime:
            self.runtime.update("running", "verifying", "logs" if LOG_ROLE in tags else "application",
                                started_at=self.runtime.current["started_at"])
        receipt = self.snapshot_receipt(summaries[0]["snapshot_id"])
        forbidden = APP_ROLE if LOG_ROLE in tags else LOG_ROLE
        if (not all(tag in receipt["tags"] for tag in tags) or forbidden in receipt["tags"]
                or not isinstance(receipt.get("paths"), list) or not all(isinstance(path, str) for path in receipt["paths"])
                or sorted(receipt["paths"]) != sorted(str(path) for path in paths)):
            raise BackupError("Snapshot receipt does not match this backup")
        try:
            import catalog
            if catalog.record(self.config, receipt) is None:
                raise ValueError("Invalid index receipt")
        except (OSError, ValueError):
            # The repository receipt remains authoritative if its local index fails.
            print("Backup saved; local catalog update failed. Run index-snapshots to rebuild it.", file=sys.stderr, flush=True)
            try:
                catalog.mark_partial(self.config)
            except OSError:
                pass
        return receipt["id"], summaries[0]

    def restore_destination(self, value):
        destination = Path(value)
        if not destination.is_absolute() or destination.exists() or destination.is_symlink():
            raise BackupError("Restore destination must be an absolute, nonexisting directory")
        destination = destination.resolve()
        config = self.config
        for directory in (config.source, config.state, config.cache, config.temp):
            if destination == directory or directory in destination.parents or destination in directory.parents:
                raise BackupError("Restore destination must be separate from live sources/state/cache")
        repository = config.env.get("BACKUP_REPOSITORY", "")
        if Path(repository).is_absolute():
            repo_path = Path(repository).resolve()
            if destination == repo_path or repo_path in destination.parents or destination in repo_path.parents:
                raise BackupError("Restore destination must be separate from repository")
        return destination

    def snapshot_logs_path(self, receipt):
        paths = receipt.get("paths")
        if (LOG_ROLE not in receipt["tags"] or APP_ROLE in receipt["tags"]
                or not isinstance(paths, list) or len(paths) != 1
                or not all(isinstance(path, str) and Path(path).is_absolute()
                           and Path(path).as_posix() == path and ".." not in Path(path).parts for path in paths)):
            raise BackupError("Snapshot is not a valid log archive")
        if Path(paths[0]).name != "logs":
            raise BackupError("Log archive must contain exactly one logs directory")
        return paths[0]

    def snapshot_logs_node(self, receipt):
        tags = receipt.get("tags")
        if not isinstance(tags, list):
            raise BackupError("Log archive is missing its node identity")
        nodes = [tag.removeprefix(LOG_NODE_PREFIX) for tag in tags
                 if isinstance(tag, str) and tag.startswith(LOG_NODE_PREFIX)]
        if (len(nodes) != 1 or
                not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", nodes[0])):
            raise BackupError("Log archive is missing a unique node identity")
        source_nodes = [tag.removeprefix(NODE_PREFIX) for tag in tags
                        if isinstance(tag, str) and tag.startswith(NODE_PREFIX)]
        if source_nodes and source_nodes != nodes:
            raise BackupError("Log archive has conflicting source node identities")
        return nodes[0]

    def restore_files(self, snapshot_id, value, logs_only=False, node_id=None):
        if not logs_only and self.config.mode == "logs-only":
            raise BackupError(
                "restore-files is disabled for BACKUP_MODE=logs-only; use a recovery or writer node")
        if logs_only:
            node_id = self.config.node_id if node_id is None else node_id
            if not isinstance(node_id, str) or not re.fullmatch(
                    r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", node_id):
                raise BackupError("restore-logs requires a valid --node identifier")
        destination = self.restore_destination(value)
        receipt = self.snapshot_receipt(snapshot_id)
        log_path = None
        if logs_only:
            log_path = self.snapshot_logs_path(receipt)
            snapshot_node = self.snapshot_logs_node(receipt)
            if snapshot_node != node_id:
                raise BackupError(
                    f"Log archive belongs to node {snapshot_node}, but the selected node is {node_id}; "
                    "cross-node recovery requires an explicit matching --node")
        elif APP_ROLE not in receipt["tags"] or LOG_ROLE in receipt["tags"]:
            raise BackupError("Snapshot is not an application backup; use restore-logs for log archives")
        # Application and log recovery are independent. A log reference in the
        # export manifest is informational and cannot block application recovery.
        destination.mkdir(mode=0o700)
        args = ["restore", receipt["id"], "--target", str(destination), "--verify"]
        if logs_only:
            args.extend(["--include", re.sub(r"([*?\[\]\\])", r"\\\1", log_path)])
        print(self.restic("File restore verification", args))

    def backup(self):
        config = self.config
        # Recover only our marked temporary directories, including after SIGKILL/OOM.
        # This must precede the space check: a stale dump may itself have filled staging.
        for path in config.state.glob("job-*"):
            marker = path / ".backup-owned"
            if path.is_dir() and not path.is_symlink() and marker.is_file() and not marker.is_symlink():
                shutil.rmtree(path)
        self.clear_cache()
        self.space_guard()
        needs_database = config.mode in ("database-and-logs", "database-only")
        needs_logs = config.mode in ("database-and-logs", "logs-only")
        if needs_database:
            if not (config.source / "config").is_dir():
                raise BackupError("Required source directory missing: config")
            if not any(path.is_file() for path in (config.source / "config").rglob("*")):
                raise BackupError("Source config is empty; mount recovery configuration read-only")
            databases = [name.strip() for name in config.env.get("BACKUP_DATABASES", "new-api").split(",")]
            if not all(databases) or len(set(databases)) != len(databases):
                raise BackupError("BACKUP_DATABASES must contain unique nonempty database names")
            if any("=" in name or name.startswith(("postgres://", "postgresql://")) or
                   any(ord(char) < 32 or ord(char) == 127 for char in name) for name in databases):
                raise BackupError("BACKUP_DATABASES must contain database names, not connection strings")
        else:
            databases = []
        self.ensure_repository()
        logs_path = config.source / "logs"
        captured_at = utcnow()
        logs_stat = None
        if needs_logs:
            try:
                logs_stat = logs_path.lstat()
            except FileNotFoundError:
                pass
            except OSError:
                raise BackupError("Cannot access the logs directory") from None
        self.logs_snapshot_id = None
        if not needs_logs:
            logs_stat = None
        elif logs_stat is None:
            if config.mode == "logs-only":
                raise BackupError("Logs source directory is required for BACKUP_MODE=logs-only")
            print(json.dumps({"state": "logs_missing", "at": captured_at}), flush=True)
        else:
            if not stat.S_ISDIR(logs_stat.st_mode):
                raise BackupError("Logs source must be a directory, not a symbolic link or file")
            print(json.dumps({"state": "archiving_logs", "at": captured_at}), flush=True)
            if self.runtime:
                self.runtime.update("running", "archiving_logs", "logs",
                                    started_at=self.runtime.current["started_at"])
            # Keep complete log views as native snapshots. Main retention never
            # selects this role, including when a later database export fails.
            self.logs_snapshot_id, log_summary = self.backup_snapshot(
                "Encrypted log archive", [logs_path],
                [config.tag, LOG_ROLE, log_node_tag(config.node_id), source_node_tag(config.node_id)])
            print(json.dumps({"state": "logs_archived", "snapshot_id": self.logs_snapshot_id,
                              "data_added": log_summary.get("data_added", 0),
                              "total_bytes_processed": log_summary.get("total_bytes_processed", 0),
                              "at": utcnow()}), flush=True)
        if not needs_database:
            print(json.dumps({"state": "success", "snapshot_id": None,
                              "logs_snapshot_id": self.logs_snapshot_id,
                              "finished_at": utcnow()}), flush=True)
            return None
        if self.runtime:
            self.runtime.update("running", "exporting", "application",
                                started_at=self.runtime.current["started_at"])
        database_env = config.database_env()
        versions = {}
        for tool in ("pg_dump", "restic", "rclone"):
            versions[tool] = self.command(f"{tool} version", [tool, "version" if tool != "pg_dump" else "--version"]).splitlines()[0]
        match = re.search(r"(\d+)(?:\.\d+)", versions["pg_dump"])
        if not match:
            raise BackupError("Cannot determine PostgreSQL client version")
        client_major = int(match.group(1))
        manifest = {"consistency": "online-uncoordinated", "started_at": utcnow(),
                    "mode": config.mode, "node_id": config.node_id,
                    "tools": versions, "databases": [], "source": str(config.source),
                    "logs": {"snapshot_id": self.logs_snapshot_id, "path": str(logs_path),
                             "captured_at": captured_at, "missing": logs_stat is None}}
        self.work = Path(tempfile.mkdtemp(prefix="job-", dir=config.state))
        (self.work / ".backup-owned").touch(mode=0o600)
        try:
            for index, database in enumerate(databases):
                server = self.retry_command("PostgreSQL readiness/version", ["psql", "--no-password", "--no-psqlrc", "--tuples-only", "--no-align", "--dbname", database, "--command", "SHOW server_version_num"], database_env).strip()
                if not server.isdigit() or int(server) // 10000 > client_major:
                    raise BackupError("PostgreSQL server is newer than the backup client; use a matching backup image")
                part = self.work / f"database-{index:03d}.dump.part"
                dump = part.with_suffix("")
                started = utcnow()
                print(json.dumps({"state": "exporting", "database_index": index, "at": started}), flush=True)
                self.command("PostgreSQL export", ["pg_dump", "--no-password", "--format=custom",
                                                    f"--compress={config.db_compression}", "--lock-wait-timeout=10s",
                                                    "--file", str(part), "--dbname", database], database_env)
                self.command("PostgreSQL dump TOC check", ["pg_restore", "--list", str(part)])
                part.replace(dump)
                checksum = hashlib.sha256()
                with dump.open("rb") as stream:
                    while chunk := stream.read(MB):
                        if self.runtime:
                            self.runtime.heartbeat()
                        if STOPPING or time.monotonic() >= self.deadline:
                            raise BackupError("Backup interrupted or timed out while checking export")
                        checksum.update(chunk)
                digest = checksum.hexdigest()
                manifest["databases"].append({"name": database, "file": dump.name, "sha256": digest,
                                              "bytes": dump.stat().st_size, "started_at": started,
                                              "finished_at": utcnow(), "server_version_num": int(server)})
                print(json.dumps({"state": "exported", "database_index": index,
                                  "bytes": dump.stat().st_size, "at": utcnow()}), flush=True)
            manifest["dump_finished_at"] = utcnow()
            (self.work / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
            print(json.dumps({"state": "uploading", "at": utcnow()}), flush=True)
            if self.runtime:
                self.runtime.update("running", "uploading", "application",
                                    started_at=self.runtime.current["started_at"])
            application_paths = [self.work, config.source / "config"]
            if config.include_data:
                data_path = config.source / "data"
                if not data_path.is_dir():
                    raise BackupError("BACKUP_INCLUDE_DATA=true requires the source data directory")
                application_paths.append(data_path)
            self.application_snapshot_id, _summary = self.backup_snapshot(
                "Encrypted repository backup", application_paths,
                [config.tag, APP_ROLE, source_node_tag(config.node_id)])
            return self.application_snapshot_id
        finally:
            shutil.rmtree(self.work)
            self.work = None
            self.clear_cache()


def perform_backup(config):
    with job_lock(config):
        previous = read_status(config)
        started = utcnow()
        status = {"state": "running", "started_at": started, "first_started_at": started,
                  "identity": config.identity(), "mode": config.mode, "node_id": config.node_id}
        # Preserve this across configuration changes, including upgrades from versions
        # without repository.json. A failed attempt must not erase the bootstrap guard.
        status["repository_used"] = bool(previous.get("repository_used") or previous.get("success_at"))
        if previous.get("identity") == config.identity():
            status["first_started_at"] = previous.get("first_started_at", previous.get("started_at", started))
            for field in ("success_at", "snapshot_id", "logs_snapshot_id"):
                if field in previous:
                    status[field] = previous[field]
        write_status(config, status)
        if config.runtime is None:
            config.runtime = RuntimeStatus(config)
        config.runtime.update("running", "repository", started_at=started)
        job = Job(config, previous_status=previous, runtime=config.runtime)
        try:
            # Network/lock retries are local to each Restic operation. Never re-export the
            # database merely because an upload or its final receipt temporarily failed.
            result = job.backup()
            # Keep the return value useful for callers that wrap Job.backup;
            # the real job records the application snapshot explicitly.
            application_snapshot = job.application_snapshot_id or (result if isinstance(result, str) else None)
            status.update(state="success", finished_at=utcnow(), success_at=utcnow(),
                          repository_used=True, logs_snapshot_id=job.logs_snapshot_id)
            if application_snapshot:
                status["snapshot_id"] = application_snapshot
            else:
                status.pop("snapshot_id", None)
            write_status(config, status)
            config.runtime.update("success", "success", started_at=started)
            print(json.dumps({"state": "success", "snapshot_id": application_snapshot,
                              "logs_snapshot_id": job.logs_snapshot_id,
                              "finished_at": status["finished_at"]}), flush=True)
        except Exception as error:
            message = str(error) if isinstance(error, BackupError) else "Backup failed; inspect local configuration and permissions"
            status.update(state="failed", finished_at=utcnow(), error=message)
            if job.logs_snapshot_id:
                status["logs_snapshot_id"] = job.logs_snapshot_id
            write_status(config, status)
            config.runtime.update("failed", "error", started_at=started)
            raise BackupError(message) from None


def next_run(now, config):
    if config.schedule_mode == "interval":
        # Epoch arithmetic preserves elapsed time across DST and timezone changes.
        return dt.datetime.fromtimestamp(now.timestamp() + config.interval, config.zone)
    local = now.astimezone(config.zone)
    date = local.date()
    candidates = []
    for _ in range(2):
        for point in config.times:
            candidate = dt.datetime.combine(date, point, config.zone)
            # Missing spring-forward times move forward; repeated fall-back times use
            # only the first occurrence. Select by instant as normalization can reorder points.
            candidate = dt.datetime.fromtimestamp(candidate.timestamp(), config.zone)
            if candidate.timestamp() > now.timestamp():
                candidates.append(candidate)
        date += dt.timedelta(days=1)
    if candidates:
        return min(candidates, key=lambda candidate: candidate.timestamp())
    raise BackupError("Cannot determine next backup time")


def health(config):
    status = read_status(config)
    if status.get("identity") != config.identity() or status.get("state") == "failed":
        return False
    try:
        timestamp = dt.datetime.fromisoformat(status.get("success_at") or status.get("first_started_at") or status["started_at"])
        age = dt.datetime.now(dt.timezone.utc).timestamp() - timestamp.timestamp()
        # Restarting a never-successful monthly job must not extend its bootstrap grace.
        limit = config.health_age if status.get("success_at") else min(config.health_age, 30 * 3600)
        return 0 <= age <= limit
    except (ValueError, KeyError, TypeError):
        return False


def query_snapshot(config, snapshot_id):
    """Read one authenticated remote receipt, without depending on local index state."""
    import catalog
    if not isinstance(snapshot_id, str) or not catalog.SNAPSHOT_ID.fullmatch(snapshot_id):
        raise BackupError("Snapshot details require a complete 64-character hexadecimal ID")
    config.prepare()
    output = Job(config).command("Selected snapshot verification",
                                 ["restic", "--no-lock", "--no-cache", "cat", "snapshot", snapshot_id],
                                 config.repository_env(), monitor=False)
    try:
        receipt = json.loads(output)
        if not isinstance(receipt, dict):
            raise ValueError()
        receipt["id"] = snapshot_id
        item = catalog.normalize_snapshot(receipt, config)
        if item is None:
            raise ValueError()
    except ValueError:
        raise BackupError("Selected snapshot could not be verified for this host, tag and backup type") from None
    return {**catalog.restore_details(config, item), "verified_at": utcnow()}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("init", "backup", "run", "snapshots", "log-snapshots", "check", "health"):
        commands.add_parser(name)
    find = commands.add_parser("find-snapshots", help="Query the bounded local snapshot index without scanning the repository")
    find.add_argument("--query-json", help=argparse.SUPPRESS)
    for name in ("kind", "q", "host", "node", "tag", "path", "from", "to", "min-bytes", "max-bytes",
                 "min-duration", "max-duration", "sort", "order", "page", "page-size"):
        find.add_argument("--" + name)
    detail = commands.add_parser("snapshot-detail", help="Read one exact snapshot directly from the repository; no local index required")
    detail.add_argument("snapshot")
    index = commands.add_parser("index-snapshots", help="Import historical snapshot metadata in resumable batches")
    index.add_argument("--batch-size", type=int, default=100)
    index.add_argument("--restart", action="store_true", help="Enumerate repository IDs again; existing indexed snapshots are idempotent")
    for name in ("restore-files", "restore-logs"):
        restore = commands.add_parser(name)
        restore.add_argument("snapshot")
        restore.add_argument("destination")
        if name == "restore-logs":
            restore.add_argument("--node",
                                 help="explicit source node for cross-node recovery; defaults to BACKUP_NODE_ID")
    retention = commands.add_parser("retention")
    retention.add_argument("--apply", action="store_true", help="Explicitly forget/prune expired snapshots")
    args = parser.parse_args(argv)
    os.umask(0o077)
    config = Config()
    if args.command == "health":
        return 0 if health(config) else 1
    if args.command == "find-snapshots":
        import catalog
        try:
            params = {key: value for key, value in vars(args).items() if key not in ("command", "query_json") and value is not None}
            if args.query_json is not None:
                if params or len(args.query_json) > 8192:
                    raise ValueError("Invalid query arguments")
                params = json.loads(args.query_json)
                if not isinstance(params, dict) or not all(isinstance(key, str) and isinstance(value, str) for key, value in params.items()):
                    raise ValueError("Invalid query arguments")
            options = catalog.validate_query(params)
            direct = query_snapshot(config, options["exact"]) if options["exact"] else None
            print(json.dumps(catalog.query(config, params, direct_item=direct), ensure_ascii=False))
            return 0
        except ValueError as error:
            raise BackupError(str(error)) from None
    if args.command == "snapshot-detail":
        print(json.dumps(query_snapshot(config, args.snapshot), ensure_ascii=False))
        return 0
    if args.command == "index-snapshots":
        from catalog_import import import_batch
        print(json.dumps(import_batch(config, args.batch_size, args.restart), ensure_ascii=False))
        return 0
    if args.command == "backup":
        perform_backup(config)
        return 0
    if args.command == "run":
        panel_enabled = config.env.get("PANEL_ENABLED", "false")
        if panel_enabled not in ("true", "false"):
            raise BackupError("PANEL_ENABLED must be true or false")
        if panel_enabled == "true":
            from service import run
            return run()
        while not STOPPING:
            try:
                perform_backup(config)
            except BackupError as error:
                print(str(error), file=sys.stderr, flush=True)
            if STOPPING:
                break
            scheduled = next_run(dt.datetime.now(dt.timezone.utc), config)
            # Intervals start after this attempt finishes and use monotonic time so
            # clock adjustments cannot shorten/extend them. Daily plans follow wall time.
            clock = time.monotonic if config.schedule_mode == "interval" else time.time
            due = clock() + config.interval if config.schedule_mode == "interval" else scheduled.timestamp()
            print(json.dumps({"state": "waiting", "mode": config.schedule_mode,
                              "next_run_at": scheduled.isoformat()}), flush=True)
            if config.runtime:
                config.runtime.update("waiting", "waiting", next_run_at=scheduled.isoformat(),
                                      started_at=config.runtime.current["started_at"])
            while not STOPPING:
                remaining = due - clock()
                if remaining <= 0:
                    break
                if config.runtime:
                    config.runtime.heartbeat()
                time.sleep(min(1, remaining))
        return 0
    with job_lock(config):
        job = Job(config)
        job.clear_cache()
        if args.command == "init":
            job.ensure_repository(explicit_init=True)
        elif args.command in ("snapshots", "log-snapshots"):
            try:
                snapshots = json.loads(job.restic("Snapshot listing", [
                    "snapshots", "--json", "--host", config.host, "--tag", config.tag]))
                if not isinstance(snapshots, list):
                    raise ValueError
                selected = []
                for snapshot in snapshots:
                    tags = snapshot["tags"]
                    if (snapshot.get("hostname") != config.host or not isinstance(tags, list)
                            or config.tag not in tags):
                        raise ValueError
                    if args.command == "snapshots":
                        if APP_ROLE in tags and LOG_ROLE not in tags:
                            selected.append(snapshot)
                    elif LOG_ROLE in tags and APP_ROLE not in tags:
                        selected.append(snapshot)
            except (ValueError, TypeError, KeyError):
                raise BackupError("Snapshot listing could not be verified") from None
            print(json.dumps(selected, ensure_ascii=False, indent=2))
        elif args.command == "check":
            print(job.restic("Repository integrity check", ["check", "--read-data"]))
        elif args.command in ("restore-files", "restore-logs"):
            job.restore_files(args.snapshot, args.destination,
                              logs_only=args.command == "restore-logs",
                              node_id=getattr(args, "node", None))
        elif args.command == "retention":
            daily = integer(config.env, "BACKUP_KEEP_DAILY", 7, minimum=2)
            weekly = integer(config.env, "BACKUP_KEEP_WEEKLY", 4, minimum=0)
            monthly = integer(config.env, "BACKUP_KEEP_MONTHLY", 6, minimum=0)
            # Only application snapshots expire; log archives have a second
            # keep-tag guard and are never selected for normal retention.
            # Origin-node tags describe provenance, not separate retention
            # policies when the database writer changes within a deployment.
            options = ["forget", "--host", config.host, "--tag", config.tag + "," + APP_ROLE,
                       "--keep-tag", LOG_ROLE, "--group-by", "host",
                       "--keep-last", "2", "--keep-daily", str(daily), "--keep-weekly", str(weekly), "--keep-monthly", str(monthly)]
            if args.apply:
                status = read_status(config)
                if status.get("state") != "success" or not health(config):
                    raise BackupError("Retention apply requires a recent successful backup for this repository/host/tag")
                options.append("--prune")
            else:
                options.append("--dry-run")
            options.append("--json")
            result = job.restic("Repository retention", options)
            print(result)
            if args.apply:
                try:
                    import catalog
                    for group in json.loads(result):
                        for removed in group.get("remove", []):
                            catalog.remove(config, removed["id"])
                except (OSError, ValueError, TypeError, KeyError):
                    print("Retention completed; local index cleanup needs review. Snapshot details verify availability before recovery.", file=sys.stderr, flush=True)
    return 0


if __name__ == "__main__":
    # The importer and optional panel share this module's signal/config state.
    sys.modules.setdefault("runner", sys.modules[__name__])
    for signum in (signal.SIGTERM, signal.SIGINT):
        signal.signal(signum, stop)
    try:
        sys.exit(main())
    except BackupError as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
    except Exception:
        # Credentials can appear in exceptions from libraries/subprocesses; never print them.
        print("Backup operation failed; check configuration and permissions", file=sys.stderr)
        sys.exit(1)

"""Explicit, resumable historical index import. Never run from an HTTP request."""

import fcntl
import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time

import catalog
import runner


def import_batch(config, batch_size=100, restart=False):
    if not 1 <= batch_size <= 200:
        raise runner.BackupError("Index batch size must be between 1 and 200")
    config.prepare()
    # Import state follows the shared catalog scope so a writer can resume an
    # import that includes snapshots from log-only nodes.
    directory = config.state / "catalog-import" / catalog.catalog_identity(config)
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (directory / "import.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise runner.BackupError("Another historical index import is running") from None
        ids, cursor = directory / "ids", directory / "cursor.json"
        if restart or not ids.exists():
            # Only object IDs are streamed to disk. Metadata is fetched one object
            # at a time below; this explicit command never buffers the repository.
            part = directory / "ids.part"
            env = config.repository_env()
            env = {key: value for key, value in env.items() if not key.startswith("PANEL_")}
            with part.open("w+b") as output, tempfile.TemporaryFile(dir=directory) as errors:
                process = subprocess.Popen(["restic", "--no-lock", "--no-cache", "list", "snapshots"],
                                           env=env, stdout=output, stderr=errors, start_new_session=True)
                deadline = time.monotonic() + min(config.timeout, 600)
                try:
                    while process.poll() is None:
                        if runner.STOPPING or time.monotonic() >= deadline:
                            raise runner.BackupError("Historical ID enumeration interrupted or timed out")
                        if output.tell() > 256 * runner.MB or errors.tell() > runner.MB:
                            raise runner.BackupError("Historical ID enumeration exceeds its disk limit")
                        if shutil.disk_usage(directory).free < config.min_free:
                            raise runner.BackupError("Insufficient free space for historical ID enumeration")
                        time.sleep(0.2)
                    if process.returncode or output.tell() > 256 * runner.MB or errors.tell() > runner.MB:
                        raise runner.BackupError("Cannot enumerate historical IDs; check repository access")
                    output.flush()
                    os.fsync(output.fileno())
                finally:
                    try:
                        os.killpg(process.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    process.wait()
            # Reset the cursor first: a crash then only replays old IDs safely.
            cursor.unlink(missing_ok=True)
            part.replace(ids)
            catalog.mark_partial(config)
        position = 0
        if cursor.exists():
            try:
                position = json.loads(cursor.read_text())["position"]
                if not isinstance(position, int) or not 0 <= position <= ids.stat().st_size:
                    raise ValueError()
            except (ValueError, KeyError, TypeError):
                raise runner.BackupError("Index import cursor is invalid; rerun with --restart") from None
        processed, indexed, complete = 0, 0, False
        job = runner.Job(config)
        with ids.open("rb") as source:
            source.seek(position)
            while processed < batch_size:
                if runner.STOPPING:
                    raise runner.BackupError("Historical index import interrupted")
                line = source.readline(67)
                if not line:
                    complete = True
                    break
                snapshot_id = line.strip().decode("ascii", errors="replace")
                if not re.fullmatch(r"[0-9a-f]{64}", snapshot_id):
                    raise runner.BackupError("Historical ID list is invalid; rerun with --restart")
                # A full ID avoids Restic's short-ID resolution or snapshots scan.
                output = job.restic("Historical snapshot read", ["--no-lock", "--no-cache", "cat", "snapshot", snapshot_id])
                try:
                    raw = json.loads(output)
                    if not isinstance(raw, dict):
                        raise ValueError()
                    raw["id"] = snapshot_id
                    if catalog.record(config, raw) is not None:
                        indexed += 1
                except ValueError:
                    raise runner.BackupError("Historical snapshot metadata is invalid") from None
                processed += 1
                position = source.tell()
                temporary = directory / "cursor.json.part"
                with temporary.open("w") as target:
                    json.dump({"position": position}, target)
                    target.flush()
                    os.fsync(target.fileno())
                temporary.replace(cursor)
            complete = complete or position == ids.stat().st_size
        if complete:
            catalog.mark_import_complete(config)
        return {"processed": processed, "indexed": indexed, "complete": complete,
                "next": None if complete else "Run index-snapshots again to continue the next batch"}

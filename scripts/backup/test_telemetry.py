"""Backup progress remains useful without affecting backup/restore correctness."""

import contextlib
import datetime as dt
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

import runner


APP_ID = "a" * 64
LOG_ID = "b" * 64


class TelemetryTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.env = {
            "BACKUP_STATE_DIR": str(self.root / "state"),
            "BACKUP_CACHE_DIR": str(self.root / "cache"),
            "BACKUP_SOURCE_DIR": str(self.root / "source"),
            "BACKUP_REPOSITORY": str(self.root / "repository"),
            "BACKUP_PASSWORD_FILE": str(self.root / "password"),
            "BACKUP_DB_PASSWORD": "database-secret-that-must-not-be-in-runtime",
            "BACKUP_MIN_FREE_MB": "1",
            "BACKUP_SCHEDULE_MODE": "interval",
            "BACKUP_INTERVAL": "1h",
            "BACKUP_RETRIES": "0",
        }
        (self.root / "password").write_text("repository-test-password\n")
        for name in ("data", "logs", "config"):
            directory = self.root / "source" / name
            directory.mkdir(parents=True)
            (directory / "fixture.txt").write_text(name)
        self.config = runner.Config(self.env)
        self.config.prepare()
        runner.STOPPING = False
        self.addCleanup(setattr, runner, "STOPPING", False)

    def runtime(self):
        return json.loads((self.config.state / "runtime.json").read_text())

    def test_heartbeat_marks_running_job_fresh_without_changing_health_receipt(self):
        receipt = {"state": "success", "success_at": "2026-11-17T00:00:00+00:00",
                   "snapshot_id": APP_ID}
        runner.write_status(self.config, receipt)
        runtime = runner.RuntimeStatus(self.config)
        with mock.patch.object(runner.time, "monotonic", side_effect=[0, 9, 10]), \
                mock.patch.object(runner, "utcnow", side_effect=[
                    "2026-11-17T01:00:00+00:00", "2026-11-17T01:00:10+00:00"]):
            runtime.update("running", "uploading", "application", started_at="2026-11-17T01:00:00+00:00")
            runtime.heartbeat()
            self.assertEqual(self.runtime()["updated_at"], "2026-11-17T01:00:00+00:00")
            runtime.heartbeat()
        self.assertEqual(self.runtime(), {
            "state": "running", "phase": "uploading", "kind": "application",
            "started_at": "2026-11-17T01:00:00+00:00", "next_run_at": None,
            "updated_at": "2026-11-17T01:00:10+00:00",
            "identity": self.config.identity(),
        })
        self.assertEqual(runner.read_status(self.config), receipt)

    def test_unwritable_runtime_does_not_turn_successful_backup_into_failure(self):
        (self.config.state / "runtime.json.part").mkdir()
        with mock.patch.object(runner.Job, "backup", return_value=APP_ID), \
                contextlib.redirect_stdout(io.StringIO()):
            runner.perform_backup(self.config)
        self.assertEqual(runner.read_status(self.config)["state"], "success")
        self.assertEqual(runner.read_status(self.config)["snapshot_id"], APP_ID)

    def test_long_running_command_keeps_its_phase_heartbeat_current(self):
        progress = runner.RuntimeStatus(self.config)
        process = mock.Mock(pid=123, returncode=0)
        process.poll.side_effect = [None, None, 0]
        with mock.patch.object(runner.time, "monotonic", side_effect=[0, 0, 0, 10, 10, 20, 20]), \
                mock.patch.object(runner, "utcnow", side_effect=[
                    "2026-11-17T01:00:00+00:00", "2026-11-17T01:00:10+00:00",
                    "2026-11-17T01:00:20+00:00"]), \
                mock.patch.object(runner.subprocess, "Popen", return_value=process), \
                mock.patch.object(runner.time, "sleep"), mock.patch.object(runner.os, "killpg"):
            progress.update("running", "archiving_logs", "logs")
            job = runner.Job(self.config, runtime=progress)
            self.assertEqual(job.command("Encrypted log archive", ["restic"], monitor=False), "")
        self.assertEqual(self.runtime()["updated_at"], "2026-11-17T01:00:20+00:00")
        self.assertEqual(self.runtime()["phase"], "archiving_logs")
        self.assertEqual(self.runtime()["kind"], "logs")

    def test_waiting_scheduler_cannot_overwrite_active_manual_job(self):
        waiting = runner.RuntimeStatus(self.config)
        active = runner.RuntimeStatus(self.config)
        with runner.job_lock(self.config):
            active.update("running", "exporting", "application", started_at="2026-11-17T00:00:00+00:00")
            waiting.update("waiting", "waiting", next_run_at="2026-11-17T01:00:00+00:00")
            self.assertEqual(self.runtime()["phase"], "exporting")
        waiting.heartbeat(force=True)
        self.assertEqual(self.runtime()["state"], "waiting")
        self.assertEqual(self.runtime()["next_run_at"], "2026-11-17T01:00:00+00:00")

    def test_read_commands_leave_scheduler_progress_untouched(self):
        progress = runner.RuntimeStatus(self.config)
        progress.update("waiting", "waiting", next_run_at="2026-11-18T03:30:00+08:00")
        # A scheduler has already created its lock file on the first attempt.
        with runner.job_lock(self.config):
            progress.update("success", "success")
        progress.update("waiting", "waiting", next_run_at="2026-11-18T03:30:00+08:00")
        before = (self.config.state / "runtime.json").read_bytes()
        for command in ("snapshots", "log-snapshots", "check", "health"):
            with self.subTest(command=command), mock.patch.dict(os.environ, self.env, clear=True), \
                    mock.patch.object(runner.Job, "restic", return_value="[]"), \
                    contextlib.redirect_stdout(io.StringIO()):
                runner.main([command])
            self.assertEqual((self.config.state / "runtime.json").read_bytes(), before)

    def test_scheduler_publishes_next_run_after_success(self):
        scheduled = dt.datetime(2026, 11, 18, 3, 30, tzinfo=dt.timezone.utc)
        with mock.patch.dict(os.environ, self.env, clear=True), \
                mock.patch.object(runner.Job, "backup", return_value=APP_ID), \
                mock.patch.object(runner, "next_run", return_value=scheduled), \
                mock.patch.object(runner.time, "sleep", side_effect=lambda _seconds: setattr(runner, "STOPPING", True)), \
                contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(runner.main(["run"]), 0)
        self.assertEqual(self.runtime()["state"], "waiting")
        self.assertEqual(self.runtime()["next_run_at"], scheduled.isoformat())
        self.assertEqual(runner.read_status(self.config)["state"], "success")

    def test_phase_and_logs_receipt_survive_later_database_failure(self):
        observed = []

        def command(stage, args, env=None, monitor=True):
            observed.append(self.runtime())
            if args[0] == "pg_dump":
                return "pg_dump (PostgreSQL) 15.20"
            if args[0] in ("restic", "rclone"):
                return args[0] + " version"
            raise runner.BackupError("PostgreSQL readiness failed")

        def restic(stage, args):
            observed.append(self.runtime())
            if args == ["cat", "config"]:
                return json.dumps({"id": "c" * 64})
            if args[0] == "backup":
                return json.dumps({"message_type": "summary", "snapshot_id": LOG_ID})
            if args[0] == "snapshots":
                return json.dumps([{"id": LOG_ID, "hostname": self.config.host,
                                    "tags": [self.config.tag, runner.LOG_ROLE, runner.log_node_tag(self.config.node_id),
                                             runner.source_node_tag(self.config.node_id)],
                                    "paths": [str(self.config.source / "logs")]}])
            self.fail("Unexpected repository command")

        with mock.patch.object(runner.Job, "command", side_effect=command), \
                mock.patch.object(runner.Job, "restic", side_effect=restic), \
                contextlib.redirect_stdout(io.StringIO()), \
                self.assertRaisesRegex(runner.BackupError, "PostgreSQL readiness failed"):
            runner.perform_backup(self.config)
        phases = [(item["phase"], item["kind"]) for item in observed]
        self.assertIn(("repository", None), phases)
        self.assertIn(("archiving_logs", "logs"), phases)
        self.assertIn(("verifying", "logs"), phases)
        self.assertIn(("exporting", "application"), phases)
        self.assertEqual(self.runtime()["state"], "failed")
        self.assertEqual(self.runtime()["phase"], "error")
        self.assertEqual(runner.read_status(self.config)["logs_snapshot_id"], LOG_ID)
        self.assertNotIn(self.env["BACKUP_DB_PASSWORD"], json.dumps(observed + [self.runtime()]))


if __name__ == "__main__":
    unittest.main()

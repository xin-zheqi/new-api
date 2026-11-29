"""Historical indexing is bounded, resumable, and never mutates the repository."""

import contextlib
import io
import json
import os
from pathlib import Path
import signal
import tempfile
import unittest
from unittest import mock

import catalog
import catalog_import
import runner


class CatalogImportTests(unittest.TestCase):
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
            "BACKUP_MIN_FREE_MB": "1", "BACKUP_RETRIES": "0",
            "PANEL_USERNAME": "operator", "PANEL_PASSWORD": "panel-password-must-not-reach-restic",
        }
        (self.root / "password").write_text("repository-test-password")
        repository = self.root / "repository"
        repository.mkdir()
        (repository / "untouched").write_bytes(b"immutable repository data")
        self.config = runner.Config(self.env)
        self.config.prepare()
        self.directory = self.config.state / "catalog-import" / catalog.catalog_identity(self.config)
        self.ids = [f"{number:064x}" for number in range(1, 5)]
        self.receipts = {}
        for number, snapshot_id in enumerate(self.ids):
            self.receipts[snapshot_id] = {
                "time": f"2026-11-17T0{number}:00:00Z", "hostname": self.config.host,
                "tags": [self.config.tag, runner.LOG_ROLE if number == 1 else runner.APP_ROLE],
                "paths": ["/source/logs"] if number == 1 else ["/source", "/state/job-fixture"],
            }
        self.receipts[self.ids[3]]["hostname"] = "another-host"
        self.reads, self.enumerations = [], []
        runner.STOPPING = False
        self.addCleanup(setattr, runner, "STOPPING", False)

    def enumerate_ids(self, args, **kwargs):
        self.enumerations.append((args, kwargs["env"]))
        self.assertEqual(args, ["restic", "--no-lock", "--no-cache", "list", "snapshots"])
        self.assertFalse(any(key.startswith("PANEL_") for key in kwargs["env"]))
        kwargs["stdout"].write("".join(value + "\n" for value in self.ids).encode())
        kwargs["stdout"].flush()
        process = mock.Mock(pid=123456, returncode=0)
        process.poll.return_value = 0
        return process

    def read_snapshot(self, _stage, args):
        self.assertEqual(args[:4], ["--no-lock", "--no-cache", "cat", "snapshot"])
        self.assertEqual(len(args), 5)
        self.assertRegex(args[4], r"^[a-f0-9]{64}$")
        self.reads.append(args[4])
        return json.dumps(self.receipts[args[4]])

    def read_direct(self, stage, args, env=None, monitor=True):
        self.assertEqual(args[0], "restic")
        self.assertFalse(monitor)
        return self.read_snapshot(stage, args[1:])

    def test_batched_import_resumes_without_reenumerating_and_is_idempotent(self):
        with mock.patch.object(catalog_import.subprocess, "Popen", side_effect=self.enumerate_ids), \
                mock.patch.object(catalog_import.os, "killpg") as kill, \
                mock.patch.object(runner.Job, "restic", side_effect=self.read_snapshot):
            first = catalog_import.import_batch(self.config, 2)
            self.assertEqual((first["processed"], first["indexed"], first["complete"]), (2, 2, False))
            self.assertEqual(catalog.metadata(self.config)["coverage"], "partial")
            self.assertEqual(json.loads((self.directory / "cursor.json").read_text())["position"], 130)
            second = catalog_import.import_batch(self.config, 2)
            self.assertEqual((second["processed"], second["indexed"], second["complete"]), (2, 1, True))
            self.assertEqual(catalog.metadata(self.config)["coverage"], "complete")
            self.assertEqual(self.reads, self.ids)
            self.assertEqual(len(self.enumerations), 1)
            self.assertEqual(catalog_import.import_batch(self.config, 2)["processed"], 0)
            self.assertEqual(len(self.reads), 4)
            restarted = catalog_import.import_batch(self.config, 4, restart=True)
            self.assertTrue(restarted["complete"])
            self.assertEqual(len(self.enumerations), 2)
        self.assertEqual(kill.call_args_list, [mock.call(123456, signal.SIGKILL)] * 2)
        self.assertIsNone(catalog.detail(self.config, self.ids[3]))
        results = catalog.query(self.config, {"from": "2026-11-17T00:00:00Z", "to": "2026-11-18T00:00:00Z"})
        self.assertEqual(results["total"], 3)
        self.assertEqual(len(list((catalog.index_root(self.config) / "ids").glob("*/*.json"))), 3)
        self.assertEqual((self.root / "repository" / "untouched").read_bytes(), b"immutable repository data")
        self.assertEqual([p.name for p in (self.root / "repository").iterdir()], ["untouched"])

    def test_remote_failure_keeps_cursor_on_first_unprocessed_id(self):
        def fail_second(stage, args):
            if args[-1] == self.ids[1]:
                raise runner.BackupError("Historical snapshot read failed")
            return self.read_snapshot(stage, args)

        with mock.patch.object(catalog_import.subprocess, "Popen", side_effect=self.enumerate_ids), \
                mock.patch.object(catalog_import.os, "killpg"), \
                mock.patch.object(runner.Job, "restic", side_effect=fail_second), \
                self.assertRaisesRegex(runner.BackupError, "Historical snapshot read failed"):
            catalog_import.import_batch(self.config, 3)
        self.assertEqual(json.loads((self.directory / "cursor.json").read_text())["position"], 65)
        self.assertIsNotNone(catalog.detail(self.config, self.ids[0]))
        with mock.patch.object(catalog_import.subprocess, "Popen") as enumerate_again, \
                mock.patch.object(runner.Job, "restic", side_effect=self.read_snapshot):
            result = catalog_import.import_batch(self.config, 1)
        enumerate_again.assert_not_called()
        self.assertEqual(result["indexed"], 1)
        self.assertEqual(self.reads, self.ids[:2])

    def test_failed_reenumeration_preserves_previous_resume_cursor_and_ids(self):
        with mock.patch.object(catalog_import.subprocess, "Popen", side_effect=self.enumerate_ids), \
                mock.patch.object(catalog_import.os, "killpg"), \
                mock.patch.object(runner.Job, "restic", side_effect=self.read_snapshot):
            catalog_import.import_batch(self.config, 1)
        previous_ids = (self.directory / "ids").read_bytes()
        previous_cursor = (self.directory / "cursor.json").read_bytes()

        def failed_process(args, **kwargs):
            process = self.enumerate_ids(args, **kwargs)
            process.returncode = 1
            return process

        with mock.patch.object(catalog_import.subprocess, "Popen", side_effect=failed_process), \
                mock.patch.object(catalog_import.os, "killpg"), \
                mock.patch.object(runner.Job, "restic") as read, \
                self.assertRaisesRegex(runner.BackupError, "Cannot enumerate"):
            catalog_import.import_batch(self.config, 1, restart=True)
        read.assert_not_called()
        self.assertEqual((self.directory / "ids").read_bytes(), previous_ids)
        self.assertEqual((self.directory / "cursor.json").read_bytes(), previous_cursor)

    def test_restart_marks_previously_complete_index_partial_until_done(self):
        with mock.patch.object(catalog_import.subprocess, "Popen", side_effect=self.enumerate_ids), \
                mock.patch.object(catalog_import.os, "killpg"), \
                mock.patch.object(runner.Job, "restic", side_effect=self.read_snapshot):
            catalog_import.import_batch(self.config, 4)
            self.assertEqual(catalog.metadata(self.config)["coverage"], "complete")
            result = catalog_import.import_batch(self.config, 1, restart=True)
        self.assertFalse(result["complete"])
        self.assertEqual(catalog.metadata(self.config)["coverage"], "partial")

    def test_invalid_id_or_cursor_never_becomes_a_repository_argument(self):
        self.directory.mkdir(parents=True)
        ids = self.directory / "ids"
        ids.write_text("$(touch /tmp/owned)\n")
        with mock.patch.object(runner.Job, "restic") as read, \
                self.assertRaisesRegex(runner.BackupError, "ID list is invalid"):
            catalog_import.import_batch(self.config, 1)
        read.assert_not_called()
        ids.write_text(self.ids[0] + "\n")
        (self.directory / "cursor.json").write_text('{"position":999999}')
        with mock.patch.object(runner.Job, "restic") as read, \
                self.assertRaisesRegex(runner.BackupError, "cursor is invalid"):
            catalog_import.import_batch(self.config, 1)
        read.assert_not_called()

    def test_invalid_metadata_does_not_skip_the_snapshot_on_resume(self):
        self.directory.mkdir(parents=True)
        (self.directory / "ids").write_text(self.ids[0] + "\n")
        with mock.patch.object(runner.Job, "restic", return_value="[]"), \
                self.assertRaisesRegex(runner.BackupError, "metadata is invalid"):
            catalog_import.import_batch(self.config, 1)
        self.assertFalse((self.directory / "cursor.json").exists())
        with mock.patch.object(runner.Job, "restic", side_effect=self.read_snapshot):
            self.assertTrue(catalog_import.import_batch(self.config, 1)["complete"])

    def test_enumeration_output_is_bounded_even_if_process_already_exited(self):
        def excessive_errors(args, **kwargs):
            process = self.enumerate_ids(args, **kwargs)
            kwargs["stderr"].write(b"x" * (runner.MB + 1))
            kwargs["stderr"].flush()
            return process

        with mock.patch.object(catalog_import.subprocess, "Popen", side_effect=excessive_errors), \
                mock.patch.object(catalog_import.os, "killpg"), \
                mock.patch.object(runner.Job, "restic") as read, \
                self.assertRaisesRegex(runner.BackupError, "Cannot enumerate"):
            catalog_import.import_batch(self.config)
        read.assert_not_called()
        self.assertFalse((self.directory / "ids").exists())

    def test_bounded_find_cli_reads_only_local_index(self):
        catalog.record(self.config, {**self.receipts[self.ids[0]], "id": self.ids[0]})
        with mock.patch.dict(os.environ, self.env, clear=True), \
                mock.patch.object(runner.Job, "restic") as remote, \
                contextlib.redirect_stdout(io.StringIO()) as output:
            result = runner.main(["find-snapshots", "--q", self.ids[0][:8],
                                  "--from", "2026-11-17T00:00:00Z", "--to", "2026-11-18T00:00:00Z"])
        self.assertEqual(result, 0)
        self.assertEqual(json.loads(output.getvalue())["items"][0]["id"], self.ids[0])
        remote.assert_not_called()

    def test_detail_cli_reads_exact_id_without_local_index_and_rejects_foreign_or_ambiguous_roles(self):
        self.assertFalse(catalog.index_root(self.config).exists())
        with mock.patch.dict(os.environ, self.env, clear=True), \
                mock.patch.object(runner.Job, "command", side_effect=self.read_direct), \
                contextlib.redirect_stdout(io.StringIO()) as output:
            self.assertEqual(runner.main(["snapshot-detail", self.ids[0]]), 0)
        detail = json.loads(output.getvalue())
        self.assertEqual(detail["id"], self.ids[0])
        self.assertIsNotNone(detail["verified_at"])
        self.assertIn("restore-files " + self.ids[0], detail["restore_command"])
        self.assertEqual(self.reads, [self.ids[0]])
        self.assertFalse(catalog.index_root(self.config).exists())
        for changes in ({"hostname": "another-host"}, {"tags": [self.config.tag, runner.LOG_ROLE, runner.APP_ROLE]},
                        {"tags": [self.config.tag]}, {"tags": ["another-tag", runner.APP_ROLE]}, {"tags": None}):
            receipt = self.receipts[self.ids[0]] | changes
            with self.subTest(changes=changes), mock.patch.dict(os.environ, self.env, clear=True), \
                    mock.patch.object(runner.Job, "command", return_value=json.dumps(receipt)), \
                    contextlib.redirect_stdout(io.StringIO()), self.assertRaises(runner.BackupError):
                runner.main(["snapshot-detail", self.ids[0]])

    def test_full_id_search_recovers_record_without_local_catalog(self):
        with mock.patch.dict(os.environ, self.env, clear=True), \
                mock.patch.object(runner.Job, "command", side_effect=self.read_direct), \
                contextlib.redirect_stdout(io.StringIO()) as output:
            self.assertEqual(runner.main(["find-snapshots", "--q", self.ids[1]]), 0)
        result = json.loads(output.getvalue())
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["items"][0]["id"], self.ids[1])
        self.assertEqual(result["items"][0]["kind"], "logs")
        self.assertEqual(self.reads, [self.ids[1]])
        self.assertFalse(catalog.index_root(self.config).exists())


if __name__ == "__main__":
    unittest.main()

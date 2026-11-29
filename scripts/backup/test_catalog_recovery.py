"""Prove loss of all local state cannot make encrypted log backups unrecoverable."""

import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

import catalog
import catalog_import
import runner


@unittest.skipUnless(shutil.which("restic"), "requires the backup image's real Restic binary")
class LostIndexRecoveryTests(unittest.TestCase):
    def test_remote_repository_and_password_restore_without_any_local_state(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            password = root / "password"
            password.write_text("disposable-recovery-test-password")
            source = root / "source"
            logs = source / "logs"
            logs.mkdir(parents=True)
            config = runner.Config({
                "PATH": "/usr/local/bin:/usr/bin:/bin", "TZ": "UTC",
                "BACKUP_HOST": "newapi", "BACKUP_NODE_ID": "primary-1",
                "BACKUP_REPOSITORY": str(root / "repository"),
                "BACKUP_PASSWORD_FILE": str(password), "BACKUP_STATE_DIR": str(root / "state"),
                "BACKUP_CACHE_DIR": str(root / "cache"), "BACKUP_SOURCE_DIR": str(source),
                "BACKUP_MIN_FREE_MB": "1", "BACKUP_RETRIES": "0", "BACKUP_TIMEOUT_SECONDS": "60",
            })
            config.prepare()
            env = config.repository_env()
            subprocess.run(["restic", "init"], env=env, check=True, capture_output=True)
            saved = []
            for content in ("first historical log\n", "first historical log\nappended line\n"):
                (logs / "application.log").write_text(content)
                result = subprocess.run(["restic", "backup", "--quiet", "--json", "--host", config.host,
                                         "--tag", config.tag + "," + runner.LOG_ROLE + "," +
                                         runner.log_node_tag(config.node_id), str(logs)],
                                        env=env, check=True, capture_output=True, text=True)
                snapshot_id = json.loads(result.stdout.strip().splitlines()[-1])["snapshot_id"]
                raw = json.loads(subprocess.run(["restic", "cat", "snapshot", snapshot_id], env=env,
                                                check=True, capture_output=True, text=True).stdout)
                raw["id"] = snapshot_id
                catalog.record(config, raw)
                saved.append(snapshot_id)
            # Only this test's newly created local state/source are removed.
            shutil.rmtree(config.state)
            shutil.rmtree(config.cache)
            shutil.rmtree(source)
            item = runner.query_snapshot(config, saved[0])
            self.assertEqual(item["kind"], "logs")
            self.assertIn(saved[0], item["restore_command"])
            self.assertNotIn("--node", item["restore_command"])
            self.assertFalse(catalog.index_root(config).exists())
            destination = root / "restored"
            runner.Job(config).restore_files(saved[0], str(destination), logs_only=True)
            restored = list(destination.rglob("application.log"))
            self.assertEqual(len(restored), 1)
            self.assertEqual(restored[0].read_text(), "first historical log\n")
            first = catalog_import.import_batch(config, batch_size=1)
            self.assertEqual(first["processed"], 1)
            self.assertFalse(first["complete"])
            second = catalog_import.import_batch(config, batch_size=1)
            self.assertTrue(second["complete"])
            self.assertEqual(catalog.metadata(config)["coverage"], "complete")
            self.assertEqual(catalog.query(config, {})["total"], 2)
            # A different node can inspect the same deployment's history, but
            # must deliberately opt in before extracting another node's logs.
            other_node = runner.Config({**config.env, "BACKUP_NODE_ID": "replica-1"})
            for viewer in (config, other_node):
                remote = runner.query_snapshot(viewer, saved[0])
                local = catalog.detail(viewer, saved[0])
                for key in ("restore_available", "restore_reason", "restore_command"):
                    self.assertEqual(remote[key], local[key])
                self.assertEqual(remote["restore_available"], viewer.node_id == config.node_id)
            cross_target = root / "cross-node"
            with self.assertRaisesRegex(runner.BackupError, "explicit matching --node"):
                runner.Job(other_node).restore_files(saved[0], str(cross_target), logs_only=True)
            self.assertFalse(cross_target.exists())
            runner.Job(other_node).restore_files(saved[0], str(cross_target), logs_only=True,
                                                node_id=config.node_id)
            self.assertEqual(next(cross_target.rglob("application.log")).read_text(), "first historical log\n")


if __name__ == "__main__":
    unittest.main()

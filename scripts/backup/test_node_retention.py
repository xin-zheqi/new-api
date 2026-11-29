"""Origin labels must not split database retention when the writer changes."""

import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest import mock

import runner


@unittest.skipUnless(shutil.which("restic"), "requires the backup image's real Restic binary")
class NodeRetentionTests(unittest.TestCase):
    def test_retention_spans_writer_nodes_and_preserves_logs_and_other_deployments(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            password = root / "password"
            password.write_text("disposable-retention-test-password")
            source = root / "source"
            source.mkdir()
            (source / "fixture.txt").write_text("retention fixture")
            config = runner.Config({
                "PATH": "/usr/local/bin:/usr/bin:/bin", "TZ": "UTC",
                "BACKUP_HOST": "newapi", "BACKUP_TAG": "deployment-a", "BACKUP_NODE_ID": "replica-1",
                "BACKUP_REPOSITORY": str(root / "repository"),
                "BACKUP_PASSWORD_FILE": str(password), "BACKUP_STATE_DIR": str(root / "state"),
                "BACKUP_CACHE_DIR": str(root / "cache"), "BACKUP_SOURCE_DIR": str(source),
                "BACKUP_MIN_FREE_MB": "1", "BACKUP_RETRIES": "0", "BACKUP_TIMEOUT_SECONDS": "60",
                "BACKUP_KEEP_DAILY": "2", "BACKUP_KEEP_WEEKLY": "0", "BACKUP_KEEP_MONTHLY": "0",
            })
            config.prepare()
            env = config.repository_env()
            subprocess.run(["restic", "init"], env=env, check=True, capture_output=True)
            app_tags = [config.tag, runner.APP_ROLE]
            cases = [
                ("legacy", "2020-01-01 00:00:00", config.host, app_tags),
                ("old-writer-obsolete", "2020-01-02 00:00:00", config.host,
                 [*app_tags, runner.source_node_tag("primary-1")]),
                ("old-writer-retained", "2020-01-02 01:00:00", config.host,
                 [*app_tags, runner.source_node_tag("primary-1")]),
                ("new-writer-first", "2020-01-03 00:00:00", config.host,
                 [*app_tags, runner.source_node_tag("replica-1")]),
                ("new-writer-latest", "2020-01-03 01:00:00", config.host,
                 [*app_tags, runner.source_node_tag("replica-1")]),
                ("logs", "2020-01-01 00:00:00", config.host,
                 [config.tag, runner.LOG_ROLE, runner.log_node_tag("primary-1"), runner.source_node_tag("primary-1")]),
                ("other-tag", "2020-01-01 00:00:00", config.host, ["deployment-b", runner.APP_ROLE]),
                ("other-host", "2020-01-01 00:00:00", "other-deployment", app_tags),
            ]
            ids = {}
            for name, timestamp, host, tags in cases:
                output = subprocess.run([
                    "restic", "backup", "--quiet", "--json", "--host", host, "--tag", ",".join(tags),
                    "--time", timestamp, str(source),
                ], env=env, check=True, capture_output=True, text=True).stdout
                ids[name] = json.loads(output.strip().splitlines()[-1])["snapshot_id"]
            runner.write_status(config, {"state": "success", "identity": config.identity(),
                                         "success_at": runner.utcnow()})
            with mock.patch.dict(os.environ, config.env, clear=True), contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(runner.main(["retention", "--apply"]), 0)
            remaining = json.loads(subprocess.run(["restic", "snapshots", "--json"], env=env,
                check=True, capture_output=True, text=True).stdout)
            self.assertEqual({item["id"] for item in remaining}, {
                ids["old-writer-retained"],
                ids["new-writer-first"], ids["new-writer-latest"], ids["logs"], ids["other-tag"], ids["other-host"],
            })


if __name__ == "__main__":
    unittest.main()

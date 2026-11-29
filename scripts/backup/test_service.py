"""Optional panel supervision never leaks credentials or leaves sibling processes."""

import contextlib
import io
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import unittest
from unittest import mock

import panel
import runner
import service


class ServiceTests(unittest.TestCase):
    def setUp(self):
        self.children = [mock.Mock(), mock.Mock()]
        for child in self.children:
            child.poll.return_value = None
        self.handlers = {}
        self.previous = {signal.SIGTERM: object(), signal.SIGINT: object()}
        self.env = {"PANEL_ENABLED": "true", "PANEL_USERNAME": "operator",
                    "PANEL_PASSWORD": "panel-password-for-tests", "BACKUP_DB_PASSWORD": "db-password",
                    "BACKUP_DB_PASSWORD_FILE": "/secret/db-password", "BACKUP_S3_ACCESS_KEY_ID": "storage-key"}

    def register_signal(self, sig, handler):
        self.handlers[sig] = handler
        return self.previous[sig]

    def stop_during_wait(self, _seconds):
        self.handlers[signal.SIGTERM](signal.SIGTERM, None)

    def test_shutdown_reaps_both_children_and_keeps_credentials_separate(self):
        with mock.patch.dict(os.environ, self.env, clear=True), \
                mock.patch.object(panel, "PanelConfig"), \
                mock.patch.object(service.subprocess, "Popen", side_effect=self.children) as start, \
                mock.patch.object(service.signal, "signal", side_effect=self.register_signal), \
                mock.patch.object(service.time, "sleep", side_effect=self.stop_during_wait):
            self.assertEqual(service.run(), 0)
        calls = start.call_args_list
        self.assertTrue(calls[0].args[0][-1].endswith("panel.py"))
        self.assertEqual(calls[1].args[0][-1], "run")
        panel_env, backup_env = calls[0].kwargs["env"], calls[1].kwargs["env"]
        self.assertEqual(panel_env["PANEL_PASSWORD"], self.env["PANEL_PASSWORD"])
        self.assertNotIn("BACKUP_DB_PASSWORD", panel_env)
        self.assertNotIn("BACKUP_DB_PASSWORD_FILE", panel_env)
        self.assertEqual(backup_env["PANEL_ENABLED"], "false")
        self.assertNotIn("PANEL_PASSWORD", backup_env)
        self.assertNotIn("PANEL_USERNAME", backup_env)
        self.assertEqual(backup_env["BACKUP_DB_PASSWORD"], self.env["BACKUP_DB_PASSWORD"])
        for child in self.children:
            child.terminate.assert_called_once_with()
            child.wait.assert_called_once()
            child.kill.assert_not_called()
        self.assertEqual(self.handlers, self.previous)

    def test_one_child_exit_stops_the_other_and_requests_container_restart(self):
        self.children[0].poll.return_value = 1
        with mock.patch.object(panel, "PanelConfig"), \
                mock.patch.object(service.subprocess, "Popen", side_effect=self.children), \
                mock.patch.object(service.signal, "signal", side_effect=self.register_signal), \
                mock.patch.object(service.time, "sleep") as sleep, \
                contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(service.run(), 1)
        sleep.assert_not_called()
        self.children[0].terminate.assert_not_called()
        self.children[1].terminate.assert_called_once_with()
        for child in self.children:
            child.wait.assert_called_once()

    def test_failed_second_spawn_cleans_up_the_first_child(self):
        with mock.patch.object(panel, "PanelConfig"), \
                mock.patch.object(service.subprocess, "Popen", side_effect=[self.children[0], OSError("spawn failed")]), \
                mock.patch.object(service.signal, "signal", side_effect=self.register_signal), \
                self.assertRaises(OSError):
            service.run()
        self.children[0].terminate.assert_called_once_with()
        self.children[0].wait.assert_called_once()
        self.assertEqual(self.handlers, self.previous)

    def test_unresponsive_child_is_killed_after_bounded_grace_period(self):
        self.children[0].wait.side_effect = [subprocess.TimeoutExpired("panel", 20), 0]
        with mock.patch.object(panel, "PanelConfig"), \
                mock.patch.object(service.subprocess, "Popen", side_effect=self.children), \
                mock.patch.object(service.signal, "signal", side_effect=self.register_signal), \
                mock.patch.object(service.time, "sleep", side_effect=self.stop_during_wait):
            self.assertEqual(service.run(), 0)
        self.children[0].terminate.assert_called_once_with()
        self.children[0].kill.assert_called_once_with()
        self.assertEqual(self.children[0].wait.call_count, 2)
        self.assertLessEqual(self.children[0].wait.call_args_list[0].kwargs["timeout"], 20)
        self.children[1].terminate.assert_called_once_with()
        self.children[1].wait.assert_called_once()

    def test_invalid_panel_configuration_starts_no_children(self):
        with mock.patch.object(panel, "PanelConfig", side_effect=runner.BackupError("Invalid panel credentials")), \
                mock.patch.object(service.subprocess, "Popen") as start, \
                mock.patch.object(service.signal, "signal") as signals, \
                self.assertRaises(runner.BackupError):
            service.run()
        start.assert_not_called()
        signals.assert_not_called()

    def test_only_enabled_run_command_starts_panel_supervisor(self):
        with tempfile.TemporaryDirectory() as directory:
            env = self.env | {"BACKUP_STATE_DIR": str(Path(directory) / "state"),
                              "BACKUP_CACHE_DIR": str(Path(directory) / "cache"),
                              "BACKUP_SOURCE_DIR": str(Path(directory) / "source")}
            with mock.patch.dict(os.environ, env, clear=True), \
                    mock.patch.object(service, "run", return_value=7) as supervisor:
                self.assertEqual(runner.main(["run"]), 7)
                supervisor.assert_called_once_with()
            for command in ("backup", "snapshots", "log-snapshots", "health"):
                with self.subTest(command=command), mock.patch.dict(os.environ, env, clear=True), \
                        mock.patch.object(service, "run") as supervisor, \
                        mock.patch.object(runner, "perform_backup"), \
                        mock.patch.object(runner.Job, "restic", return_value="[]"), \
                        contextlib.redirect_stdout(io.StringIO()):
                    runner.main([command])
                    supervisor.assert_not_called()
            with mock.patch.dict(os.environ, env | {"PANEL_ENABLED": "false"}, clear=True), \
                    mock.patch.object(service, "run") as supervisor, \
                    mock.patch.object(runner, "STOPPING", True):
                self.assertEqual(runner.main(["run"]), 0)
                supervisor.assert_not_called()
            with mock.patch.dict(os.environ, env | {"PANEL_ENABLED": "invalid"}, clear=True), \
                    mock.patch.object(service, "run") as supervisor, \
                    self.assertRaisesRegex(runner.BackupError, "PANEL_ENABLED"):
                runner.main(["run"])
            supervisor.assert_not_called()


if __name__ == "__main__":
    unittest.main()

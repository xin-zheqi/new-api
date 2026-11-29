"""Read-only API, authentication, filtering and repository access contracts."""

import concurrent.futures
import datetime as dt
import fcntl
import http.client
import http.cookiejar
import json
import os
from pathlib import Path
import socket
import tempfile
import threading
import time
import unittest
from unittest import mock
import urllib.request

import panel
import catalog
from runner import APP_ROLE, LOG_ROLE, BackupError


def snapshot(number=1, kind="application", **overrides):
    result = {
        "id": f"{number:064x}", "hostname": "newapi", "time": "2026-11-17T06:00:00Z",
        "tags": ["new-api", LOG_ROLE if kind == "logs" else APP_ROLE],
        "paths": ["/source/logs"] if kind == "logs" else ["/source", "/state/job-test"],
        "summary": {"backup_start": "2026-11-17T06:00:00Z", "backup_end": "2026-11-17T06:01:00Z",
                    "total_files_processed": 4, "total_bytes_processed": 2048, "data_added_packed": 1024},
    }
    result.update(overrides)
    return result


class PanelFixture(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        for name in ("state", "cache", "static"):
            (self.root / name).mkdir()
        (self.root / "password").write_text("test-restic-password")
        (self.root / "static" / "index.html").write_text("<!doctype html><title>New API backups</title>")
        self.env = {
            "PATH": os.environ.get("PATH", ""),
            "BACKUP_STATE_DIR": str(self.root / "state"), "BACKUP_CACHE_DIR": str(self.root / "cache"),
            "BACKUP_SOURCE_DIR": str(self.root / "source"), "BACKUP_REPOSITORY": str(self.root / "repository"),
            "BACKUP_PASSWORD_FILE": str(self.root / "password"), "PANEL_USERNAME": "operator",
            "PANEL_PASSWORD": "independent-panel-password", "PANEL_STATIC_DIR": str(self.root / "static"),
        }
        self.config = panel.PanelConfig(self.env)
        self.app = panel.Panel(self.config)
        self.catalog = self.app.catalog

    def seed(self, records):
        for record in records:
            catalog.record(self.config.backup, record)


class CommandTests(PanelFixture):
    def test_real_lookup_cli_works_while_backup_runs_without_repository_access(self):
        self.seed([snapshot(1), snapshot(2, "logs")])
        with (self.root / "state" / "job.lock").open("w") as job_lock:
            fcntl.flock(job_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            result = self.catalog.query({"kind": "logs", "from": "2026-11-17T00:00:00Z", "to": "2026-11-18T00:00:00Z"})
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["items"][0]["kind"], "logs")
        self.assertFalse((self.root / "repository").exists())

    def test_panel_invokes_only_the_bounded_backup_cli_and_strips_login_credentials(self):
        def launch(command, **kwargs):
            self.assertEqual(command[:2], [panel.sys.executable, str(Path(panel.__file__).with_name("runner.py"))])
            self.assertEqual(command[2:], ["find-snapshots", "--query-json", '{"kind":"logs"}'])
            self.assertNotIn("PANEL_PASSWORD", kwargs["env"])
            self.assertEqual(kwargs["env"]["BACKUP_TIMEOUT_SECONDS"], "23")
            kwargs["stdout"].write(b'{"items":[],"total":0}')
            kwargs["stdout"].flush()
            return mock.Mock(poll=mock.Mock(return_value=0), returncode=0, pid=999999999)

        with mock.patch("panel.subprocess.Popen", side_effect=launch) as launch_mock, mock.patch("panel.os.killpg") as kill:
            self.assertEqual(self.catalog.query({"kind": "logs"})["total"], 0)
            self.assertEqual(self.catalog.query({"kind": "logs"})["total"], 0)
        self.assertEqual(launch_mock.call_count, 2)
        self.assertEqual(kill.call_args_list, [mock.call(999999999, panel.signal.SIGTERM),
                                             mock.call(999999999, panel.signal.SIGKILL)] * 2)

    def test_invalid_filters_are_rejected_before_starting_a_command(self):
        with mock.patch("panel.subprocess.Popen") as launch, self.assertRaises(ValueError):
            self.catalog.query({"from": "2020-01-01T00:00:00Z", "to": "2026-01-01T00:00:00Z"})
        launch.assert_not_called()
        with mock.patch.object(self.catalog, "command") as command:
            self.assertIsNone(self.catalog.detail("$(touch /tmp/owned)"))
        command.assert_not_called()

    def test_only_known_query_errors_can_leave_the_subprocess_boundary(self):
        def launch(_command, **kwargs):
            kwargs["stderr"].write(self.cli_error.encode())
            kwargs["stderr"].flush()
            return mock.Mock(poll=mock.Mock(return_value=1), returncode=1, pid=999999999)

        with mock.patch("panel.subprocess.Popen", side_effect=launch), mock.patch("panel.os.killpg"):
            self.cli_error = "Too many snapshots in this range; narrow the date range or select a backup type"
            with self.assertRaisesRegex(ValueError, "Too many snapshots"):
                self.catalog.query({})
            self.cli_error = "secret-access-key-with-provider-details"
            with self.assertRaisesRegex(BackupError, "Snapshot lookup failed") as caught:
                self.catalog.query({})
            self.assertNotIn("secret-access", str(caught.exception))

    def test_cancellation_waits_for_cli_to_kill_its_separate_stubborn_child_group(self):
        ready_path = str(self.root / "ready.sock")
        descendant = (
            "import os,signal,socket; signal.signal(signal.SIGTERM, signal.SIG_IGN); "
            "ready=socket.socket(socket.AF_UNIX); ready.connect(os.environ['TEST_READY_SOCKET']); "
            "ready.sendall(str(os.getpid()).encode()); ready.close(); signal.pause()"
        )
        cli = """import os,signal,sys,runner
signal.signal(signal.SIGTERM, runner.stop)
try:
    runner.Job(runner.Config()).command('Cleanup fixture', [sys.executable, '-c', os.environ['TEST_DESCENDANT']],
                                       env=dict(os.environ), monitor=False)
except runner.BackupError:
    raise SystemExit(1)
"""
        self.config.scan_timeout = 5
        self.config.backup.env.update(TEST_READY_SOCKET=ready_path, TEST_DESCENDANT=descendant,
                                      PYTHONPATH=str(Path(panel.__file__).parent))
        original_popen = panel.subprocess.Popen
        processes = []

        def launch(_command, **kwargs):
            process = original_popen([panel.sys.executable, "-c", cli], **kwargs)
            processes.append(process)
            return process

        child_pid = None
        try:
            with socket.socket(socket.AF_UNIX) as ready:
                ready.bind(ready_path)
                ready.listen(1)
                ready.settimeout(5)
                with mock.patch("panel.subprocess.Popen", side_effect=launch), concurrent.futures.ThreadPoolExecutor(max_workers=1) as executor:
                    future = executor.submit(self.catalog.query, {})
                    connection, _ = ready.accept()
                    with connection:
                        child_pid = int(connection.recv(32))
                    self.app.stopping.set()
                    with self.assertRaisesRegex(BackupError, "interrupted"):
                        future.result(timeout=12)
            self.assertEqual(processes[0].returncode, 1)
            with self.assertRaises(ProcessLookupError):
                os.kill(child_pid, 0)
        finally:
            if child_pid is not None:
                try:
                    os.killpg(child_pid, panel.signal.SIGKILL)
                except ProcessLookupError:
                    pass



class StatusTests(PanelFixture):
    def test_health_uses_matching_identity_fresh_heartbeat_and_last_success(self):
        now = dt.datetime.now(dt.timezone.utc)
        status = {"identity": self.config.backup.identity(), "state": "success", "success_at": now.isoformat(),
                  "snapshot_id": "a" * 64, "error": "credential-secret", "unexpected": "private"}
        runtime = {"identity": self.config.backup.identity(), "state": "waiting", "phase": "waiting", "updated_at": now.isoformat(),
                   "next_run_at": (now + dt.timedelta(hours=1)).isoformat()}
        (self.root / "state" / "status.json").write_text(json.dumps(status))
        (self.root / "state" / "runtime.json").write_text(json.dumps(runtime))
        result = self.app.status()
        self.assertTrue(result["backup"]["healthy"])
        self.assertEqual(result["backup"]["phase"], "waiting")
        self.assertNotIn("credential-secret", json.dumps(result))
        self.assertNotIn("private", json.dumps(result))
        runtime["identity"] = "another-repository"
        (self.root / "state" / "runtime.json").write_text(json.dumps(runtime))
        self.assertFalse(self.app.status()["backup"]["heartbeat_fresh"])
        runtime["identity"] = self.config.backup.identity()
        runtime["updated_at"] = (now - dt.timedelta(minutes=2)).isoformat()
        (self.root / "state" / "runtime.json").write_text(json.dumps(runtime))
        self.assertFalse(self.app.status()["backup"]["healthy"])
        status["identity"] = "another-repository"
        (self.root / "state" / "status.json").write_text(json.dumps(status))
        self.assertIsNone(self.app.status()["backup"]["last_success"])

    def test_missing_or_invalid_status_does_not_claim_service_is_healthy(self):
        (self.root / "state" / "runtime.json").write_text("not-json")
        result = self.app.status()
        self.assertFalse(result["backup"]["healthy"])
        self.assertEqual(result["backup"]["state"], "unknown")
        self.assertEqual(result["services"][-1]["status"], "unknown")

    def test_probe_failures_do_not_return_target_or_error_details(self):
        with mock.patch("panel.socket.create_connection", side_effect=OSError("private-host secret-value")):
            result = self.app.probe("redis", "private-host", 6379)
        self.assertEqual(result, {"name": "redis", "status": "down", "check": "tcp", "latency_ms": None})


class AuthenticationTests(PanelFixture):
    def test_credentials_and_explicit_cookie_security_configuration(self):
        for password in ("", "short", "REPLACE_WITH_PANEL_PASSWORD"):
            with self.subTest(password=password), self.assertRaises(BackupError):
                panel.PanelConfig({**self.env, "PANEL_PASSWORD": password})
        self.assertFalse(self.config.secure_cookie)
        self.assertTrue(panel.PanelConfig({**self.env, "PANEL_COOKIE_SECURE": "true"}).secure_cookie)
        with self.assertRaises(BackupError):
            panel.PanelConfig({**self.env, "PANEL_COOKIE_SECURE": "invalid"})

    def test_failed_logins_are_rate_limited_and_sessions_expire(self):
        for _ in range(10):
            token, status = self.app.login("operator", "wrong", "client")
            self.assertIsNone(token)
            self.assertEqual(status, 401)
        self.assertEqual(self.app.login("operator", self.config.password, "client")[1], 429)
        token, status = self.app.login("operator", self.config.password, "another-client")
        self.assertEqual(status, 200)
        self.assertTrue(self.app.authenticated(token))
        with mock.patch("panel.time.monotonic", return_value=time.monotonic() + panel.SESSION_SECONDS + 1):
            self.assertFalse(self.app.authenticated(token))


class HTTPTests(PanelFixture):
    def setUp(self):
        super().setUp()
        self.seed([snapshot(1), snapshot(2, "logs")])
        def query_command(arguments):
            if arguments[0] == "find-snapshots":
                return catalog.query(self.config.backup, json.loads(arguments[2]))
            return catalog.detail(self.config.backup, arguments[1])
        command_patch = mock.patch.object(self.catalog, "command", side_effect=query_command)
        command_patch.start()
        self.addCleanup(command_patch.stop)
        self.server = panel.Server(("127.0.0.1", 0), self.app)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def request(self, method, path, body=None, headers=None):
        client = http.client.HTTPConnection(*self.server.server_address, timeout=5)
        try:
            client.request(method, path, body=body, headers=headers or {})
            response = client.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            client.close()

    def authenticate(self):
        status, headers, body = self.request("POST", "/backup/api/login", json.dumps({"username": "operator", "password": self.config.password}),
                                              {"Content-Type": "application/json"})
        self.assertEqual(status, 200, body)
        self.assertIn("HttpOnly", headers["Set-Cookie"])
        self.assertIn("SameSite=Strict", headers["Set-Cookie"])
        self.assertIn("Path=/backup/;", headers["Set-Cookie"])
        return {"Cookie": headers["Set-Cookie"].split(";", 1)[0]}

    def test_root_and_prefix_entry_redirect_to_the_fixed_panel_directory(self):
        for path, location in (("/", "/backup/"), ("/backup", "/backup/"),
                               ("/backup?view=logs", "/backup/?view=logs"),
                               ("/?next=https://unrelated.invalid/", "/backup/?next=https://unrelated.invalid/")):
            with self.subTest(path=path):
                status, headers, body = self.request("GET", path, headers={"Host": "unrelated.invalid"})
                self.assertEqual(status, 308)
                self.assertEqual(headers["Location"], location)
                self.assertEqual(body, b"")

    def test_prefixed_static_files_and_health_support_queries_without_root_aliases(self):
        asset = self.root / "static" / "static" / "js" / "app.js"
        asset.parent.mkdir(parents=True)
        asset.write_text("console.log('panel')")
        for path in ("/backup/", "/backup/index.html?build=1"):
            self.assertEqual(self.request("GET", path)[2], (self.root / "static" / "index.html").read_bytes())
        status, headers, body = self.request("GET", "/backup/static/js/app.js?build=1")
        self.assertEqual(status, 200)
        self.assertIn("javascript", headers["Content-Type"])
        self.assertEqual(body, asset.read_bytes())
        self.assertEqual(self.request("GET", "/backup/healthz?probe=1")[0], 200)
        for path in ("/healthz", "/static/js/app.js", "/index.html", "/backup-other/", "/api/session"):
            with self.subTest(path=path):
                self.assertEqual(self.request("GET", path)[0], 404)
        payload = json.dumps({"username": "operator", "password": self.config.password})
        self.assertEqual(self.request("POST", "/api/login", payload, {"Content-Type": "application/json"})[0], 405)
        self.assertEqual(self.app.sessions, {})

    def test_login_replaces_old_root_cookie_and_limits_new_session_to_backup(self):
        origin = "http://%s:%d" % self.server.server_address
        jar = http.cookiejar.CookieJar()
        jar.set_cookie(http.cookiejar.Cookie(
            version=0, name=panel.COOKIE_NAME, value="stale-root-session", port=None, port_specified=False,
            domain=self.server.server_address[0], domain_specified=False, domain_initial_dot=False,
            path="/", path_specified=True, secure=False, expires=None, discard=True,
            comment=None, comment_url=None, rest={"HttpOnly": None},
        ))
        opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
        payload = json.dumps({"username": "operator", "password": self.config.password}).encode()
        request = urllib.request.Request(origin + "/backup/api/login?next=ignored", payload,
                                         {"Content-Type": "application/json"})
        with opener.open(request) as response:
            self.assertEqual(response.status, 200)
        self.assertEqual(len(list(jar)), 1)
        self.assertEqual(next(iter(jar)).path, "/backup/")
        for path, expected in (("/backup/api/session", True), ("/api/session", False),
                               ("/backup-other/api/session", False)):
            request = urllib.request.Request(origin + path)
            jar.add_cookie_header(request)
            self.assertEqual(request.has_header("Cookie"), expected)
        with opener.open(origin + "/backup/api/session") as response:
            self.assertTrue(json.load(response)["authenticated"])
        request = urllib.request.Request(origin + "/backup/api/logout?next=ignored", b"{}",
                                         {"Content-Type": "application/json"})
        with opener.open(request) as response:
            self.assertIn("Path=/backup/;", response.headers["Set-Cookie"])
            self.assertIn("Max-Age=0;", response.headers["Set-Cookie"])
        self.assertEqual(list(jar), [])

    def test_private_endpoints_require_session_and_logout_revokes_it(self):
        for path in ("/backup/api/session", "/backup/api/status", "/backup/api/snapshots", "/backup/api/snapshots/" + "a" * 64):
            self.assertEqual(self.request("GET", path)[0], 401)
        headers = self.authenticate()
        self.assertEqual(self.request("GET", "/backup/api/session", headers=headers)[0], 200)
        status, response_headers, body = self.request("GET", "/backup/api/snapshots?page_size=1&from=2026-11-17T00:00:00Z&to=2026-11-18T00:00:00Z", headers=headers)
        self.assertEqual(status, 200)
        self.assertEqual(len(json.loads(body)["items"]), 1)
        self.assertEqual(response_headers["Cache-Control"], "no-store")
        self.assertEqual(response_headers["X-Frame-Options"], "DENY")
        logout_headers = {**headers, "Content-Type": "application/json"}
        self.assertEqual(self.request("POST", "/backup/api/logout", "{}", logout_headers)[0], 200)
        self.assertEqual(self.request("GET", "/backup/api/status", headers=headers)[0], 401)

    def test_login_accepts_any_or_missing_origin_but_requires_valid_credentials(self):
        payload = json.dumps({"username": "operator", "password": self.config.password})
        for origin in (None, "https://backup.example.com", "http://127.0.0.1:8088"):
            headers = {"Content-Type": "application/json"}
            if origin:
                headers["Origin"] = origin
            status, response_headers, _ = self.request("POST", "/backup/api/login", payload, headers)
            self.assertEqual(status, 200)
            self.assertNotIn("Access-Control-Allow-Origin", response_headers)
            invalid = json.dumps({"username": "operator", "password": "incorrect"})
            self.assertEqual(self.request("POST", "/backup/api/login", invalid, headers)[0], 401)

    def test_login_still_rejects_non_json_oversized_and_invalid_unicode_bodies(self):
        payload = json.dumps({"username": "operator", "password": self.config.password})
        self.assertEqual(self.request("POST", "/backup/api/login", payload, {"Content-Type": "text/plain"})[0], 415)
        self.assertEqual(self.request("POST", "/backup/api/login", "x" * 4097, {"Content-Type": "application/json"})[0], 400)
        self.assertEqual(self.request("POST", "/backup/api/login", '{"username":"\\ud800","password":"test"}',
                                      {"Content-Type": "application/json"})[0], 400)

    def test_no_backup_restore_delete_or_arbitrary_command_endpoint_exists(self):
        headers = self.authenticate()
        for method, path in (("POST", "/backup/api/backup"), ("POST", "/backup/api/restore"), ("DELETE", "/backup/api/snapshots/" + "a" * 64),
                             ("PUT", "/backup/api/status"), ("PATCH", "/backup/api/config")):
            with self.subTest(method=method, path=path):
                self.assertEqual(self.request(method, path, "{}", headers)[0], 405)
        self.assertEqual(self.request("GET", "/backup/api/command?cmd=forget", headers=headers)[0], 404)

    def test_path_traversal_and_duplicate_filters_are_rejected(self):
        (self.root / "secret.txt").write_text("must-not-expose")
        (self.root / "static" / "outside").symlink_to(self.root)
        for path in ("/backup/../secret.txt", "/backup/%2e%2e/secret.txt", "/backup/outside/secret.txt",
                     "/backup/%00", "/backup/api/snapshots/$(id)"):
            with self.subTest(path=path):
                self.assertNotIn(b"must-not-expose", self.request("GET", path)[2])
        headers = self.authenticate()
        self.assertEqual(self.request("GET", "/backup/api/snapshots?page=1&page=2", headers=headers)[0], 400)
        status, _, body = self.request("GET", "/backup/healthz")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), {"ok": True})


if __name__ == "__main__":
    unittest.main()

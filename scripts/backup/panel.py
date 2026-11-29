#!/usr/bin/env python3
"""Authenticated, read-only backup catalog and service connectivity dashboard."""

import concurrent.futures
import datetime as dt
import hashlib
import hmac
from http import HTTPStatus
from http.cookies import SimpleCookie, CookieError
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
from pathlib import Path
import secrets
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import catalog as snapshot_index
from runner import BackupError, Config, integer, utcnow


SNAPSHOT_ID = snapshot_index.SNAPSHOT_ID
PANEL_PATH = "/backup"
COOKIE_NAME = "backup_panel_session"
SESSION_SECONDS = 8 * 3600


def timestamp(value):
    if not isinstance(value, str):
        return None
    try:
        parsed = dt.datetime.fromisoformat(value.replace("Z", "+00:00"))
        return parsed.timestamp() if parsed.tzinfo else None
    except (ValueError, OverflowError):
        return None


class PanelConfig:
    def __init__(self, env=None):
        self.backup = Config(env)
        env = self.backup.env
        self.username = env.get("PANEL_USERNAME", "")
        self.password = env.get("PANEL_PASSWORD", "")
        if (not self.username or len(self.username) > 128 or len(self.password) < 16
                or len(self.password) > 1024 or "REPLACE_WITH" in self.password
                or "REPLACE_WITH" in self.username):
            raise BackupError("Set PANEL_USERNAME and a non-placeholder PANEL_PASSWORD of at least 16 characters")
        secure = env.get("PANEL_COOKIE_SECURE", "false")
        if secure not in ("true", "false"):
            raise BackupError("PANEL_COOKIE_SECURE must be true or false")
        self.secure_cookie = secure == "true"
        self.bind = env.get("PANEL_BIND", "0.0.0.0")
        self.port = integer(env, "PANEL_PORT", 8088, maximum=65535)
        self.static = Path(env.get("PANEL_STATIC_DIR", "/opt/backup/panel")).resolve()
        self.scan_timeout = integer(env, "PANEL_QUERY_TIMEOUT_SECONDS", 30, minimum=5, maximum=120)
        self.app_url = env.get("PANEL_APP_URL", "http://new-api:3000/api/status")
        app_url = urllib.parse.urlsplit(self.app_url)
        if app_url.scheme not in ("http", "https") or not app_url.hostname or app_url.username or app_url.password:
            raise BackupError("Invalid PANEL_APP_URL")
        self.db_host = env.get("BACKUP_DB_HOST", "postgres")
        self.db_port = integer(env, "BACKUP_DB_PORT", 5432, maximum=65535)
        self.redis_host = env.get("PANEL_REDIS_HOST", "redis")
        self.redis_port = integer(env, "PANEL_REDIS_PORT", 6379, maximum=65535)


class Catalog:
    """Invoke the backup service's bounded lookup command; never enumerate Restic."""

    def __init__(self, config, stopping):
        self.config, self.stopping = config, stopping
        self.slots = threading.BoundedSemaphore(2)

    def metadata(self):
        return snapshot_index.metadata(self.config.backup)

    def command(self, arguments):
        if not self.slots.acquire(blocking=False):
            raise BackupError("Snapshot lookup is busy; try again shortly")
        backup = self.config.backup
        env = {key: value for key, value in backup.env.items() if not key.startswith("PANEL_")}
        # The CLI's Restic job owns another process group. Let it time out and
        # clean its own descendants before this HTTP request's outer deadline.
        env["BACKUP_TIMEOUT_SECONDS"] = str(max(1, self.config.scan_timeout - 7))
        command = [sys.executable, str(Path(__file__).with_name("runner.py")), *arguments]
        try:
            backup.cache.mkdir(parents=True, exist_ok=True, mode=0o700)
            with tempfile.TemporaryFile(dir=backup.cache) as output, tempfile.TemporaryFile(dir=backup.cache) as errors:
                try:
                    process = subprocess.Popen(command, env=env, stdout=output, stderr=errors, start_new_session=True)
                except OSError:
                    raise BackupError("Snapshot lookup command is unavailable") from None
                deadline = time.monotonic() + self.config.scan_timeout
                try:
                    while True:
                        if os.fstat(output.fileno()).st_size > 8 * 1024 * 1024 or os.fstat(errors.fileno()).st_size > 16384:
                            raise BackupError("Snapshot lookup exceeded its response limit")
                        if process.poll() is not None:
                            break
                        if self.stopping.wait(0.1):
                            raise BackupError("Snapshot lookup interrupted")
                        if time.monotonic() >= deadline:
                            raise BackupError("Snapshot lookup timed out")
                    if process.returncode:
                        errors.seek(0)
                        message = errors.read(16384).decode("utf-8", errors="replace").strip()
                        if message in snapshot_index.QUERY_ERRORS:
                            raise ValueError(message)
                        raise BackupError("Snapshot lookup failed; inspect backup service logs and repository access")
                    output.seek(0)
                    try:
                        return json.load(output)
                    except (ValueError, UnicodeError):
                        raise BackupError("Snapshot lookup returned invalid data") from None
                finally:
                    try:
                        os.killpg(process.pid, signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                    try:
                        # Job.command allows five seconds for Restic shutdown.
                        # Keep its CLI alive through that cleanup, even when an
                        # output limit cancels this request before its deadline.
                        process.wait(timeout=6)
                    except subprocess.TimeoutExpired:
                        pass
                    try:
                        os.killpg(process.pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
                    process.wait()
        finally:
            self.slots.release()

    def query(self, params):
        snapshot_index.validate_query(params)
        query = json.dumps(params, sort_keys=True, separators=(",", ":"))
        result = self.command(["find-snapshots", "--query-json", query])
        if not isinstance(result, dict) or not isinstance(result.get("items"), list):
            raise BackupError("Snapshot lookup returned invalid data")
        return result

    def detail(self, snapshot_id):
        if not SNAPSHOT_ID.fullmatch(snapshot_id):
            return None
        result = self.command(["snapshot-detail", snapshot_id])
        if result is not None and (not isinstance(result, dict) or result.get("id") != snapshot_id):
            raise BackupError("Snapshot lookup returned invalid data")
        return result


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Panel:
    def __init__(self, config):
        self.config = config
        self.stopping = threading.Event()
        self.catalog = Catalog(config, self.stopping)
        self.lock = threading.Lock()
        self.sessions = {}
        self.attempts = {}
        self.username_hash = hashlib.sha256(config.username.encode()).digest()
        self.password_hash = hashlib.sha256(config.password.encode()).digest()
        self.probe_result = {"checked_at": None, "services": []}

    def login(self, username, password, address):
        now = time.monotonic()
        with self.lock:
            self.attempts = {key: value for key, value in self.attempts.items() if value[1] > now}
            count, expiry = self.attempts.get(address, (0, now + 300))
            if count >= 10 or (address not in self.attempts and len(self.attempts) >= 1024):
                return None, HTTPStatus.TOO_MANY_REQUESTS
            self.attempts[address] = (count + 1, expiry)
            user_ok = hmac.compare_digest(hashlib.sha256(username.encode()).digest(), self.username_hash)
            password_ok = hmac.compare_digest(hashlib.sha256(password.encode()).digest(), self.password_hash)
            if not (user_ok and password_ok):
                return None, HTTPStatus.UNAUTHORIZED
            self.attempts.pop(address, None)
            self.sessions = {key: expiry for key, expiry in self.sessions.items() if expiry > now}
            if len(self.sessions) >= 128:
                self.sessions.pop(min(self.sessions, key=self.sessions.get))
            token = secrets.token_urlsafe(32)
            self.sessions[token] = now + SESSION_SECONDS
            return token, HTTPStatus.OK

    def authenticated(self, token):
        with self.lock:
            expiry = self.sessions.get(token)
            if expiry is not None and expiry > time.monotonic():
                return True
            self.sessions.pop(token, None)
            return False

    def probe(self, name, host=None, port=None):
        started = time.monotonic()
        healthy = False
        try:
            if host is not None:
                with socket.create_connection((host, port), timeout=3):
                    healthy = True
            else:
                # Avoid environment proxy credentials and redirects to unrelated services.
                opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
                with opener.open(self.config.app_url, timeout=3) as response:
                    body = response.read(65537)
                    healthy = response.status == 200 and len(body) <= 65536 and json.loads(body).get("success") is True
        except (OSError, ValueError, AttributeError, urllib.error.URLError):
            pass
        return {"name": name, "status": "up" if healthy else "down", "check": "tcp" if host else "http",
                "latency_ms": round((time.monotonic() - started) * 1000) if healthy else None}

    def probe_loop(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
            while not self.stopping.is_set():
                futures = [executor.submit(self.probe, "new-api"),
                           executor.submit(self.probe, "postgres", self.config.db_host, self.config.db_port),
                           executor.submit(self.probe, "redis", self.config.redis_host, self.config.redis_port)]
                result = {"checked_at": utcnow(), "services": [future.result() for future in futures]}
                with self.lock:
                    self.probe_result = result
                self.stopping.wait(10)

    def status(self):
        backup = self.config.backup
        values = {}
        for name in ("status", "runtime"):
            try:
                with (backup.state / (name + ".json")).open("rb") as source:
                    raw = source.read(65537)
                value = json.loads(raw) if len(raw) <= 65536 else {}
                values[name] = value if isinstance(value, dict) else {}
            except (OSError, ValueError):
                values[name] = {}
        status, runtime = values["status"], values["runtime"]
        identity_matches = status.get("identity") == backup.identity()
        if not identity_matches:
            status = {}
        if runtime.get("identity") != backup.identity():
            runtime = {}
        heartbeat = timestamp(runtime.get("updated_at"))
        fresh = heartbeat is not None and 0 <= time.time() - heartbeat <= 45
        last_success = timestamp(status.get("success_at"))
        healthy = (fresh and identity_matches and status.get("state") != "failed" and runtime.get("state") != "failed" and last_success is not None
                   and 0 <= time.time() - last_success <= backup.health_age)
        with self.lock:
            probes = self.probe_result
        state = "failed" if fresh and runtime.get("state") == "failed" else status.get("state", "unknown")
        if state not in ("unknown", "running", "failed", "success"):
            state = "unknown"
        phase = runtime.get("phase", runtime.get("state", "unknown"))
        if phase not in ("unknown", "starting", "initializing", "repository", "repository_ready", "archiving_logs", "logs_archived",
                          "exporting", "exported", "uploading", "verifying", "success", "failed", "waiting", "stopped",
                          "running", "retrying", "checking", "error"):
            phase = "unknown"
        result = {
            "checked_at": probes["checked_at"], "timezone": str(backup.zone),
            "services": [*probes["services"], {"name": "backup", "status": "up" if fresh else "unknown",
                                              "check": "heartbeat", "latency_ms": None}],
            "backup": {
                "state": state, "phase": phase, "updated_at": runtime.get("updated_at") if heartbeat is not None else None,
                "last_success": status.get("success_at") if last_success is not None else None,
                "healthy": healthy, "heartbeat_fresh": fresh,
                "error": "The latest backup failed; inspect backup container logs" if state == "failed" else None,
            },
            "repository": {"provider": backup.env.get("BACKUP_S3_PROVIDER", "Alibaba")
                           if backup.env.get("BACKUP_REPOSITORY", "").startswith("rclone:") else "Local",
                           "host": backup.host, "tag": backup.tag, "mode": backup.mode,
                           "node_id": backup.node_id},
            "catalog": self.catalog.metadata(),
        }
        for field in ("started_at", "next_run_at"):
            value = runtime.get(field) or status.get(field)
            result["backup"][field] = value if timestamp(value) is not None else None
        for field in ("snapshot_id", "logs_snapshot_id"):
            value = status.get(field)
            result["backup"][field] = value if isinstance(value, str) and SNAPSHOT_ID.fullmatch(value) else None
        return result

    def start(self):
        self.threads = [threading.Thread(target=target, daemon=True) for target in (self.probe_loop,)]
        for thread in self.threads:
            thread.start()


class Handler(BaseHTTPRequestHandler):
    server_version = "BackupPanel"
    sys_version = ""

    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def log_message(self, _format, *_args):
        # URLs, credentials and provider details never enter HTTP access logs.
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
                         "img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; "
                         "base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
        super().end_headers()

    def respond(self, status, value, cookie=None, clear_root_cookie=False):
        data = json.dumps(value, ensure_ascii=False, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        if clear_root_cookie:
            # An older root-scoped cookie would shadow the new scoped session.
            self.send_header("Set-Cookie", f"{COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict")
        if cookie is not None:
            self.send_header("Set-Cookie", cookie)
        if status == HTTPStatus.TOO_MANY_REQUESTS:
            self.send_header("Retry-After", "300")
        self.end_headers()
        self.wfile.write(data)

    def token(self):
        try:
            cookie = SimpleCookie(self.headers.get("Cookie", ""))
            value = cookie.get(COOKIE_NAME)
            return value.value if value else ""
        except CookieError:
            return ""

    def cookie(self, token, max_age):
        secure = "; Secure" if self.server.panel.config.secure_cookie else ""
        return f"{COOKIE_NAME}={token}; Path={PANEL_PATH}/; Max-Age={max_age}; HttpOnly; SameSite=Strict{secure}"

    def do_POST(self):
        panel = self.server.panel
        path = urllib.parse.urlsplit(self.path).path
        if path not in (PANEL_PATH + "/api/login", PANEL_PATH + "/api/logout"):
            self.respond(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "This panel is read-only"})
            return
        if (self.headers.get("Content-Type", "").split(";", 1)[0].lower() != "application/json"
                or self.headers.get("Transfer-Encoding") is not None):
            self.respond(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, {"error": "JSON content required"})
            return
        try:
            size = int(self.headers.get("Content-Length", "-1"))
            if not 0 < size <= 4096:
                raise ValueError()
            data = json.loads(self.rfile.read(size))
            if not isinstance(data, dict):
                raise ValueError()
        except (ValueError, OSError):
            self.respond(HTTPStatus.BAD_REQUEST, {"error": "Invalid request body"})
            return
        if path == PANEL_PATH + "/api/logout":
            with panel.lock:
                panel.sessions.pop(self.token(), None)
            self.respond(HTTPStatus.OK, {"authenticated": False}, self.cookie("", 0))
            return
        username, password = data.get("username"), data.get("password")
        if not isinstance(username, str) or not isinstance(password, str) or len(username) > 128 or len(password) > 1024:
            self.respond(HTTPStatus.BAD_REQUEST, {"error": "Invalid credentials"})
            return
        try:
            username.encode("utf-8")
            password.encode("utf-8")
        except UnicodeEncodeError:
            self.respond(HTTPStatus.BAD_REQUEST, {"error": "Invalid credentials"})
            return
        token, status = panel.login(username, password, self.client_address[0])
        if token:
            self.respond(status, {"authenticated": True, "username": panel.config.username},
                         self.cookie(token, SESSION_SECONDS), clear_root_cookie=True)
        else:
            self.respond(status, {"error": "Too many login attempts; try later" if status == 429 else "Invalid username or password"})

    def do_GET(self):
        panel = self.server.panel
        url = urllib.parse.urlsplit(self.path)
        if url.path in ("/", PANEL_PATH):
            self.send_response(HTTPStatus.PERMANENT_REDIRECT)
            self.send_header("Location", urllib.parse.urlunsplit(("", "", PANEL_PATH + "/", url.query, "")))
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if not url.path.startswith(PANEL_PATH + "/"):
            self.respond(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        route = url.path.removeprefix(PANEL_PATH)
        if route == "/healthz":
            self.respond(HTTPStatus.OK, {"ok": True})
            return
        if route.startswith("/api/"):
            if not panel.authenticated(self.token()):
                self.respond(HTTPStatus.UNAUTHORIZED, {"error": "Authentication required"})
                return
            if route == "/api/session":
                self.respond(HTTPStatus.OK, {"authenticated": True, "username": panel.config.username})
            elif route == "/api/status":
                self.respond(HTTPStatus.OK, panel.status())
            elif route == "/api/snapshots":
                try:
                    pairs = urllib.parse.parse_qs(url.query, keep_blank_values=True, max_num_fields=20)
                    if any(len(values) != 1 for values in pairs.values()):
                        raise ValueError("Duplicate filters are not supported")
                    result = panel.catalog.query({key: values[0] for key, values in pairs.items()})
                    self.respond(HTTPStatus.OK, result)
                except ValueError as error:
                    self.respond(HTTPStatus.BAD_REQUEST, {"error": str(error)})
                except BackupError as error:
                    self.respond(HTTPStatus.SERVICE_UNAVAILABLE, {"error": str(error)})
            elif route.startswith("/api/snapshots/"):
                try:
                    result = panel.catalog.detail(route.removeprefix("/api/snapshots/"))
                    self.respond(HTTPStatus.OK if result else HTTPStatus.NOT_FOUND, result or {"error": "Snapshot not found"})
                except (BackupError, ValueError):
                    self.respond(HTTPStatus.SERVICE_UNAVAILABLE, {"error": "Cannot verify this snapshot; check repository access"})
            else:
                self.respond(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        decoded = urllib.parse.unquote(route)
        relative = "index.html" if decoded == "/" else decoded.lstrip("/")
        try:
            path = (panel.config.static / relative).resolve()
        except (OSError, ValueError):
            self.respond(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        if not path.is_relative_to(panel.config.static) or not path.is_file():
            self.respond(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        try:
            data = path.read_bytes()
        except OSError:
            self.respond(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type + ("; charset=utf-8" if content_type.startswith("text/") else ""))
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def reject_mutation(self):
        self.respond(HTTPStatus.METHOD_NOT_ALLOWED, {"error": "This panel is read-only"})

    do_PUT = do_PATCH = do_DELETE = reject_mutation


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 16

    def __init__(self, address, panel):
        self.panel = panel
        self.slots = threading.BoundedSemaphore(16)
        super().__init__(address, Handler)

    def process_request(self, request, client_address):
        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.slots.release()

    def handle_error(self, _request, _client_address):
        # Standard tracebacks can include request-supplied text. Keep logs generic.
        print("Panel request failed", flush=True)


def main():
    try:
        config = PanelConfig()
        panel = Panel(config)
        server = Server((config.bind, config.port), panel)
    except (BackupError, OSError):
        print("Panel could not start; check credentials, port and local configuration", flush=True)
        return 1
    panel.start()

    def stop(_signum, _frame):
        panel.stopping.set()
        threading.Thread(target=server.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    print("Read-only backup panel started", flush=True)
    try:
        server.serve_forever()
    finally:
        panel.stopping.set()
        server.server_close()
        for thread in panel.threads:
            thread.join(timeout=5)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

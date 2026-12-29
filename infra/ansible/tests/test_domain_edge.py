"""Local configuration tests. No system configuration or public ports are used."""

import http.client
import os
from pathlib import Path
import runpy
import signal
import socket
import ssl
import subprocess
import tempfile
import time
import unittest

from jinja2 import Environment, FileSystemLoader


ANSIBLE = Path(__file__).resolve().parents[1]
ROOT = ANSIBLE.parents[1]
MIGRATION = runpy.run_path(str(ANSIBLE / "files/apply-domain-edge.py"))


class MigrationConfigTest(unittest.TestCase):
    def test_inserts_after_unrelated_http_hosts_and_restores_exact_main(self):
        config = """events { worker_connections 128; }
http {
    log_format custom '${remote_addr}';
    include /etc/nginx/sites-enabled/*;
}
# unrelated top-level configuration
"""
        candidate = MIGRATION["system_main"](config, False, False)
        self.assertIn("sites-enabled/*;\n\n    # BEGIN KROY DOMAIN EDGE", candidate)
        self.assertEqual(MIGRATION["system_main"](candidate, True, False), candidate)
        self.assertEqual(MIGRATION["system_main"](candidate, True, True), config)

    def test_conflicting_unrelated_tls_does_not_pass_preflight(self):
        system = """# configuration file /etc/nginx/sites-enabled/other:
server {
    listen
        [::]:443 ssl;
}
"""
        with self.assertRaisesRegex(RuntimeError, r"Conflicting system Nginx listener.*other"):
            MIGRATION["check_config_listeners"](system, "", False)

    def test_ipv4_and_ipv6_edge_listeners_are_required(self):
        system = """# configuration file /etc/nginx/kroy-domain-edge/stream.conf:
stream { server { listen 443; } }
# configuration file /etc/nginx/conf.d/oysite-kroy.conf:
server { listen 127.0.0.1:8443 ssl proxy_protocol; }
"""
        kroy = """# configuration file /example/kroy/nginx.conf:
http { server { listen 127.0.0.1:8080; } }
"""
        with self.assertRaisesRegex(RuntimeError, r"Missing domain edge listener \[::\]:443"):
            MIGRATION["check_config_listeners"](system, kroy, True)


def reserve_ports(count):
    sockets = [socket.socket() for _ in range(count)]
    try:
        for connection in sockets:
            connection.bind(("127.0.0.1", 0))
        return [connection.getsockname()[1] for connection in sockets]
    finally:
        for connection in sockets:
            connection.close()


class NginxConfigTest(unittest.TestCase):
    def setUp(self):
        self.module = Path(os.environ.get(
            "NGINX_STREAM_MODULE", "/usr/lib/nginx/modules/ngx_stream_module.so"))
        if not self.module.is_file():
            self.skipTest("Install libnginx-mod-stream or set NGINX_STREAM_MODULE")
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.work = Path(temp.name)
        self.http_port, self.https_port, self.platform_port, self.custom_tls_port, self.kroy_port, self.app_port = reserve_ports(6)
        self.certificate("platform", "oysite.ru", "*.oysite.ru")
        self.certificate("custom", "custom.example.test")
        self.context = ssl.create_default_context(cafile=str(self.work / "platform.crt"))
        self.context.load_verify_locations(cafile=str(self.work / "custom.crt"))
        self.environment = Environment(loader=FileSystemLoader(ANSIBLE / "templates"))
        for name in ("stream", "platform", "custom-http", "acme", "proxy", "kroy-tls"):
            (self.work / f"{name}.conf").write_text(self.render(name))
        token = self.work / "acme/.well-known/acme-challenge/token"
        token.parent.mkdir(parents=True)
        token.write_text("test challenge")
        (self.work / "maintenance").mkdir()
        (self.work / "maintenance/_kroy_maintenance.html").write_bytes(
            (ANSIBLE / "files/domain-edge-maintenance.html").read_bytes()
        )

    def certificate(self, name, *domains):
        subprocess.run(
            ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
             "-subj", f"/CN={domains[0]}", "-addext", "subjectAltName=" + ",".join(
                 f"DNS:{domain}" for domain in domains),
             "-keyout", self.work / f"{name}.key", "-out", self.work / f"{name}.crt"],
            check=True, capture_output=True,
        )

    def render(self, name):
        text = self.environment.get_template(f"domain-edge-{name}.conf.j2").render()
        for original, replacement in {
            "/etc/nginx/kroy-domain-edge": str(self.work),
            "/etc/letsencrypt/live/oysite.ru/fullchain.pem": str(self.work / "platform.crt"),
            "/etc/letsencrypt/live/oysite.ru/privkey.pem": str(self.work / "platform.key"),
            "/var/www/kroy-acme": str(self.work / "acme"),
            "/var/www/kroy-maintenance": str(self.work / "maintenance"),
            "127.0.0.1:8080": f"127.0.0.1:{self.kroy_port}",
            ":8443": f":{self.platform_port}", ":8444": f":{self.custom_tls_port}",
            "listen 443;": f"listen {self.https_port};",
            "listen [::]:443;": f"listen [::]:{self.https_port};",
            "listen 80;": f"listen {self.http_port};",
            "listen [::]:80;": f"listen [::]:{self.http_port};",
        }.items():
            text = text.replace(original, replacement)
        return text

    def write_config(self, name, config):
        path = self.work / f"{name}.nginx"
        if "client_body_temp_path" not in config:
            temp_paths = "\n".join(
                f"{kind}_temp_path {self.work / (name + '-' + kind)};"
                for kind in ("client_body", "proxy", "fastcgi", "uwsgi", "scgi")
            )
            config = config.replace("http {", f"http {{\n{temp_paths}", 1)
        user = "user root root;\n" if os.getuid() == 0 else ""
        path.write_text(
            config + user + f"\npid {self.work / (name + '.pid')};\n"
            "error_log stderr;\nevents { worker_connections 64; }\n"
        )
        return path

    def nginx(self, name, config, port):
        path = self.write_config(name, config)
        command = ["nginx", "-p", self.work, "-c", path]
        validation = subprocess.run([*command, "-t"], text=True, capture_output=True)
        self.assertEqual(validation.returncode, 0, validation.stderr)
        self.assertNotIn("[warn]", validation.stderr)
        log = (self.work / f"{name}.log").open("w+")
        self.addCleanup(log.close)
        process = subprocess.Popen([*command, "-g", "daemon off;"], stderr=log)
        self.addCleanup(self.stop, process)
        for _ in range(100):
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.1):
                    return process
            except OSError:
                if process.poll() is not None:
                    break
                time.sleep(0.02)
        log.seek(0)
        self.fail(f"Nginx failed to listen: {log.read()}")

    @staticmethod
    def stop(process):
        if process.poll() is None:
            process.terminate()
        process.wait(timeout=5)

    def request(self, host, path="/", tls=False, **headers):
        port = self.https_port if tls else self.http_port
        with socket.create_connection(("127.0.0.1", port), timeout=3, source_address=("127.0.0.2", 0)) as raw:
            connection = self.context.wrap_socket(raw, server_hostname=host) if tls else raw
            with connection:
                headers = {"Host": host, "Connection": "close", **headers}
                fields = "".join(f"{name}: {value}\r\n" for name, value in headers.items())
                connection.sendall(f"GET {path} HTTP/1.1\r\n{fields}\r\n".encode())
                response = http.client.HTTPResponse(connection)
                response.begin()
                return response.status, dict(response.getheaders()), response.read().decode()

    def wait_for_body(self, host, body):
        for _ in range(50):
            if self.request(host, tls=True)[2] == body:
                return
            time.sleep(0.02)
        self.fail(f"Reload did not start serving {body!r}")

    def test_reload_moves_the_existing_tls_socket_to_stream_and_back(self):
        tls = f"""
            ssl_certificate {self.work}/platform.crt;
            ssl_certificate_key {self.work}/platform.key;
        """
        legacy = f"http {{ server {{ listen {self.https_port} ssl; {tls} return 200 'legacy'; }} }}"
        edge = f"""
            load_module {self.module};
            include {self.work}/stream.conf;
            http {{
                server {{
                    listen 127.0.0.1:{self.platform_port} ssl proxy_protocol;
                    {tls}
                    return 200 'edge';
                }}
            }}
        """
        system = self.nginx("switch", legacy, self.https_port)
        self.assertEqual(self.request("oysite.ru", tls=True)[2], "legacy")
        self.write_config("switch", edge)
        system.send_signal(signal.SIGHUP)
        self.wait_for_body("oysite.ru", "edge")
        self.write_config("switch", legacy)
        system.send_signal(signal.SIGHUP)
        self.wait_for_body("oysite.ru", "legacy")

    def test_routes_tls_and_http_and_serves_outage_page_and_acme(self):
        app = f"""server {{
            listen 127.0.0.1:{self.app_port};
            return 200 "$http_host|$http_x_real_ip|$http_x_forwarded_for|$http_x_forwarded_proto|$http_x_forwarded_host|$http_forwarded";
        }}"""
        self.nginx("app", f"http {{ {app} }}", self.app_port)
        runtime = self.work / "runtime"
        subprocess.run(
            ["bun", "-e", """
                import generate from './build/nginx/generateNginxConfig.mjs';
                await generate('example', ['oysite.ru', 'demo.oysite.ru', 'custom.example.test'], {
                    outputDir: process.env.TEST_RUNTIME, upstream: process.env.TEST_UPSTREAM,
                    listen: process.env.TEST_LISTEN, routing: { redirects: [], gone: [] },
                });
            """],
            cwd=ROOT, check=True, env={
                **os.environ, "NODE_ENV": "production", "TEST_RUNTIME": str(runtime),
                "TEST_UPSTREAM": f"127.0.0.1:{self.app_port}", "TEST_LISTEN": f"127.0.0.1:{self.kroy_port}",
            },
        )
        kroy_config = (runtime / "nginx.conf").read_text()
        self.assertIn("include /etc/nginx/kroy-domain-edge/kroy-tls.d/*.conf;", kroy_config)
        http_config = kroy_config[kroy_config.index("http {"):].replace(
            "/etc/nginx/kroy-domain-edge/kroy-tls.d/*.conf", str(self.work / "kroy-tls.conf"))
        kroy = self.nginx("kroy", http_config, self.kroy_port)

        self.nginx("system", f"""
            load_module {self.module};
            include {self.work}/stream.conf;
            http {{
                access_log off;
                server {{ listen {self.http_port} default_server; return 200 "default"; }}
                server {{ listen {self.http_port}; server_name other.example.test; return 200 "other"; }}
                server {{ listen {self.http_port}; server_name ~^legacy\\.; return 200 "legacy"; }}
                include {self.work}/platform.conf;
                include {self.work}/custom-http.conf;
            }}
        """, self.http_port)

        self.assertEqual(self.request("oysite.ru")[0], 301)
        self.assertEqual(self.request("other.example.test")[2], "other")
        self.assertEqual(self.request("legacy.example.test")[2], "legacy")
        self.assertEqual(self.request("127.0.0.1")[2], "default")
        self.assertEqual(self.request("unknown.example.test")[0], 404)
        spoofed = {"X-Real-IP": "198.51.100.1", "X-Forwarded-For": "198.51.100.2",
                   "X-Forwarded-Proto": "ftp", "X-Forwarded-Host": "spoof.example",
                   "Forwarded": "for=198.51.100.3;proto=ftp"}
        for host, tls in [("oysite.ru", True), ("demo.oysite.ru", True), ("custom.example.test", False)]:
            status, _, body = self.request(host, "/api/test", tls=tls, **spoofed)
            self.assertEqual(status, 200)
            scheme = "https" if tls else "http"
            self.assertEqual(body, f"{host}|127.0.0.2|127.0.0.2|{scheme}||")
        with self.assertRaises(ssl.SSLError):
            self.request("custom.example.test", tls=True)

        # A fixture-only certificate proves that the stream forwards the ClientHello
        # and a usable PROXY preamble to Kroy without a system config change.
        self.stop(kroy)
        custom = f"""server {{
            listen 127.0.0.1:{self.custom_tls_port} ssl proxy_protocol;
            server_name custom.example.test;
            ssl_certificate {self.work}/custom.crt;
            ssl_certificate_key {self.work}/custom.key;
            set_real_ip_from 127.0.0.1;
            real_ip_header proxy_protocol;
            return 200 "custom $remote_addr $proxy_protocol_addr";
        }}"""
        kroy = self.nginx("kroy-with-fixture", http_config.replace("http {", f"http {{ {custom}", 1), self.custom_tls_port)
        self.assertEqual(self.request("custom.example.test", tls=True)[2], "custom 127.0.0.2 127.0.0.2")
        self.stop(kroy)

        for host in ("oysite.ru", "demo.oysite.ru", "custom.example.test"):
            self.assertEqual(self.request(host, "/.well-known/acme-challenge/token")[2], "test challenge")
            self.assertEqual(self.request(host, "/.well-known/acme-challenge/missing")[0], 404)
        status, headers, body = self.request("oysite.ru", tls=True)
        self.assertEqual(status, 503)
        self.assertEqual(headers["Retry-After"], "60")
        self.assertIn("Oysite временно недоступен", body)
        self.assertEqual(self.request("demo.oysite.ru", tls=True)[0], 502)

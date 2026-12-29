"""Switch both Nginx instances together; restore their inputs on failure."""

import fcntl
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
import time


MAIN = Path("/etc/nginx/nginx.conf")
PLATFORM = MAIN.parent / "conf.d/oysite-kroy.conf"
EDGE = MAIN.parent / "kroy-domain-edge"
STREAM = EDGE / "stream.conf"
CUSTOM_HTTP = EDGE / "custom-http.conf"
KROY_TLS = EDGE / "kroy-tls.d/default.conf"
STATE = Path("/var/lib/kroy-domain-edge")
BACKUP = STATE / "oysite-kroy.conf.before-edge"
NGINX = "/usr/sbin/nginx"
TOKEN = re.compile(r"""#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[{};]|(?:\$\{[^}]+\}|\\.|[^\s{};'"#\\$]|\$)+""")


def run(*arguments):
    result = subprocess.run(arguments, text=True, capture_output=True)
    if result.returncode or "conflicting server name" in result.stderr:
        raise RuntimeError(f"{' '.join(arguments)}:\n{result.stderr or result.stdout}")
    return result.stdout.strip("\n")


def tokens(config):
    return [match for match in TOKEN.finditer(config) if not match[0].startswith("#")]


def include_block(path):
    return f"\n    # BEGIN KROY DOMAIN EDGE\n    include {path};\n    # END KROY DOMAIN EDGE\n"


def system_main(config, active, rollback):
    if active:
        for path in (STREAM, CUSTOM_HTTP):
            block = include_block(path)
            if config.count(block) != 1:
                raise RuntimeError(f"Missing or modified domain edge include for {path}")
            if rollback:
                config = config.replace(block, "", 1)
        return config

    depth = 0
    http_depth = None
    config_tokens = tokens(config)
    for previous, current in zip(config_tokens, config_tokens[1:]):
        if current[0] == "{":
            depth += 1
            if depth == 1 and previous[0] == "http":
                http_depth = depth
        elif current[0] == "}":
            if depth == http_depth:
                end = current.start()
                return config[:end] + include_block(CUSTOM_HTTP) + config[end:] + include_block(STREAM)
            depth -= 1
    raise RuntimeError(f"Could not locate the http block in {MAIN}")


def listeners(dump):
    sections = re.split(r"^# configuration file (.+):\n", dump, flags=re.MULTILINE)[1:]
    for filename, config in zip(sections[::2], sections[1::2]):
        directive = []
        for token in tokens(config):
            if token[0] in (";", "{", "}"):
                if token[0] == ";" and len(directive) >= 2 and directive[0] == "listen":
                    address = directive[1].strip("'\"")
                    port = address.rsplit(":", 1)[-1]
                    yield Path(filename), address, str(int(port)) if port.isdecimal() else port
                directive.clear()
            else:
                directive.append(token[0])


def check_config_listeners(system, kroy, active):
    system_listeners = list(listeners(system))
    kroy_listeners = list(listeners(kroy))
    for path, address, port in system_listeners:
        if port == "443" and path == (STREAM if active else PLATFORM):
            continue
        if port == "8443" and path == PLATFORM and active:
            continue
        if port in ("443", "https", "8443", "8444"):
            raise RuntimeError(f"Conflicting system Nginx listener {address} in {path}")
    for path, address, port in kroy_listeners:
        if port == "8444" and path == KROY_TLS and active:
            continue
        if port in ("443", "https", "8443", "8444") or port == "8080" and address != "127.0.0.1:8080":
            raise RuntimeError(f"Conflicting Kroy Nginx listener {address} in {path}")
    if not any(address == "127.0.0.1:8080" for _, address, _ in kroy_listeners):
        raise RuntimeError("The Kroy configuration must listen on 127.0.0.1:8080")
    if active:
        for expected in [(STREAM, "443", "443"), (STREAM, "[::]:443", "443"),
                         (PLATFORM, "127.0.0.1:8443", "8443")]:
            if expected not in system_listeners:
                raise RuntimeError(f"Missing domain edge listener {expected[1]} in {expected[0]}")
        if (KROY_TLS, "127.0.0.1:8444", "8444") not in kroy_listeners:
            raise RuntimeError("Missing Kroy TLS include; deploy the current Kroy configuration first")


def master_pid(service, required=True):
    pid = run("systemctl", "show", "--property=MainPID", "--value", service)
    if not pid.isdecimal() or required and pid == "0":
        raise RuntimeError(f"{service} must be running")
    return pid


def sockets_on_edge(system_pid, kroy_pid, active):
    addresses = set()
    sockets = run("ss", "-H", "-ltnp",
                  "( sport = :80 or sport = :443 or sport = :8080 or sport = :8443 or sport = :8444 )")
    for line in sockets.splitlines():
        _, _, _, local, _, *processes = line.split(maxsplit=5)
        owners = processes[0] if processes else ""
        port = local.rsplit(":", 1)[-1]
        pid = kroy_pid if port in ("8080", "8444") else system_pid
        if (not re.search(rf"\bpid={pid},", owners)
                or port not in ("80", "443") and local != f"127.0.0.1:{port}"
                or not active and port in ("8443", "8444")):
            raise RuntimeError(f"Conflicting listener: {line}")
        addresses.add(local)
    if "127.0.0.1:8080" not in addresses and kroy_pid != "0":
        raise RuntimeError("Kroy Nginx is not listening on 127.0.0.1:8080")
    return addresses


def edge_listeners_ready(addresses, rollback):
    internal = {"127.0.0.1:8443", "127.0.0.1:8444"}
    if rollback:
        public_ports = {address.rsplit(":", 1)[-1] for address in addresses}
        return not addresses & internal and {"80", "443"} <= public_ports
    public = {"0.0.0.0:80", "[::]:80", "0.0.0.0:443", "[::]:443"}
    return (internal | public) <= addresses


def snapshot(path):
    if path.is_symlink() or path.exists() and not path.is_file():
        raise RuntimeError(f"Expected a regular file or absent path: {path}")
    if path.exists():
        info = path.stat()
        return path.read_bytes(), stat.S_IMODE(info.st_mode), info.st_uid, info.st_gid
    return None


def write(path, entry):
    if entry is None:
        path.unlink(missing_ok=True)
        return
    content, mode, owner, group = entry
    fd, temp = tempfile.mkstemp(prefix=".kroy-edge-", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as file:
            file.write(content)
            os.fchown(file.fileno(), owner, group)
            os.fchmod(file.fileno(), mode)
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def activate(stage, kroy_config, user, rollback):
    active = STREAM.is_file()
    if rollback and not active:
        return False
    if (PLATFORM.parent / "oysite-placeholder.conf").exists():
        raise RuntimeError("Switch the legacy Oysite placeholder to the Kroy proxy first")
    if not rollback:
        certificate = run("openssl", "x509", "-in", "/etc/letsencrypt/live/oysite.ru/fullchain.pem",
                          "-noout", "-checkend", "0", "-ext", "subjectAltName")
        names = set(re.findall(r"DNS:([^,\s]+)", certificate))
        if not {"oysite.ru", "*.oysite.ru"} <= names:
            raise RuntimeError("The existing TLS certificate must cover oysite.ru and *.oysite.ru")

    system_pid = master_pid("nginx")
    kroy_pid = master_pid("kroy-nginx", required=not rollback)
    system_test = (NGINX,)
    kroy_test = ("runuser", "-u", user, "--", NGINX, "-c", kroy_config)
    check_config_listeners(run(*system_test, "-T"), run(*kroy_test, "-T"), active)
    current_addresses = sockets_on_edge(system_pid, kroy_pid, active)
    public_ports = {address.rsplit(":", 1)[-1] for address in current_addresses}
    if not {"80", "443"} <= public_ports:
        raise RuntimeError("System Nginx must already serve platform HTTP and HTTPS on ports 80 and 443")

    templates = {
        PLATFORM: "platform", STREAM: "stream", CUSTOM_HTTP: "custom-http",
        EDGE / "acme.conf": "acme", EDGE / "proxy.conf": "proxy", KROY_TLS: "kroy-tls",
    }
    before = {path: snapshot(path) for path in (MAIN, BACKUP, *templates)}
    if before[PLATFORM] is None or (active and before[BACKUP] is None):
        raise RuntimeError("Missing Oysite proxy configuration or pre-migration backup")
    if not active and any(before[path] is not None for path in (BACKUP, STREAM, CUSTOM_HTTP, KROY_TLS)):
        raise RuntimeError("Found files from an incomplete domain edge migration; inspect them before retrying")

    main_content, *main_metadata = before[MAIN]
    proposed = {BACKUP: before[BACKUP] if active else before[PLATFORM]}
    for path, template in templates.items():
        proposed[path] = ((stage / f"{template}.conf").read_bytes(), 0o644, 0, 0) if not rollback else None
    proposed[MAIN] = (system_main(main_content.decode(), active, rollback).encode(), *main_metadata)
    if rollback:
        proposed[PLATFORM] = before[BACKUP]

    changes = {path: entry for path, entry in proposed.items() if entry != before[path]}
    if not changes and edge_listeners_ready(current_addresses, rollback):
        return False

    reloaded = []
    try:
        for path, entry in changes.items():
            write(path, entry)
        check_config_listeners(run(*system_test, "-T"), run(*kroy_test, "-T"), not rollback)
        services = ("nginx", "kroy-nginx") if rollback else ("kroy-nginx", "nginx")
        for service in services:
            if service == "kroy-nginx" and kroy_pid == "0":
                continue
            reloaded.append(service)
            run("systemctl", "reload", service)

        for _ in range(50):
            # Old listeners may still be closing during rollback.
            addresses = sockets_on_edge(system_pid, kroy_pid, True)
            if edge_listeners_ready(addresses, rollback):
                if rollback:
                    BACKUP.unlink()
                return True
            time.sleep(0.1)
        raise RuntimeError(f"Reload left unexpected listeners: {sorted(addresses)}")
    except Exception as error:
        for path in changes:
            write(path, before[path])
        restore_errors = []
        for service in reversed(reloaded):
            try:
                run("systemctl", "reload", service)
            except RuntimeError as restore_error:
                restore_errors.append(str(restore_error))
        if restore_errors:
            raise RuntimeError(f"{error}\nReload after restoring prior files failed:\n" + "\n".join(restore_errors)) from error
        raise


if __name__ == "__main__":
    stage, kroy_config, user, action = sys.argv[1:]
    try:
        STATE.mkdir(mode=0o700, exist_ok=True)
        with (STATE / "lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if activate(Path(stage), kroy_config, user, action == "rollback"):
                print("Domain edge configuration changed")
    except (OSError, RuntimeError) as error:
        sys.exit(str(error))

#!/usr/bin/env python3
"""Provision trusted HTTPS certificates for AJ AlgoHomes.

Public DNS names use Let's Encrypt through win-acme (HTTP-01, inbound TCP/80).
Local/private names use a per-installation local CA and trust it in the current
Windows Local Computer Trusted Root store after explicit consent and UAC. A local CA is not publicly trusted on other devices.
"""
from __future__ import annotations
import argparse, base64, ipaddress, json, os, pathlib, shutil, socket, subprocess, sys, tempfile, urllib.request, zipfile


def run(cmd, **kwargs):
    print("[TLS] " + subprocess.list2cmdline([str(x) for x in cmd]), flush=True)
    subprocess.run([str(x) for x in cmd], check=True, **kwargs)


def find_openssl():
    found = os.environ.get("AJ_OPENSSL_PATH") or shutil.which("openssl.exe") or shutil.which("openssl")
    if found:
        return found
    for candidate in (r"C:\Program Files\Git\usr\bin\openssl.exe", r"C:\Program Files\OpenSSL-Win64\bin\openssl.exe", r"C:\Program Files\OpenSSL\bin\openssl.exe"):
        if pathlib.Path(candidate).is_file():
            return candidate
    raise SystemExit("OpenSSL was not found. Install Git for Windows or OpenSSL, then retry.")


def is_local_host(host: str) -> bool:
    h = host.strip().lower().rstrip(".")
    if h == "localhost" or h.endswith(".localhost") or h.endswith(".local"):
        return True
    try:
        ip = ipaddress.ip_address(h)
        return ip.is_private or ip.is_loopback or ip.is_link_local
    except ValueError:
        return False



def install_windows_machine_ca(ca_cert: pathlib.Path) -> None:
    """Ask before trusting the AJ local CA machine-wide; UAC is mandatory."""
    if not ca_cert.is_file() or ca_cert.stat().st_size < 100:
        raise SystemExit(f"Local CA certificate is missing or invalid: {ca_cert}")
    print("\n[TLS] A local CA certificate must be installed into Windows Local Computer > Trusted Root Certification Authorities.", flush=True)
    print("[TLS] This enables browser trust for all Windows users on this computer and requires Administrator approval.", flush=True)
    answer = input("[TLS] Install this SSL root certificate now? [Y/n]: ").strip().lower()
    if answer not in ("", "y", "yes"):
        raise SystemExit("SSL certificate installation was declined. Deployment stopped; HTTPS trust is not configured.")
    ps = shutil.which("powershell.exe") or shutil.which("powershell")
    if not ps:
        raise SystemExit("PowerShell is required to request Administrator approval for machine-wide SSL certificate installation.")
    cert_b64 = base64.b64encode(str(ca_cert.resolve()).encode("utf-8")).decode("ascii")
    script = r'''
$ErrorActionPreference = 'Stop'
$cert = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('__CERT__'))
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  & certutil.exe -addstore -f Root $cert
  exit $LASTEXITCODE
}
$argLine = '-addstore -f Root "' + $cert + '"'
try {
  $p = Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\certutil.exe') -Verb RunAs -Wait -PassThru -ArgumentList $argLine
  if ($null -eq $p) { exit 1223 }
  exit $p.ExitCode
} catch { exit 1223 }
'''.replace("__CERT__", cert_b64)
    encoded = base64.b64encode(script.encode("utf-16le")).decode("ascii")
    result = subprocess.run([ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
                            capture_output=True, text=True)
    if result.returncode:
        detail = (result.stderr or result.stdout or "UAC was declined or certutil failed").strip()
        raise SystemExit("Machine-wide SSL certificate installation failed: " + detail[-1200:])
    print("[TLS] SSL root certificate installed in Local Computer Trusted Root store.", flush=True)

def openssl_local_ca(openssl: str, host: str, root: pathlib.Path):
    certdir = root / "server" / ".runtime-cert" / "tls"
    certdir.mkdir(parents=True, exist_ok=True)
    slug = __import__("re").sub(r"[^a-z0-9.-]", "-", host.lower()).strip(".") or "aj-host"
    ca_key, ca_cert = certdir / "aj-local-root-ca-key.pem", certdir / "aj-local-root-ca.pem"
    key, cert = certdir / f"{slug}-tls-key.pem", certdir / f"{slug}-tls-cert.pem"
    if not (ca_key.exists() and ca_cert.exists()):
        run([openssl, "req", "-x509", "-new", "-nodes", "-newkey", "rsa:3072", "-sha256", "-days", "3650",
             "-keyout", str(ca_key), "-out", str(ca_cert), "-subj", "/CN=AJ AlgoHomes Local Root CA",
             "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign",
             "-addext", "subjectKeyIdentifier=hash"])
    san = ("IP:" + host) if _is_ip(host) else ("DNS:" + host)
    ext = certdir / f"{slug}-cert-ext.cnf"
    ext.write_text("basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=" + san + "\nauthorityKeyIdentifier=keyid,issuer\n", encoding="ascii")
    csr = certdir / f"{slug}.csr"
    run([openssl, "req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", str(key), "-out", str(csr), "-subj", "/CN=" + host])
    run([openssl, "x509", "-req", "-in", str(csr), "-CA", str(ca_cert), "-CAkey", str(ca_key),
         "-CAcreateserial", "-out", str(cert), "-days", "397", "-sha256", "-extfile", str(ext)])
    try:
        ca_key.chmod(0o600); key.chmod(0o600)
    except OSError:
        pass
    if os.name == "nt":
        install_windows_machine_ca(ca_cert)
        print("[TLS] Other LAN devices must separately trust server/.runtime-cert/tls/aj-local-root-ca.pem.", flush=True)
    elif sys.platform.startswith("linux"):
        # One sudo authorization is requested earlier by the deployment orchestrator.
        trust_dir = pathlib.Path("/usr/local/share/ca-certificates")
        installed_ca = trust_dir / "aj-algohomes-local-root-ca.crt"
        subprocess.run(["sudo", "install", "-m", "0644", str(ca_cert), str(installed_ca)], check=True)
        subprocess.run(["sudo", "update-ca-certificates"], check=True)
        print("[TLS] Local AJ CA added to the Linux system trust store.", flush=True)
        print("[TLS] Other LAN devices must separately trust server/.runtime-cert/tls/aj-local-root-ca.pem.", flush=True)
    print("[TLS] Local HTTPS certificate generated with SAN " + san, flush=True)


def _is_ip(host):
    try:
        ipaddress.ip_address(host); return True
    except ValueError:
        return False


def public_dns_check(host: str):
    try:
        answers = socket.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except OSError as exc:
        raise SystemExit(f"Public certificate cannot be issued: {host} does not resolve in DNS ({exc}).")
    ips = {x[4][0] for x in answers}
    if not ips:
        raise SystemExit(f"Public certificate cannot be issued: no DNS A/AAAA record found for {host}.")
    if any(ipaddress.ip_address(x).is_private or ipaddress.ip_address(x).is_loopback or ipaddress.ip_address(x).is_link_local for x in ips):
        raise SystemExit(f"Public certificate cannot be issued: {host} resolves to a private/local address ({', '.join(sorted(ips))}). Use a public DNS name pointing to this server.")
    print("[TLS] Public DNS resolves: " + ", ".join(sorted(ips)), flush=True)


def obtain_public_certificate(host: str, email: str, root: pathlib.Path):
    public_dns_check(host)
    certdir = root / "server" / ".runtime-cert" / "tls"
    certdir.mkdir(parents=True, exist_ok=True)
    slug = __import__("re").sub(r"[^a-z0-9.-]", "-", host.lower()).strip(".") or "aj-host"

    if sys.platform.startswith("linux"):
        # Linux public deployments use Certbot HTTP-01. Never stop an existing
        # port-80 listener: fail with an actionable message if it is occupied.
        probe = socket.socket()
        try:
            probe.bind(("0.0.0.0", 80))
        except OSError as exc:
            raise SystemExit("TCP port 80 is occupied. Existing listener preserved; configure an ACME webroot challenge or free port 80 before certificate issuance.") from exc
        finally:
            probe.close()
        sudo = shutil.which("sudo")
        certbot = shutil.which("certbot")
        if not sudo:
            raise SystemExit("sudo is required for Linux Certbot certificate provisioning.")
        if not certbot:
            apt = shutil.which("apt-get")
            if not apt:
                raise SystemExit("Certbot is not installed and this Linux distribution has no apt-get installer. Install Certbot, then rerun deployment.")
            subprocess.run([sudo, apt, "update"], check=True)
            subprocess.run([sudo, apt, "install", "-y", "certbot"], check=True)
            certbot = shutil.which("certbot")
            if not certbot:
                raise SystemExit("Certbot installation completed but certbot executable was not found.")
        subprocess.run([sudo, certbot, "certonly", "--standalone", "--preferred-challenges", "http",
                        "--non-interactive", "--agree-tos", "--email", email, "-d", host], check=True)
        live = pathlib.Path("/etc/letsencrypt/live") / host
        chain, key = live / "fullchain.pem", live / "privkey.pem"
        if not chain.is_file() or not key.is_file():
            raise SystemExit("Certbot did not produce the expected fullchain.pem and privkey.pem.")
        leaf_cert = certdir / f"{slug}-tls-cert.pem"
        leaf_key = certdir / f"{slug}-tls-key.pem"
        subprocess.run([sudo, "install", "-m", "0644", str(chain), str(leaf_cert)], check=True)
        subprocess.run([sudo, "install", "-m", "0600", str(key), str(leaf_key)], check=True)
        subprocess.run([sudo, "chown", f"{os.getuid()}:{os.getgid()}", str(leaf_cert), str(leaf_key)], check=True)
        print("[TLS] Public Let's Encrypt certificate installed in server/.runtime-cert/tls.", flush=True)
        return

    if os.name != "nt":
        raise SystemExit("Public certificate provisioning is supported on Windows and Linux only.")
    certdir.mkdir(parents=True, exist_ok=True)
    slug = __import__("re").sub(r"[^a-z0-9.-]", "-", host.lower()).strip(".") or "aj-host"
    tool_dir = pathlib.Path(os.environ.get("LOCALAPPDATA", str(pathlib.Path.home()))) / "AJAlgoHomes" / "win-acme"
    tool_dir.mkdir(parents=True, exist_ok=True)
    wacs = tool_dir / "wacs.exe"
    if not wacs.exists():
        req = urllib.request.Request("https://api.github.com/repos/win-acme/win-acme/releases/latest", headers={"User-Agent": "AJ-AlgoHomes-Deployment"})
        with urllib.request.urlopen(req, timeout=30) as r:
            release = json.load(r)
        assets = release.get("assets", [])
        asset = next((a for a in assets if a.get("name", "").lower().endswith(".x64.pluggable.zip")), None)
        if not asset:
            asset = next((a for a in assets if a.get("name", "").lower().endswith(".x64.trimmed.zip")), None)
        if not asset:
            raise SystemExit("Could not locate the official win-acme Windows x64 release archive.")
        archive = tool_dir / "win-acme.zip"
        download = urllib.request.Request(asset["browser_download_url"], headers={"User-Agent": "AJ-AlgoHomes-Deployment"})
        with urllib.request.urlopen(download, timeout=120) as r, archive.open("wb") as f:
            shutil.copyfileobj(r, f)
        with zipfile.ZipFile(archive) as z:
            z.extractall(tool_dir)
        if not wacs.exists():
            candidates = list(tool_dir.rglob("wacs.exe"))
            if not candidates:
                raise SystemExit("win-acme archive downloaded but wacs.exe was not found.")
            shutil.copy2(candidates[0], wacs)
    print("[TLS] Requesting a publicly trusted Let's Encrypt certificate.", flush=True)
    print("[TLS] This requires public DNS pointing to this server and inbound TCP port 80 reachable from the internet.", flush=True)
    cmd = [str(wacs), "--source", "manual", "--host", host, "--validation", "selfhosting",
           "--store", "pemfiles", "--pemfilespath", str(certdir), "--pemfilesname", slug,
           "--installation", "none", "--accepttos"]
    if email:
        cmd += ["--emailaddress", email]
    run(cmd, cwd=str(tool_dir))
    chain, key = certdir / (slug + "-chain.pem"), certdir / (slug + "-tls-key.pem")
    if not chain.is_file() or not key.is_file():
        raise SystemExit("Let's Encrypt did not create the expected PEM certificate/key files. Check the win-acme log and port 80 reachability.")
    shutil.copy2(chain, certdir / (slug + "-tls-cert.pem"))
    print("[TLS] Public certificate issued and installed. win-acme renewal task manages renewal files.", flush=True)
    print("[TLS] The application proxy must be restarted after a renewed PEM is copied into its active certificate path.", flush=True)


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--host", required=True, help="Exact hostname or IP in the selected HTTPS origin")
    p.add_argument("--root", default=".", help="AJ installation directory")
    p.add_argument("--email", default="", help="ACME account contact email")
    p.add_argument("--mode", choices=("auto", "local", "public"), default="auto",
                   help="Certificate mode selected by the deployment workflow")
    p.add_argument("--trust-existing-ca", action="store_true",
                   help="Install an already-generated local CA into the Windows machine Trusted Root store")
    a = p.parse_args()
    host = a.host.strip().strip("[]")
    root = pathlib.Path(a.root).expanduser().resolve()
    if a.trust_existing_ca:
        if os.name != "nt":
            raise SystemExit("--trust-existing-ca is only used by the Windows deployment workflow.")
        install_windows_machine_ca(root / "server" / ".runtime-cert" / "tls" / "aj-local-root-ca.pem")
        return
    # The installer must decide from its explicit Local-only setting, not infer
    # deployment intent from the hostname suffix. A private deployment may use
    # a customer-owned public-looking hostname mapped through the local hosts file.
    if a.mode == "local" or (a.mode == "auto" and is_local_host(host)):
        openssl_local_ca(find_openssl(), host, root)
    elif a.mode == "public" or a.mode == "auto":
        obtain_public_certificate(host, a.email.strip(), root)
    slug = __import__("re").sub(r"[^a-z0-9.-]", "-", host.lower()).strip(".") or "aj-host"
    cert_path = root / "server" / ".runtime-cert" / "tls" / f"{slug}-tls-cert.pem"
    key_path = root / "server" / ".runtime-cert" / "tls" / f"{slug}-tls-key.pem"
    for path in (cert_path, key_path):
        if not path.is_file() or path.stat().st_size < 100:
            raise SystemExit("TLS provisioning failed: missing or empty " + str(path))

    # The active backend TLS contract is hostname-specific and lives only in
    # server/.runtime-cert/tls/<hostname>-tls-{key,cert}.pem. Never mirror it
    # into the obsolete fixed-name ajtrade-key.pem / ajtrade.pem aliases.
    runtime_cert_dir = root / "server" / ".runtime-cert"
    for legacy_name in ("ajtrade-key.pem", "ajtrade.pem"):
        legacy_path = runtime_cert_dir / legacy_name
        try:
            if legacy_path.is_file() or legacy_path.is_symlink():
                legacy_path.unlink()
        except OSError as exc:
            raise SystemExit(f"Cannot remove obsolete AJ runtime TLS alias {legacy_path}: {exc}")

    openssl = find_openssl()
    identity_flag = "-checkip" if _is_ip(host) else "-checkhost"
    run([openssl, "x509", "-in", str(cert_path), identity_flag, host, "-noout"])
    run([openssl, "x509", "-in", str(cert_path), "-checkend", "60", "-noout"])
    print("[TLS] Certificate hostname/IP SAN and expiry checks passed.", flush=True)
    print("[TLS] Certificate files ready for the HTTPS proxy.", flush=True)

if __name__ == "__main__":
    main()

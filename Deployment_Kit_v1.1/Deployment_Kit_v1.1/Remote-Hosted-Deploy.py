#!/usr/bin/env python3
"""Remote Ubuntu production deploy helper. Uses GitHub archive; never creates .git."""
import datetime, io, json, os, pathlib, re, shutil, subprocess, sys, tarfile, urllib.request, zipfile, stat, socket, ipaddress, threading
repo, branch, dest, support_archive, website_host, tls_email = sys.argv[1:7]
if not sys.platform.startswith("linux"): raise SystemExit("Hosted target must be Linux.")
def run(cmd,cwd=None):
    print("+"," ".join(map(str,cmd)),flush=True); subprocess.run(cmd,cwd=cwd,check=True)

def nslookup_public_ipv4(host):
    result=subprocess.run(["nslookup","-type=A",host],capture_output=True,text=True)
    if result.returncode: raise RuntimeError("nslookup failed: "+(result.stderr or result.stdout).strip())
    ips=[]; in_answer=False
    for line in result.stdout.splitlines():
        if line.strip().lower().startswith("name:"): in_answer=True; continue
        if in_answer:
            m=re.search(r"Address:\s*([0-9.]+)",line)
            if m:
                ip=ipaddress.ip_address(m.group(1))
                if ip.version==4 and ip.is_global: ips.append(str(ip))
    if not ips: raise RuntimeError(f"nslookup returned no public IPv4 A record for {host}.")
    return sorted(set(ips))[0]

def update_etc_hosts(host, address):
    helper="""import pathlib,sys
host,address=sys.argv[1:3]; p=pathlib.Path('/etc/hosts'); lines=p.read_text().splitlines(); out=[]; localhost=False
for line in lines:
 body=line.split('#',1)[0].strip(); parts=body.split()
 if len(parts)>1 and parts[0]=='127.0.0.1' and 'localhost' in parts[1:]: localhost=True
 if host in parts[1:]:
  if 'AJ-ALGOHOMES-MANAGED' not in line: raise SystemExit('Conflicting unmanaged /etc/hosts entry exists for '+host)
  continue
 if 'AJ-ALGOHOMES-LOCALHOST' in line: continue
 out.append(line)
if not localhost: out.append('127.0.0.1 localhost # AJ-ALGOHOMES-LOCALHOST')
out.append(f'{address} {host} # AJ-ALGOHOMES-MANAGED'); p.write_text('\\n'.join(out)+'\\n')
"""
    subprocess.run(["sudo","python3","-c",helper,host,address],check=True)
    subprocess.run(["sudo","-n","resolvectl","flush-caches"],capture_output=True)
    resolved=socket.gethostbyname(host)
    if resolved!=address: raise RuntimeError(f"/etc/hosts resolution mismatch: {host} -> {resolved}; expected {address}")
    print(f"[PASS] /etc/hosts and name resolution: {host} -> {address}",flush=True)
if os.geteuid()==0: raise SystemExit("Connect using a normal SSH user with sudo access; do not SSH as root.")
if not shutil.which("sudo"): raise SystemExit("sudo is required on the hosted Ubuntu server.")
run(["sudo","-v"])
# Strict shared HTTPS ingress: do not install/build/promote if TCP 443 is occupied.
def is_tcp_443_listening():
    ss = shutil.which("ss")
    if ss:
        result = subprocess.run([ss, "-H", "-ltn"], capture_output=True, text=True)
        if result.returncode == 0:
            for row in result.stdout.splitlines():
                fields = row.split()
                if len(fields) >= 4 and re.search(r":443$", fields[3]):
                    return True
    # Fallback for minimal systems without iproute2. A successful loopback
    # connect proves a listener exists; failure is treated as unverified/free.
    probe = socket.socket()
    probe.settimeout(1.0)
    try:
        return probe.connect_ex(("127.0.0.1", 443)) == 0
    finally:
        probe.close()

if is_tcp_443_listening():
    raise SystemExit(
        "SHARED HTTPS PORT 443 IS REQUIRED, BUT IT IS ALREADY IN USE. "
        "Hosted deployment will not use 8443/9443/10443/4443 or any alternate TLS port. "
        "The existing listener is left untouched. Configure a compatible shared reverse proxy "
        "with a route for this hostname before rerunning. Original application files have not been promoted."
    )
def sudo_keepalive():
    while True:
        time.sleep(45)
        subprocess.run(["sudo","-n","-v"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
import time
threading.Thread(target=sudo_keepalive,daemon=True,name="aj-sudo-keepalive").start()
if not shutil.which("nslookup"):
    run(["sudo","apt-get","update"]); run(["sudo","apt-get","install","-y","dnsutils"])
print(f"Resolving website hostname with nslookup: {website_host}",flush=True)
website_ip=nslookup_public_ipv4(website_host)
update_etc_hosts(website_host,website_ip)
# Remote host prerequisite baseline: Python/pip, Git, PowerShell 7, uv, OpenSSL, curl and native build tools.
if not shutil.which("git"):
    run(["sudo","apt-get","update"]); run(["sudo","apt-get","install","-y","git"])
if not shutil.which("pip3") and not shutil.which("pip"):
    run(["sudo","apt-get","update"]); run(["sudo","apt-get","install","-y","python3-pip","python3-venv"])
if not shutil.which("openssl") or not shutil.which("curl") or not shutil.which("make") or not shutil.which("g++") or not shutil.which("gcc"):
    run(["sudo","apt-get","update"])
    run(["sudo","apt-get","install","-y","openssl","curl","build-essential"])
if not shutil.which("pwsh"):
    run(["sudo","apt-get","update"])
    run(["sudo","apt-get","install","-y","wget","apt-transport-https","software-properties-common"])
    run(["bash","-lc","wget -q https://packages.microsoft.com/config/ubuntu/24.04/packages-microsoft-prod.deb -O /tmp/packages-microsoft-prod.deb && sudo dpkg -i /tmp/packages-microsoft-prod.deb"])
    run(["sudo","apt-get","update"]); run(["sudo","apt-get","install","-y","powershell"])
if not shutil.which("uv"):
    run(["bash","-lc","curl -LsSf https://astral.sh/uv/install.sh | sh"])
    os.environ["PATH"] = str(pathlib.Path.home()/".local"/"bin") + os.pathsep + os.environ.get("PATH","")
node=shutil.which("node"); npm=shutil.which("npm")
if not node or not npm:
    if not shutil.which("apt-get"): raise SystemExit("Automated prerequisite installation currently supports Ubuntu/Debian apt.")
    run(["sudo","apt-get","update"]); run(["sudo","apt-get","install","-y","ca-certificates","curl"])
    # NodeSource 24.x repository bootstrap
    run(["bash","-lc","curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -"])
    run(["sudo","apt-get","install","-y","nodejs"])
    node=shutil.which("node"); npm=shutil.which("npm")
    if not node or not npm: raise SystemExit("Node.js/npm installation completed but executables are still missing from PATH.")
nodever=subprocess.check_output(["node","--version"],text=True).strip()
if not nodever.startswith("v24."): raise SystemExit(f"Node.js 24.x required; found {nodever}")
if subprocess.run(["python3","-m","pip","--version"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode != 0:
    raise SystemExit("Python pip is still unavailable after prerequisite bootstrap.")
if subprocess.run(["pwsh","-NoProfile","-Command","$PSVersionTable.PSVersion.Major -ge 7"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode != 0:
    raise SystemExit("PowerShell 7 prerequisite is not working.")
m=re.match(r"^https://github\.com/([^/]+)/([^/]+?)(?:\.git)?/?$",repo)
if not m: raise SystemExit("Hosted archive deployment requires a public GitHub HTTPS URL.")
url=f"https://codeload.github.com/{m.group(1)}/{m.group(2)}/zip/refs/heads/{branch}"
legacy=pathlib.Path.home()/".ajalgohomes-staging"/"staging"
old_legacy=pathlib.Path.home()/".aj-algohomes"/"staging"
if old_legacy.is_dir() and not legacy.exists():
    legacy.parent.mkdir(parents=True,exist_ok=True)
    old_legacy.rename(legacy)
if legacy.is_dir():
    for old in legacy.iterdir():
        if old.is_dir() and re.match(r"^hosted-\d{8}-\d{6}$",old.name):
            try: shutil.rmtree(old,onerror=lambda func,path,exc: (os.chmod(path,stat.S_IWRITE|stat.S_IREAD|stat.S_IEXEC),func(path)))
            except OSError as exc: print(f"WARNING: Could not remove old AJ hosted staging {old}: {exc}")
ts=datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
destp=pathlib.Path(dest); work=destp.parent/("."+destp.name+"-aj-deploy-"+ts)
run(["sudo","install","-d",str(destp.parent)]); run(["sudo","install","-d",str(work)]); run(["sudo","chown","-R",f"{os.getuid()}:{os.getgid()}",str(work)])
archive=work/"source.zip"; source=work/"source"; backup=None
try:
    print("Downloading",url,flush=True)
    req=urllib.request.Request(url,headers={"User-Agent":"AJ-Institutional-Deployment-Kit/5.0-R4-SHARED-443"})
    with urllib.request.urlopen(req,timeout=120) as r, archive.open("wb") as f: shutil.copyfileobj(r,f)
    source.mkdir()
    with zipfile.ZipFile(archive) as z:
        root=z.namelist()[0].split("/",1)[0]
        for info in z.infolist():
            parts=pathlib.Path(info.filename).parts
            if not parts or parts[0]!=root: continue
            rel=pathlib.Path(*parts[1:])
            if not str(rel) or rel==pathlib.Path("."): continue
            out=(source/rel).resolve()
            if source.resolve() not in out.parents and out!=source.resolve(): raise RuntimeError("Unsafe archive path")
            if info.is_dir(): out.mkdir(parents=True,exist_ok=True)
            else:
                out.parent.mkdir(parents=True,exist_ok=True)
                with z.open(info) as src, out.open("wb") as dst: shutil.copyfileobj(src,dst)
    required=("package.json","package-lock.json","start-production.js","proxy-server.js","server/index.js")
    missing=[x for x in required if not (source/x).is_file()]
    if missing: raise RuntimeError("Required production files missing: "+", ".join(missing))
    # Remove maintainer-host proxy metadata from this clean GitHub export.
    for state_file in (source/".shared-proxy.json", source/".ajalgohomes-shared-proxy-install.json",
                       source/".logs"/"shared-proxy-processes.json"):
        try: state_file.unlink()
        except FileNotFoundError: pass
    # The source launcher defaults to 3001, but hosted deployment may allocate
    # another free backend port. Make its child environment honor the port
    # recorded in /etc/ajalgohomes/aj.env.
    start_file=source/"start-production.js"
    start_text=start_file.read_text(encoding="utf-8")
    start_text, n_backend=start_text.replace('AJ_INSTITUTIONAL_BACKEND_PORT: "3001",',
        'AJ_INSTITUTIONAL_BACKEND_PORT: String(process.env.BACKEND_PORT || process.env.PORT || 3001),',1), 1
    start_text, n_port=start_text.replace('PORT: "3001",',
        'PORT: String(process.env.BACKEND_PORT || process.env.PORT || 3001),',1), 1
    if 'AJ_INSTITUTIONAL_BACKEND_PORT: String(process.env.BACKEND_PORT || process.env.PORT || 3001),' not in start_text or 'PORT: String(process.env.BACKEND_PORT || process.env.PORT || 3001),' not in start_text:
        raise RuntimeError("start-production.js does not match the supported hosted backend-port contract; it was not modified.")
    start_file.write_text(start_text,encoding="utf-8")
    pkg=json.loads((source/"package.json").read_text())
    if not pkg.get("scripts",{}).get("build") or not pkg.get("scripts",{}).get("start:production"): raise RuntimeError("Production npm scripts missing")
    for cur,dirs,files in os.walk(source,topdown=True):
        for d in list(dirs):
            if d.lower() in ("docs","scripts"): shutil.rmtree(pathlib.Path(cur)/d); dirs.remove(d)
    run(["npm","ci","--legacy-peer-deps"],cwd=source); run(["npm","run","build"],cwd=source)
    if not (source/"dist"/"index.html").is_file(): raise RuntimeError("dist/index.html missing")
    support_dir=source/"deployment-kit"; support_dir.mkdir(parents=True,exist_ok=True)
    with tarfile.open(support_archive,"r:gz") as tf: tf.extractall(support_dir,filter="data")
    single_launcher=support_dir/"Source-Patches"/"ajalgohomes.js"
    if not single_launcher.is_file(): raise RuntimeError("Single-file ajalgohomes.js launcher is missing from the support archive")
    shutil.copy2(single_launcher,source/"ajalgohomes.js")
    if "AJ_R60_PRIVILEGED_LINUX_PROC_INSPECTION_V1" not in (source/"ajalgohomes.js").read_text(encoding="utf-8"):
        raise RuntimeError("The support archive does not contain the R6.0 R1 privileged Linux procfs ownership launcher.")
    subprocess.run([node,"--check",str(source/"ajalgohomes.js")],check=True)
    (source/"AJ-DEPLOYMENT-INSTALL-RECEIPT.json").write_text(json.dumps({"kit_version":"6.0-R1-LINUX-PRIVILEGED-PROC-SOCKET-OWNERSHIP","engine_marker":"R6.0-R1","repository":repo,"branch":branch,"installed_at":datetime.datetime.now().astimezone().isoformat(),"scripts_excluded":True,"docs_excluded":True,"runtime":"uv run node start-production.js","vite_started":False,"source":"GitHub ZIP archive; no .git directory"},indent=2)+"\n")
    if destp.exists() and any(destp.iterdir()):
        backup=destp.with_name(destp.name+".backup-"+ts); run(["sudo","mv",str(destp),str(backup)])
    run(["sudo","mv",str(source),str(destp)]); run(["sudo","chown","-R",f"{os.getuid()}:{os.getgid()}",str(destp)])
    if not (destp/"dist"/"index.html").is_file(): raise RuntimeError("Post-promotion validation failed")
    def free_port(preferred, candidates):
        for candidate in [preferred,*candidates]:
            sock=socket.socket()
            try: sock.bind(("0.0.0.0",candidate)); sock.close(); return candidate
            except OSError: sock.close()
        raise RuntimeError("No free port available for hosted service")
    # TLS is always on the shared public ingress TCP 443. No alternate TLS ports.
    https_port=443
    backend_port=free_port(3001,range(3002,3011))
    frontend_port=free_port(5173,[5000,5001,5174,5180])
    probe=socket.socket()
    try: probe.bind(("0.0.0.0",80))
    except OSError: raise RuntimeError("TCP port 80 is occupied. Existing listener preserved; free port 80 before HTTP-01 certificate issuance.")
    finally: probe.close()
    run(["sudo","apt-get","update"]); run(["sudo","apt-get","install","-y","certbot","ca-certificates"])
    certdir=destp/"server"/".runtime-cert"; certdir.mkdir(parents=True,exist_ok=True)
    tlsdir=certdir/"tls"; tlsdir.mkdir(parents=True,exist_ok=True)
    host_slug=re.sub(r"[^a-z0-9.-]", "-", website_host.lower()).strip(".") or "aj-host"
    frontend_cert=certdir/f"{host_slug}.pem"
    frontend_key=certdir/f"{host_slug}-key.pem"
    backend_cert=tlsdir/f"{host_slug}-tls-cert.pem"
    backend_key=tlsdir/f"{host_slug}-tls-key.pem"
    run(["sudo","certbot","certonly","--standalone","--preferred-challenges","http","--non-interactive","--agree-tos","--email",tls_email,"-d",website_host])
    live=pathlib.Path("/etc/letsencrypt/live")/website_host
    chain=live/"fullchain.pem"; key=live/"privkey.pem"
    if not chain.is_file() or not key.is_file(): raise RuntimeError("Certbot did not produce the expected certificate and private key.")
    # Keep frontend ingress and backend HTTPS on hostname-specific filenames.
    # The old fixed ajtrade-key.pem / ajtrade.pem aliases are not deployment inputs.
    for target in (frontend_cert, backend_cert):
        run(["sudo","install","-m","0644",str(chain),str(target)])
    for target in (frontend_key, backend_key):
        run(["sudo","install","-m","0600",str(key),str(target)])
    run(["sudo","chown",f"{os.getuid()}:{os.getgid()}",str(frontend_key),str(backend_key)])
    # Configure this installation's selected hostname without deleting any
    # unrelated source routes. The proxy route uses this hostname's frontend pair.
    routes_file=destp/"proxy-routes.json"
    if routes_file.is_file():
        try:
            route_cfg=json.loads(routes_file.read_text(encoding="utf-8-sig"))
        except Exception as exc:
            raise RuntimeError(f"Existing proxy-routes.json is invalid; it was not modified: {exc}") from exc
    else:
        route_cfg={"version":1,"routes":{}}
    routes=route_cfg.get("routes")
    if not isinstance(routes,dict):
        raise RuntimeError("proxy-routes.json has no valid routes object; it was not modified.")
    routes[website_host]={
        "targetHost":"127.0.0.1","targetPort":backend_port,
        "tlsKey":f"server/.runtime-cert/{host_slug}-key.pem",
        "tlsCert":f"server/.runtime-cert/{host_slug}.pem",
        "upstreamHostHeader":f"localhost:{backend_port}",
        "websocketHostHeader":website_host,"websocketPaths":["/ws/market"],
        "managedBy":"AJ-Institutional-Hosted-Deploy"
    }
    route_cfg["version"]=1; route_cfg["routes"]=routes
    route_cfg["updatedAt"]=datetime.datetime.now().astimezone().isoformat()
    routes_tmp=routes_file.with_suffix(".json.ajalgohomes-staged")
    routes_tmp.write_text(json.dumps(route_cfg,indent=2)+"\n",encoding="utf-8")
    os.replace(routes_tmp,routes_file)
    netdir=destp/"server"/".ajalgohomes-runtime"; netdir.mkdir(parents=True,exist_ok=True)
    origin=f"https://{website_host}"
    (netdir/"deployment-network.json").write_text(json.dumps({"origin":origin,"hostname":website_host,"backend_port":backend_port,"https_port":https_port,"frontend_port":frontend_port},indent=2)+"\n")
    env_file=work/"aj.env"
    env_file.write_text(f"NODE_ENV=production\nAJ_PUBLIC_ORIGIN={origin}\nPORT={backend_port}\nBACKEND_PORT={backend_port}\nHTTPS_PORT={https_port}\nPROXY_PORT={https_port}\nVITE_PORT={frontend_port}\nFRONTEND_PORT={frontend_port}\nAJ_DEPLOYMENT_MODE=public\n")
    run(["sudo","install","-d","-m","0755","/etc/ajalgohomes"])
    run(["sudo","install","-m","0644",str(env_file),"/etc/ajalgohomes/aj.env"])
    service=destp/"deployment-kit"/"Install-Linux-Systemd-Service.py"
    if not service.is_file(): raise RuntimeError("Linux systemd service installer missing")
    run(["python3",str(service)])
    shutil.rmtree(work)
    print(f"HOSTED DEPLOYMENT COMPLETE: {origin}",flush=True)
    print(f"Shared HTTPS ingress 443 | Internal frontend {frontend_port} | Internal backend {backend_port} | TLS Let's Encrypt | systemd active",flush=True)
except Exception:
    print(f"Temporary hosted deployment files retained for diagnosis: {work}")
    raise

# Read the entire file
with open('Deployment_Kit_v1.1/Run-AJ-Production-Linux-Deploy.py', 'r', encoding='utf-8') as f:
    content = f.read()

# Find start and end indices using byte positions
start = content.find('def ask_local_network_config():')
end = content.find('local_answer = input("Will access be limited to this (LOCAL-Y/PUBLIC-n) server only? [Y/n]: ").strip().lower()')

old = content[start:end]

# Build new content using a list of lines - must end with exactly the same whitespace as old
lines = [
'def ask_local_network_config():',
'    """Collect ingress settings after displaying the platform\'s current port state."""',
'    print("\\nLOCAL WEBSITE / HTTPS INGRESS CONFIGURATION", flush=True)',
'    print("=" * 78, flush=True)',
'    print("The menu and installation settings are collected before deployment prerequisites.", flush=True)',
'    if _is_headless_linux_server():',
'        print("[INFO] Headless Linux/SSH session detected. Choose how people will open the website:", flush=True)',
'        print("", flush=True)',
'        print("+----------------------------------------------------------+", flush=True)',
'        print("| MODE  | DESCRIPTION                                      |", flush=True)',
'        print("+----------------------------------------------------------+", flush=True)',
'        print("|   Y   | THIS SERVER ONLY                                 |", flush=True)',
'        print("|       |  * Use https://localhost, https://localhost.com, |", flush=True)',
'        print("|       |    or https://example.com                         |", flush=True)',
'        print("|       |  * No public IP or DNS required                   |", flush=True)',
'        print("|       |  * App listener runs on https://127.0.0.1:3001   |", flush=True)',
'        print("|       |    and :5174                                      |", flush=True)',
'        print("+----------------------------------------------------------+", flush=True)',
'        print("|   N   | ANOTHER DEVICE / WEBSITE ACCESS                  |", flush=True)',
'        print("|       |  * Use reachable LAN IP, public IP, or DNS       |", flush=True)',
'        print("|       |  * Requires public ingress (Firewall/NSG)        |", flush=True)',
'        print("+----------------------------------------------------------+", flush=True)',
'        print("", flush=True)',
'        print("+--------------------------+--------------------------------+", flush=True)',
'        print("| EXAMPLES                 |                                |", flush=True)',
'        print("+--------------------------+--------------------------------+", flush=True)',
'        print("| This Local PC            | https://localhost              |", flush=True)',
'        print("|                          | https://localhost.com          |", flush=True)',
'        print("|                          | https://example.com            |", flush=True)',
'        print("|                          | https://127.0.0.1              |", flush=True)',
'        print("+--------------------------+--------------------------------+", flush=True)',
'        print("| LAN                      | https://10.0.1.220             |", flush=True)',
'        print("+--------------------------+--------------------------------+", flush=True)',
'        print("| Public IP                | https://203.0.113.10           |", flush=True)',
'        print("+--------------------------+--------------------------------+", flush=True)',
'        print("| Domain                   | https://www.example.com        |", flush=True)',
'        print("+--------------------------+--------------------------------+", flush=True)',
'        print("", flush=True)',
'        print("+----------------------------------------------------------+", flush=True)',
'        print("| WHAT THIS Y/N SETTING CONTROLS                           |", flush=True)',
'        print("+----------------------------------------------------------+", flush=True)',
'        print("| Y -- THIS SERVER LOCAL ONLY                              |", flush=True)',
'        print("|   * HTTPS: localhost/custom domain local access          |", flush=True)',
'        print("|   * Custom domain added to /etc/hosts (127.0.0.1)        |", flush=True)',
'        print("|   * App listener runs on BOTH domain AND localhost       |", flush=True)',
'        print("|   * No unnecessary public TCP/443 or TCP/80 rule         |", flush=True)',
'        print("|   * Backend API 3001 and frontend dev 5173 remain private|", flush=True)',
'        print("|   * DNS: validate local hostname; TLS: validate cert     |", flush=True)',
'        print("|   * External reachability: not applicable                |", flush=True)',
'        print("+----------------------------------------------------------+", flush=True)',
'        print("| N -- ANOTHER DEVICE / EXTERNAL PUBLIC ACCESS             |", flush=True)',
'        print("|   * HTTPS proxy: listen on 0.0.0.0:443                   |", flush=True)',
'        print("|   * Firewall: auto create/verify inbound TCP/443         |", flush=True)',
'        print("|   * Let\'s Encrypt: TCP/80 also required for HTTP-01      |", flush=True)',
'        print("|   * Backend API 3001 and frontend dev 5173 remain private|", flush=True)',
'        print("|   * DNS: validate public DNS; TLS: validate cert         |", flush=True)',
'        print("|   * External reachability: independently test            |", flush=True)',
'        print("+----------------------------------------------------------+", flush=True)',
'        print("| CLOUD PUBLIC IP NOTE                                     |", flush=True)',
'        print("|   * OCI public IPv4 is NAT-mapped to private VNIC        |", flush=True)',
'        print("|   * Do not bind Node to public IP; bind to 0.0.0.0       |", flush=True)',
'        print("|   * Cloud NSG/security-list, routes: provider-side       |", flush=True)',
'        print("+----------------------------------------------------------+", flush=True)',
'        print("", flush=True)',
'        print("[INFO] For LAN/Public-IP access, allow inbound TCP 443 in server firewall and cloud security rules;", flush=True)',
'        print("       This Local route uses a private AjAlgoHomes root CA; install that CA on every client device/browser", flush=True)',
'        print("       that must trust the HTTPS site.", flush=True)',
'        print("[INFO] For a public domain with browser-trusted HTTPS and no client CA installation,", flush=True)',
'        print("       choose menu option 3 (Hosted Server);", flush=True)',
'        print("[INFO] Point public DNS to this server and allow inbound TCP 80 and 443 for Let\'s Encrypt.", flush=True)',
'        print("", flush=True)',
'        print("", flush=True)',
'        ',
]

# Join with newline and add the trailing whitespace exactly as old had it
new = '\n'.join(lines)

if old in content:
    content = content.replace(old, new)
    with open('Deployment_Kit_v1.1/Run-AJ-Production-Linux-Deploy.py', 'w', encoding='utf-8') as f:
        f.write(content)
    print('Replacement successful!')
else:
    print('Old text not found')
    idx = content.find('def ask_local_network_config():')
    print('Found at index:', idx)
    print('Old length:', len(old))
    print(repr(old[:100]))
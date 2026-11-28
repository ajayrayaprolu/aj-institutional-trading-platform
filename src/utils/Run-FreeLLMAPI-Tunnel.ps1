# Run-FreeLLMAPI-Tunnel.ps1
# Cleanly restarts FreeLLMAPI, waits for its MCP backend, then starts tunnel-client.
# Intended to run as the interactive Windows user through Task Scheduler.

$ErrorActionPreference = "Stop"

# ------------------------- Configuration -------------------------
$root = "C:\AI-Institutional"

$appDir = "C:\Users\Ajay Rayaprolu\AppData\Local\Programs\freellmapi-desktop"
$appExe = Join-Path $appDir "FreeLLMAPI.exe"

$tunnelExe = Join-Path $root "src\utils\tunnel-client-v0.0.21\tunnel-client.exe"
$profile = Join-Path $root "src\utils\tunnel-client.yaml"

$backendHost = "127.0.0.1"
$backendPort = 31415
$adminHost = "127.0.0.1"
$adminPort = 59419

$backendWaitSeconds = 180
$portReleaseWaitSeconds = 30

$logDir = Join-Path $root ".logs"
$log = Join-Path $logDir "tunnel-client-scheduled.log"

# ------------------------- Helpers -------------------------
New-Item -ItemType Directory -Path $logDir -Force | Out-Null

function Write-Log {
    param([Parameter(Mandatory = $true)][string]$Message)
    $line = "[$(Get-Date -Format o)] $Message"
    Add-Content -LiteralPath $log -Value $line
    Write-Output $line
}

function Test-TcpPort {
    param(
        [string]$HostName,
        [int]$Port
    )

    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $async = $client.BeginConnect($HostName, $Port, $null, $null)
        $connected = $async.AsyncWaitHandle.WaitOne(1000, $false)
        if (-not $connected) { return $false }
        $client.EndConnect($async)
        return $client.Connected
    }
    catch {
        return $false
    }
    finally {
        $client.Dispose()
    }
}

function Stop-ProcessesByExactExecutable {
    param(
        [Parameter(Mandatory = $true)][string]$ExecutablePath,
        [Parameter(Mandatory = $true)][string]$ProcessName
    )

    $target = [System.IO.Path]::GetFullPath($ExecutablePath)

    # Match the exact executable path so unrelated applications are not stopped.
    $matches = @(
        Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
        Where-Object {
            $_.Name -ieq $ProcessName -and
            $_.ExecutablePath -and
            ([string]::Equals(
                [System.IO.Path]::GetFullPath($_.ExecutablePath),
                $target,
                [System.StringComparison]::OrdinalIgnoreCase
            ))
        }
    )

    if ($matches.Count -eq 0) {
        Write-Log "$ProcessName is not running from the configured path."
        return
    }

    foreach ($process in $matches) {
        Write-Log "Stopping $ProcessName PID=$($process.ProcessId) and its child process tree."
        $null = & "$env:SystemRoot\System32\taskkill.exe" /PID $process.ProcessId /T /F 2>&1
    }

    Start-Sleep -Seconds 2
}

function Wait-ForPort {
    param(
        [string]$HostName,
        [int]$Port,
        [int]$TimeoutSeconds,
        [bool]$ExpectedOpen
    )

    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)

    do {
        $isOpen = Test-TcpPort -HostName $HostName -Port $Port
        if ($isOpen -eq $ExpectedOpen) { return $true }
        Start-Sleep -Seconds 2
    } while ((Get-Date) -lt $deadline)

    return $false
}

# ------------------------- Preflight -------------------------
Write-Log "========== FreeLLMAPI + tunnel startup begins =========="

foreach ($path in @($appExe, $tunnelExe, $profile)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Required file not found: $path"
    }
}

# Import persisted Windows User/Machine environment values into this process.
foreach ($name in @(
    "FREELLMAPI_API_KEY",
    "CONTROL_PLANE_API_KEY",
    "CONTROL_PLANE_TUNNEL_ID",
    "FREELLMAPI_MCP_AUTHORIZATION"
)) {
    $value = [Environment]::GetEnvironmentVariable($name, "Process")
    if ([string]::IsNullOrWhiteSpace($value)) {
        $value = [Environment]::GetEnvironmentVariable($name, "User")
    }
    if ([string]::IsNullOrWhiteSpace($value)) {
        $value = [Environment]::GetEnvironmentVariable($name, "Machine")
    }
    if (-not [string]::IsNullOrWhiteSpace($value)) {
        Set-Item -Path ("Env:" + $name) -Value $value
    }
}

if ([string]::IsNullOrWhiteSpace($env:FREELLMAPI_API_KEY)) {
    throw "FREELLMAPI_API_KEY is missing from Windows User/Machine environment."
}
if ([string]::IsNullOrWhiteSpace($env:CONTROL_PLANE_API_KEY)) {
    throw "CONTROL_PLANE_API_KEY is missing from Windows User/Machine environment."
}
if ([string]::IsNullOrWhiteSpace($env:CONTROL_PLANE_TUNNEL_ID)) {
    throw "CONTROL_PLANE_TUNNEL_ID is missing from Windows User/Machine environment."
}

# Build the MCP bearer header in memory only. Never write credentials to logs.
if ([string]::IsNullOrWhiteSpace($env:FREELLMAPI_MCP_AUTHORIZATION)) {
    $env:FREELLMAPI_MCP_AUTHORIZATION = "Bearer " + $env:FREELLMAPI_API_KEY
}
$env:MCP_OAUTH_DISCOVERY = "disabled"

# Confirm that the profile uses the intended fixed Admin UI port.
$profileText = Get-Content -LiteralPath $profile -Raw
if ($profileText -notmatch '(?m)^\s*listen_addr:\s*["'']?127\.0\.0\.1:59419["'']?\s*$') {
    throw "tunnel-client.yaml must contain: health: listen_addr: 127.0.0.1:59419"
}

Set-Location -LiteralPath $root

# ------------------------- Stop old tunnel first -------------------------
Write-Log "Stopping any existing tunnel-client instance from the configured executable."
Stop-ProcessesByExactExecutable -ExecutablePath $tunnelExe -ProcessName "tunnel-client.exe"

if (-not (Wait-ForPort -HostName $adminHost -Port $adminPort -TimeoutSeconds $portReleaseWaitSeconds -ExpectedOpen $false)) {
    throw "Admin UI port $adminPort is still occupied after stopping the configured tunnel-client. Check which process owns the port."
}

# ------------------------- Restart FreeLLMAPI -------------------------
Write-Log "Stopping existing FreeLLMAPI.exe instance(s) from the configured installation."
Stop-ProcessesByExactExecutable -ExecutablePath $appExe -ProcessName "FreeLLMAPI.exe"

# Wait for the old backend listener to close before launching a fresh app.
if (-not (Wait-ForPort -HostName $backendHost -Port $backendPort -TimeoutSeconds $portReleaseWaitSeconds -ExpectedOpen $false)) {
    throw "FreeLLMAPI backend port $backendPort did not close after stopping the existing application. Check the process listening on that port."
}

Write-Log "Starting FreeLLMAPI.exe."
$appProcess = Start-Process `
    -FilePath $appExe `
    -WorkingDirectory $appDir `
    -PassThru

Write-Log "FreeLLMAPI launch requested. Initial process PID=$($appProcess.Id). Waiting up to $backendWaitSeconds seconds for MCP backend $backendHost`:$backendPort."

if (-not (Wait-ForPort -HostName $backendHost -Port $backendPort -TimeoutSeconds $backendWaitSeconds -ExpectedOpen $true)) {
    throw "FreeLLMAPI did not open backend port $backendPort within $backendWaitSeconds seconds. Check FreeLLMAPI startup and its own logs."
}

Write-Log "FreeLLMAPI backend is listening on $backendHost`:$backendPort."

# ------------------------- Start tunnel-client -------------------------
# Port should be free because the old tunnel was stopped above.
if (Test-TcpPort -HostName $adminHost -Port $adminPort) {
    throw "Admin UI port $adminPort is already occupied. Refusing to start a second tunnel-client instance."
}

Write-Log "Starting tunnel-client with profile $profile. Admin UI expected at http://127.0.0.1:$adminPort/ui"

# Keep tunnel-client in the foreground so Task Scheduler supervises its lifetime.
& $tunnelExe run --profile-file $profile *>> $log
$exitCode = $LASTEXITCODE

Write-Log "tunnel-client exited with code $exitCode."
exit $exitCode

$ErrorActionPreference = "Stop"

$root = "C:\AI-Institutional"
$exe = Join-Path $root "scripts\tunnel-client-v0.0.21\tunnel-client.exe"
$profile = Join-Path $root "tunnel-client.yaml"
$logDir = Join-Path $root ".logs"
$log = Join-Path $logDir "tunnel-client-scheduled.log"

New-Item -ItemType Directory -Path $logDir -Force | Out-Null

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

# Construct the MCP bearer header in memory only; never log it.
if ([string]::IsNullOrWhiteSpace($env:FREELLMAPI_MCP_AUTHORIZATION)) {
    $env:FREELLMAPI_MCP_AUTHORIZATION = "Bearer " + $env:FREELLMAPI_API_KEY
}

# Required for the local static-Bearer MCP endpoint (no OAuth discovery).
$env:MCP_OAUTH_DISCOVERY = "disabled"

if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
    throw "tunnel-client.exe not found: $exe"
}
if (-not (Test-Path -LiteralPath $profile -PathType Leaf)) {
    throw "tunnel-client.yaml not found: $profile"
}

Set-Location -LiteralPath $root
"[$(Get-Date -Format o)] Starting FreeLLMAPI tunnel runner." |
    Add-Content -LiteralPath $log

# Run in the foreground of the scheduled task. The task owns this process,
# so stopping the task stops the tunnel cleanly.
& $exe run --profile-file $profile *>> $log
$exitCode = $LASTEXITCODE

"[$(Get-Date -Format o)] tunnel-client exited with code $exitCode." |
    Add-Content -LiteralPath $log

exit $exitCode

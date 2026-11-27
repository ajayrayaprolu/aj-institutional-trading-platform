[CmdletBinding()]
param(
    [string]$ProjectRoot,
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

function Resolve-AJProjectRoot {
    param([string]$RequestedRoot)

    if (-not [string]::IsNullOrWhiteSpace($RequestedRoot)) {
        $resolved = (Resolve-Path -LiteralPath $RequestedRoot).Path
        if ((Test-Path (Join-Path $resolved "package.json")) -and
            (Test-Path (Join-Path $resolved "server\index.js"))) {
            return $resolved
        }
        throw "The supplied ProjectRoot is not the project root: $resolved"
    }

    # Prefer the script's location, then walk upward. This supports running
    # the script from either the project root or a child folder such as .\scripts.
    $start = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
    $current = (Resolve-Path -LiteralPath $start).Path

    while ($current) {
        if ((Test-Path -LiteralPath (Join-Path $current "package.json") -PathType Leaf) -and
            (Test-Path -LiteralPath (Join-Path $current "server\index.js") -PathType Leaf)) {
            return $current
        }

        $parent = Split-Path -Path $current -Parent
        if ([string]::IsNullOrWhiteSpace($parent) -or $parent -eq $current) { break }
        $current = $parent
    }

    throw "Could not locate project root. Run from inside the project, or pass -ProjectRoot 'C:\AI-Institutional'."
}

$ProjectRoot = Resolve-AJProjectRoot -RequestedRoot $ProjectRoot

$tokenPath = Join-Path $ProjectRoot "server\zerodha\token.js"
$indexPath = Join-Path $ProjectRoot "server\index.js"

foreach ($path in @($tokenPath, $indexPath)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Required source file not found: $path"
    }
}

$tokenOriginal = [System.IO.File]::ReadAllText($tokenPath)
$indexOriginal = [System.IO.File]::ReadAllText($indexPath)

$tokenNewline = if ($tokenOriginal.Contains("`r`n")) { "`r`n" } else { "`n" }
$indexNewline = if ($indexOriginal.Contains("`r`n")) { "`r`n" } else { "`n" }

$tokenText = $tokenOriginal.Replace("`r`n", "`n")
$indexText = $indexOriginal.Replace("`r`n", "`n")

$backupRoot = Join-Path $ProjectRoot ".aj-patches\backups"
$timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupDirectory = Join-Path $backupRoot "ZerodhaLogoutFeedCleanup-$timestamp"
New-Item -ItemType Directory -Path $backupDirectory -Force | Out-Null

$tokenBackup = Join-Path $backupDirectory "token.js"
$indexBackup = Join-Path $backupDirectory "index.js"
[System.IO.File]::WriteAllText($tokenBackup, $tokenOriginal, [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText($indexBackup, $indexOriginal, [System.Text.UTF8Encoding]::new($false))

function Restore-OriginalFiles {
    [System.IO.File]::Copy($tokenBackup, $tokenPath, $true)
    [System.IO.File]::Copy($indexBackup, $indexPath, $true)
}

try {
    $oldSignature = 'export function registerTokenRoutes(app, requireAuth) {'
    $newSignature = 'export function registerTokenRoutes(app, requireAuth, feedManager) {'

    if ($tokenText.Contains($newSignature)) {
        throw "Patch appears already applied: registerTokenRoutes already accepts feedManager."
    }
    if ([regex]::Matches($tokenText, [regex]::Escape($oldSignature)).Count -ne 1) {
        throw "Expected exactly one original registerTokenRoutes signature; source mismatch."
    }
    $tokenText = $tokenText.Replace($oldSignature, $newSignature)

    $authGuard = @'
    if (typeof requireAuth !== "function") {
        throw new TypeError("Zerodha token routes require the application auth middleware.");
    }
'@
    $authGuard = $authGuard.TrimEnd()
    $feedGuard = @'
    if (typeof feedManager?.stopProvider !== "function") {
        throw new TypeError("Zerodha token routes require the shared FeedManager.");
    }
'@
    $feedGuard = $feedGuard.TrimEnd()

    if (-not $tokenText.Contains($authGuard)) {
        throw "Could not locate the exact requireAuth validation block; source mismatch."
    }
    if ($tokenText.Contains("Zerodha token routes require the shared FeedManager.")) {
        throw "FeedManager validation already exists; refusing duplicate patch."
    }
    $tokenText = $tokenText.Replace($authGuard, $authGuard + "`n`n" + $feedGuard)

    $logoutPattern = '(?ms)^    app\.post\("/api/zerodha/logout".*?^[ ]{4}\);'
    $logoutMatches = [regex]::Matches($tokenText, $logoutPattern)
    if ($logoutMatches.Count -ne 1) {
        throw "Expected exactly one /api/zerodha/logout route; found $($logoutMatches.Count). Source mismatch."
    }

    $newLogout = @'
    app.post("/api/zerodha/logout", (req, res) =>
        requireAuth(req, res, async () => {
            try {
                const scope = resolveBrokerSessionScope(req, "zerodha");

                // Stop this account's market-data feed before clearing credentials.
                await feedManager.stopProvider("zerodha", { scope });

                clearSession(scope);
                return res.set("Cache-Control", "no-store").json({
                    success: true,
                    provider: "zerodha",
                    loggedIn: false,
                    message: "Scoped session cleared."
                });
            } catch (error) {
                console.error("[ZERODHA LOGOUT]", error?.message || error);
                const statusCode = Number(error?.httpStatus || 403);
                return res.set("Cache-Control", "no-store").status(
                    statusCode >= 400 && statusCode <= 599 ? statusCode : 403
                ).json({
                    success: false,
                    provider: "zerodha",
                    message: "Unable to clear the authenticated Zerodha session."
                });
            }
        })
    );
'@

    $tokenText = [regex]::Replace(
        $tokenText,
        $logoutPattern,
        [System.Text.RegularExpressions.MatchEvaluator]{
            param($match)
            return $newLogout.TrimEnd()
        },
        1
    )

    $oldRegistration = 'registerTokenRoutes(app, authRoutes.requireAuth);'
    $newRegistration = 'registerTokenRoutes(app, authRoutes.requireAuth, feedManager);'

    if ($indexText.Contains($newRegistration)) {
        throw "Patch already applied in server/index.js; refusing duplicate registration."
    }
    if ([regex]::Matches($indexText, [regex]::Escape($oldRegistration)).Count -ne 1) {
        throw "Expected exactly one original registerTokenRoutes call; source mismatch."
    }
    if (-not $indexText.Contains('import feedManager from "./feeds/FeedManager.js";')) {
        throw "Expected shared FeedManager import not found; refusing to create another instance."
    }
    $indexText = $indexText.Replace($oldRegistration, $newRegistration)

    $tokenTemp = "$tokenPath.ajtmp"
    $indexTemp = "$indexPath.ajtmp"
    [System.IO.File]::WriteAllText($tokenTemp, $tokenText.Replace("`n", $tokenNewline), [System.Text.UTF8Encoding]::new($false))
    [System.IO.File]::WriteAllText($indexTemp, $indexText.Replace("`n", $indexNewline), [System.Text.UTF8Encoding]::new($false))

    Move-Item -LiteralPath $tokenTemp -Destination $tokenPath -Force
    Move-Item -LiteralPath $indexTemp -Destination $indexPath -Force

    Write-Host "`nPatch applied to:" -ForegroundColor Green
    Write-Host "  server\zerodha\token.js"
    Write-Host "  server\index.js"
    Write-Host "Backup saved at: $backupDirectory" -ForegroundColor Cyan

    if (-not $SkipBuild) {
        Write-Host "`nRunning npm run build..." -ForegroundColor Cyan
        Push-Location $ProjectRoot
        try {
            & npm run build
            if ($LASTEXITCODE -ne 0) {
                throw "npm run build failed with exit code $LASTEXITCODE."
            }
        }
        finally {
            Pop-Location
        }
        Write-Host "`nBuild passed. No server restart was performed." -ForegroundColor Green
    }
    else {
        Write-Host "`nBuild skipped by request. No server restart was performed." -ForegroundColor Yellow
    }

    Write-Host "`nRollback command if needed:" -ForegroundColor Yellow
    Write-Host "  pwsh -ExecutionPolicy Bypass -File `"$PSScriptRoot\Rollback-Zerodha-Logout-Feed-Cleanup.ps1`" -BackupDirectory `"$backupDirectory`""
}
catch {
    Write-Host "`nPATCH FAILED: $($_.Exception.Message)" -ForegroundColor Red
    Write-Host "Restoring both original files from the timestamped backup..." -ForegroundColor Yellow
    try {
        Restore-OriginalFiles
        Write-Host "Automatic rollback completed." -ForegroundColor Green
    }
    catch {
        Write-Host "AUTOMATIC ROLLBACK FAILED: $($_.Exception.Message)" -ForegroundColor Red
        Write-Host "Manual backup directory: $backupDirectory" -ForegroundColor Yellow
    }
    throw
}
finally {
    foreach ($temp in @("$tokenPath.ajtmp", "$indexPath.ajtmp")) {
        if (Test-Path -LiteralPath $temp) {
            Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue
        }
    }
}

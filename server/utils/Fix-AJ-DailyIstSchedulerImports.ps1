<#
Fix-AJ-DailyIstSchedulerImports.ps1

Finds every relative import / dynamic import / require of dailyIstScheduler(.js)
under C:\AI-Institutional\server and repoints it to
C:\AI-Institutional\server\utils\dailyIstScheduler.js

  Default = DRY RUN (lists file, line, OLD path, NEW path; changes nothing)
  -Apply  = backs up each changed file under C:\AI-Institutional\backups\import-path-fix\<timestamp>\
            and rewrites ONLY the path text inside the quotes.

File encoding (UTF-8 with/without BOM) and line endings (CRLF/LF) are preserved.
Files that are not valid UTF-8 are skipped with a warning.
#>
param(
    [switch]$Apply
)

$ErrorActionPreference = 'Stop'
$Root       = 'C:\AI-Institutional'
$ServerDir  = Join-Path $Root 'server'
$Target     = Join-Path $ServerDir 'utils\dailyIstScheduler.js'
$Stamp      = Get-Date -Format 'yyyyMMdd-HHmmss'
$BackupRoot = Join-Path $Root ('backups\import-path-fix\' + $Stamp)
$Pattern    = '(?<q>["''])(?<p>\.{1,2}/[^"''\r\n]*?dailyIstScheduler(?:\.js)?)\k<q>'
$Strict     = New-Object System.Text.UTF8Encoding($false, $true)

function Read-Utf8Text([string]$Path) {
    $bytes  = [System.IO.File]::ReadAllBytes($Path)
    $bom    = ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF)
    $offset = if ($bom) { 3 } else { 0 }
    try { $text = $Strict.GetString($bytes, $offset, $bytes.Length - $offset) } catch { return $null }
    [pscustomobject]@{ Text = $text; Bom = $bom }
}

function Write-Utf8Text([string]$Path, [string]$Text, [bool]$Bom) {
    [System.IO.File]::WriteAllText($Path, $Text, (New-Object System.Text.UTF8Encoding($Bom)))
}

function Backup-File([string]$Path) {
    $rel  = $Path.Substring($Root.Length).TrimStart('\')
    $dest = Join-Path $BackupRoot $rel
    New-Item -ItemType Directory -Path (Split-Path $dest -Parent) -Force | Out-Null
    Copy-Item -LiteralPath $Path -Destination $dest -Force
}

if (-not (Test-Path -LiteralPath $Target)) { throw ('Target not found: ' + $Target) }
$TargetFull = (Resolve-Path -LiteralPath $Target).Path

Write-Host ('Mode  : ' + $(if ($Apply) { 'APPLY' } else { 'DRY RUN (add -Apply to change files)' })) -ForegroundColor Magenta
Write-Host ('Target: ' + $TargetFull)

# Other copies of the scheduler (reported only, never touched)
$dups = Get-ChildItem -Path $ServerDir -Recurse -File -Filter 'dailyIstScheduler.js' -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch '\\(node_modules|\.git)\\' -and $_.FullName -ne $TargetFull }
foreach ($d in $dups) {
    Write-Host ('Other copy found (not touched): ' + $d.FullName) -ForegroundColor Yellow
}

$files = Get-ChildItem -Path $ServerDir -Recurse -File -Include *.js, *.mjs, *.cjs, *.ts -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -notmatch '\\(node_modules|\.git|dist|build)\\' -and $_.FullName -ne $TargetFull }

$changed = 0
$already = 0
$manual  = 0

foreach ($f in $files) {
    $display = $f.FullName.Substring($Root.Length).TrimStart('\')
    $r = Read-Utf8Text $f.FullName
    if ($null -eq $r) { Write-Host ('WARN not valid UTF-8, skipped: ' + $display) -ForegroundColor Yellow; continue }
    if ($r.Text -notmatch 'dailyIstScheduler') { continue }

    $dir   = $f.DirectoryName
    $edits = @()
    $ok    = 0

    foreach ($m in [regex]::Matches($r.Text, $Pattern)) {
        $g        = $m.Groups['p']
        $old      = $g.Value
        $resolved = [System.IO.Path]::GetFullPath((Join-Path $dir $old))
        if ($resolved -notmatch '\.js$') { $resolved += '.js' }
        if ($resolved -ieq $TargetFull) { $ok++; continue }

        $new = [System.IO.Path]::GetRelativePath($dir, $TargetFull).Replace('\', '/')
        if (-not $new.StartsWith('.')) { $new = './' + $new }
        $line = ($r.Text.Substring(0, $m.Index) -split "`n").Count
        $edits += [pscustomobject]@{ Index = $g.Index; Length = $g.Length; Old = $old; New = $new; Line = $line }
    }

    if ($edits.Count -eq 0) {
        if ($ok -gt 0) {
            $already++
            Write-Host ('OK (already points to server\utils): ' + $display) -ForegroundColor DarkGray
        } else {
            $manual++
            Write-Host ('CHECK MANUALLY (mentions dailyIstScheduler, no relative import matched): ' + $display) -ForegroundColor Yellow
            Select-String -LiteralPath $f.FullName -Pattern 'dailyIstScheduler' |
                ForEach-Object { Write-Host ('    line {0}: {1}' -f $_.LineNumber, $_.Line.Trim()) }
        }
        continue
    }

    Write-Host ''
    Write-Host $display -ForegroundColor Cyan
    foreach ($e in $edits) {
        Write-Host ('  line {0}' -f $e.Line)
        Write-Host ('    OLD: ' + $e.Old)
        Write-Host ('    NEW: ' + $e.New) -ForegroundColor Green
    }

    if ($Apply) {
        $newText = $r.Text
        foreach ($e in ($edits | Sort-Object Index -Descending)) {
            $newText = $newText.Remove($e.Index, $e.Length).Insert($e.Index, $e.New)
        }
        Backup-File $f.FullName
        Write-Utf8Text $f.FullName $newText $r.Bom
        Write-Host '  -> updated (backup saved)' -ForegroundColor Green
    }
    $changed++
}

# Stale header comment inside the scheduler file itself
$t = Read-Utf8Text $TargetFull
$oldHdr = 'server/brokerexecution/dailyIstScheduler.js'
$newHdr = 'server/utils/dailyIstScheduler.js'
if ($null -ne $t -and $t.Text.Contains($oldHdr)) {
    Write-Host ''
    Write-Host 'server\utils\dailyIstScheduler.js header comment:' -ForegroundColor Cyan
    Write-Host ('    OLD: ' + $oldHdr)
    Write-Host ('    NEW: ' + $newHdr) -ForegroundColor Green
    if ($Apply) {
        Backup-File $TargetFull
        Write-Utf8Text $TargetFull ($t.Text.Replace($oldHdr, $newHdr)) $t.Bom
        Write-Host '  -> updated (backup saved)' -ForegroundColor Green
    }
}

Write-Host ''
Write-Host ('Files to change/changed: {0} | already correct: {1} | check manually: {2}' -f $changed, $already, $manual) -ForegroundColor Magenta
if ($Apply -and $changed -gt 0) { Write-Host ('Backups: ' + $BackupRoot) }
if (-not $Apply) { Write-Host 'DRY RUN - nothing was changed.' }

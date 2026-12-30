
$ErrorActionPreference = "Stop"
$root = "C:\AI-Institutional"

function Show-Range {
    param(
        [string]$File,
        [int]$Start,
        [int]$End,
        [string]$Title
    )

    Write-Host "`n========================================" -ForegroundColor Cyan
    Write-Host $Title -ForegroundColor Cyan
    Write-Host "========================================"

    $lines = @(Get-Content -LiteralPath $File)
    $first = [Math]::Max(1, $Start)
    $last = [Math]::Min($End, $lines.Count)

    for ($n = $first; $n -le $last; $n++) {
        Write-Host ("{0,5}: {1}" -f $n, $lines[$n - 1])
    }
}

$win = "$root\Deployment_Kit_v1.1\Run-AJ-Production-Win-Deploy.py"
$linux = "$root\Deployment_Kit_v1.1\Run-AJ-Production-Linux-Deploy.py"

# 1. Windows syntax error context
Show-Range -File $win -Start 6625 -End 6680 -Title "WINDOWS SYNTAX ERROR — LINE 6656"

# 2. Windows inventory function and obsolete code
Show-Range -File $win -Start 4420 -End 4505 -Title "WINDOWS SOURCE INVENTORY"

# 3. Linux inventory function and obsolete code
Show-Range -File $linux -Start 3710 -End 3795 -Title "LINUX SOURCE INVENTORY"

# 4. Linux build argument initialization and launch
Show-Range -File $linux -Start 5135 -End 5210 -Title "LINUX BUILD FLOW"

# 5. Find every assignment and use of args in the Linux deployment section
Write-Host "`n========================================"
Write-Host "LINUX ARGS REFERENCES"
Write-Host "========================================"

Select-String -LiteralPath $linux -Pattern '\bargs\s*=|\*args\b' |
    ForEach-Object {
        Write-Host ("Line {0}: {1}" -f $_.LineNumber, $_.Line.Trim())
    }

Write-Host "`nINSPECTION COMPLETE — NO FILES MODIFIED." -ForegroundColor Green

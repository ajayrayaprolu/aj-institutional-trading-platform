$ErrorActionPreference = "Continue"

$root = "C:\AI-Institutional"
$files = @(
    @{
        Name = "WINDOWS"
        Path = "$root\Deployment_Kit_v1.1\Run-AJ-Production-Win-Deploy.py"
    },
    @{
        Name = "LINUX"
        Path = "$root\Deployment_Kit_v1.1\Run-AJ-Production-Linux-Deploy.py"
    }
)

foreach ($file in $files) {
    Write-Host ""
    Write-Host "========================================"
    Write-Host "$($file.Name) SCRIPT AUDIT"
    Write-Host "========================================"

    if (!(Test-Path -LiteralPath $file.Path)) {
        Write-Host "FILE NOT FOUND: $($file.Path)"
        continue
    }

    $lines = @(Get-Content -LiteralPath $file.Path)

    Write-Host "`n--- Relevant patterns ---"

    $patterns = @(
        'ps\s*=\s*shutil\.which\("pwsh\.exe"\)',
        '^def _source_code_inventory\(',
        'Read candidate source files once',
        '\.ajalgohomes-deploy-work-',
        'build_args\s*=',
        '\[ps,\s*\*build_args\]',
        '\[ps,\s*\*args\]',
        '_windows_apply_staged_build_compatibility\(source\)',
        'APPLICATION DEPENDENCY INSTALLATION',
        'windows-build\.exit',
        'subprocess\.Popen'
    )

    foreach ($pattern in $patterns) {
        $found = @(Select-String -LiteralPath $file.Path -Pattern $pattern)
        Write-Host "`nPATTERN: $pattern"
        Write-Host "COUNT: $($found.Count)"

        foreach ($match in $found) {
            Write-Host ("Line {0}: {1}" -f $match.LineNumber, $match.Line.Trim())
        }
    }

    if ($file.Name -eq "WINDOWS") {
        $marker = Select-String -LiteralPath $file.Path `
            -SimpleMatch 'APPLICATION DEPENDENCY INSTALLATION' |
            Select-Object -First 1

        if ($marker) {
            Write-Host "`n--- WINDOWS BUILD BLOCK ---"

            $start = [Math]::Max(0, $marker.LineNumber - 20)
            $end = [Math]::Min($lines.Count - 1, $marker.LineNumber + 65)

            for ($i = $start; $i -le $end; $i++) {
                Write-Host ("{0,5}: {1}" -f ($i + 1), $lines[$i])
            }
        }
    }

    Write-Host "`n--- Python syntax ---"

    $python = Get-Command python -ErrorAction SilentlyContinue

    if ($python) {
        & $python.Source -c "import ast,pathlib,sys; ast.parse(pathlib.Path(sys.argv[1]).read_text(encoding='utf-8-sig')); print('PASS: syntax valid')" $file.Path
    }
    else {
        Write-Host "Python command not found; syntax check skipped."
    }
}

Write-Host ""
Write-Host "AUDIT FINISHED. NO FILES WERE MODIFIED."

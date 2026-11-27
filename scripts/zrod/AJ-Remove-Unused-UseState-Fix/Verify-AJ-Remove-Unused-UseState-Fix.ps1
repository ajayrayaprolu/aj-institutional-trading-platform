$ErrorActionPreference='Stop'
$file=Join-Path (Get-Location).Path 'src\components\ChartSettingsPanel.tsx'
$s=[IO.File]::ReadAllText($file)
if($s.Contains('import { useState } from "react";')){throw 'FAIL unused useState import still present'}
if($s.Contains('useState(')){throw 'FAIL useState reference exists without import; inspect file'}
Write-Host 'PASS unused useState import removed; no useState references remain.' -ForegroundColor Green

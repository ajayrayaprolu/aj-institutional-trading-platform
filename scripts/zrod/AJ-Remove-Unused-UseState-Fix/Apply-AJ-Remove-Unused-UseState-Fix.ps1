[CmdletBinding(SupportsShouldProcess=$true, ConfirmImpact='High')]
param()
$ErrorActionPreference='Stop'
$root=(Get-Location).Path
$file=Join-Path $root 'src\components\ChartSettingsPanel.tsx'
if(!(Test-Path $file)){throw 'ChartSettingsPanel.tsx not found. Run from C:\AI-Institutional.'}
$original=[IO.File]::ReadAllText($file)
$normalized=$original -replace "`r`n","`n"
$line='import { useState } from "react";'
if(!$normalized.Contains($line)){throw 'Expected unused useState import was not found. No files changed.'}
if(([regex]::Matches($normalized,[regex]::Escape($line))).Count -ne 1){throw 'Import anchor is not unique. No files changed.'}
if($normalized.Contains('useState(')){throw 'useState is still referenced; refusing to remove its import.'}
$updated=$normalized.Replace($line + "`n",'')
if($updated -eq $normalized){throw 'No change generated. No files changed.'}
$stamp=Get-Date -Format 'yyyyMMdd-HHmmss'
$backup=Join-Path $root ".patch-backups\AJ-Remove-Unused-UseState-$stamp"
if($PSCmdlet.ShouldProcess($file,'Back up ChartSettingsPanel.tsx and remove unused useState import')){
 New-Item -ItemType Directory -Path $backup -Force|Out-Null
 Copy-Item $file (Join-Path $backup 'ChartSettingsPanel.tsx')
 Set-Content (Join-Path $backup 'backup-manifest.txt') @("Created=$stamp","File=$file","Change=Removed unused React useState import only")
 [IO.File]::WriteAllText($file,($updated -replace "`n","`r`n"),[Text.UTF8Encoding]::new($false))
 Write-Host "FIX APPLIED. Backup: $backup" -ForegroundColor Green
}

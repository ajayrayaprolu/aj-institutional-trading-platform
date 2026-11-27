<#
.SYNOPSIS
  Creates a new auto-registered indicator file in src\indicators.

.EXAMPLE
  .\scripts\New-Indicator.ps1 MyIndicator Trend
  .\scripts\New-Indicator.ps1 "Opening Range" Custom overlay
  .\scripts\New-Indicator.ps1 -Name MyOscillator -Category Momentum -Pane separate

  The file is picked up automatically (Vite import.meta.glob): save it and
  it appears in the indicator list. No manual registration.
#>
param(
    [Parameter(Mandatory = $true, Position = 0)][string]$Name,
    [Parameter(Position = 1)][ValidateSet("Trend", "Momentum", "Volatility", "Volume", "Custom")][string]$Category = "Custom",
    [Parameter(Position = 2)][ValidateSet("overlay", "separate")][string]$Pane = "overlay"
)

$ErrorActionPreference = "Stop"

# Find src\indicators: walk up from this script's folder (works from scripts\ or scripts\files\),
# then fall back to the folder you are standing in.
$dir = $null
$probe = $PSScriptRoot
while ($probe) {
    $candidate = Join-Path $probe "src\indicators"
    if (Test-Path $candidate) { $dir = $candidate; break }
    $parent = Split-Path -Parent $probe
    if ($parent -eq $probe) { break }
    $probe = $parent
}
if (-not $dir) {
    $candidate = Join-Path (Get-Location) "src\indicators"
    if (Test-Path $candidate) { $dir = $candidate }
}
if (-not $dir) { throw "Could not find src\indicators. Run this from C:\AI-Institutional." }

$fileName = ($Name -replace "[^A-Za-z0-9]", "")
if ($fileName.Length -eq 0) { throw "Name must contain letters or digits." }
$id   = $fileName.ToUpper()
$path = Join-Path $dir "$fileName.ts"
if (Test-Path $path) { throw "Already exists: $path" }

$template = @'
// File : src/indicators/__FILE__.ts
import type { Candle } from "../types/Candle";
import type { IndicatorMeta, IndicatorParams, IndicatorPlot } from "./_catalog/IndicatorMeta";

export const meta: IndicatorMeta = {
  id: "__ID__",
  name: "__NAME__",
  category: "__CATEGORY__",
  pane: "__PANE__",
  description: "__NAME__ indicator.",
  params: [
    { key: "period", label: "Period", type: "number", default: 14, min: 1, max: 500 }
  ]
};

/** Replace this example (simple moving average of the close) with your logic. */
export function plot(candles: readonly Candle[], params: IndicatorParams): IndicatorPlot {
  const period = Math.max(1, Math.floor(Number(params.period)));
  const data: { time: number; value: number }[] = [];
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) sum -= candles[i - period].close;
    if (i >= period - 1) data.push({ time: candles[i].time, value: sum / period });
  }
  return { series: [{ kind: "line", id: "__ID__-line", data, color: "#38bdf8", lineWidth: 2 }] };
}
'@

$content = $template.Replace("__FILE__", $fileName).Replace("__ID__", $id).Replace("__NAME__", $Name).Replace("__CATEGORY__", $Category).Replace("__PANE__", $Pane)
[System.IO.File]::WriteAllText($path, $content, (New-Object System.Text.UTF8Encoding($false)))
Write-Host "Created $path" -ForegroundColor Green
Write-Host "Id: $id  Category: $Category  Pane: $Pane"
Write-Host "Save and it shows up in the indicator list (dev server hot-reloads; for a build run npm run build)."

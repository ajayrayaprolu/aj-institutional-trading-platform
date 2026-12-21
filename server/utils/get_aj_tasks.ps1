$tasks = Get-ScheduledTask | Where-Object { $_.TaskName -like 'AJ*' -or $_.TaskName -like 'aj*' -or $_.TaskName -like '*Log*' -or $_.TaskName -like '*Clean*' -or $_.TaskName -like '*SQLite*' -or $_.TaskName -like '*Sync*' -or $_.TaskName -like '*Broker*' }

$tasks | ForEach-Object {
    Write-Host "=== $($_.TaskName) ==="
    Write-Host "Path: $($_.TaskPath)"
    Write-Host "Triggers:"
    $_.Triggers | ForEach-Object {
        Write-Host "  Type: $($_.TriggerType)"
        if ($_.TriggerType -eq 'Daily') { Write-Host "    StartBoundary: $($_.StartBoundary)" }
        if ($_.TriggerType -eq 'Weekly') { Write-Host "    StartBoundary: $($_.StartBoundary)" }
        if ($_.TriggerType -eq 'Month') { Write-Host "    StartBoundary: $($_.StartBoundary)" }
        if ($_.TriggerType -eq 'OnLogon') { Write-Host "    StartBoundary: $($_.StartBoundary)" }
    }
    Write-Host "Actions:"
    $_.Actions | ForEach-Object {
        Write-Host "  Executeable: $($_.Executeable)"
        Write-Host "  Arguments: $($_.Arguments)"
    }
    Write-Host ""
}
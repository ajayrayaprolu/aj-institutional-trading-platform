$inputString = @"
2
Y
https://example.com
admin@example.com
TestPass123
TestPass123
"@

$inputString | powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\AI-Institutional\test_deploy_direct.ps1"
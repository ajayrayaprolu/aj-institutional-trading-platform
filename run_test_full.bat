@echo off
echo 2
echo Y
echo https://example.com
echo admin@example.com
echo TestPass123
echo TestPass123
) | powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\AI-Institutional\test_deploy_direct.ps1"
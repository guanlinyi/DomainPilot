@echo off
cd /d "%~dp0"
echo DomainPilot Flow     http://127.0.0.1:8791/
if exist "..\runtime\node.exe" (
  "..\runtime\node.exe" server.mjs
) else (
  node server.mjs
)
pause

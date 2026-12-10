@echo off
rem Dayline 常驻服务：双击这个文件就能在后台启动，关掉窗口也不会停
cd /d "%~dp0"
start "" /min "C:\Program Files\nodejs\node.exe" src\server\index.ts --prod
echo Dayline 已在后台启动：http://localhost:5178
timeout /t 2 >nul

@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "NODE=C:\Program Files\nodejs\node.exe"
if not exist "%NODE%" set "NODE=node"

echo ============================================
echo   Dayline 启动器
echo ============================================

set "APP_PORT="
for /f %%P in ('node --env-file-if-exists=.env -p "Number(process.env.PORT ?? 5178)" 2^>nul') do set "APP_PORT=%%P"
if not defined APP_PORT goto :fail
if "%APP_PORT%"=="NaN" goto :fail
set "PORT=%APP_PORT%"
rem ---- 1. 已经在跑就直接开浏览器 ----
netstat -ano | findstr /C:"127.0.0.1:%PORT% " /C:"0.0.0.0:%PORT% " | findstr /C:"LISTENING" >nul 2>&1
if not errorlevel 1 (
  echo [i] 服务已经在运行，直接打开页面
  start "" http://localhost:%PORT%
  goto :done
)

rem ---- 2. 检查依赖与构建产物 ----
if not exist "node_modules" (
  echo [!] 没装依赖，先跑 npm install
  goto :fail
)
if not exist "dist\index.html" (
  echo [!] 缺少 dist，先构建一次...
  call npm run build
  if errorlevel 1 (
    echo [x] 构建失败
    goto :fail
  )
)

rem ---- 3. 后台启动，日志写文件 ----
if not exist "data" mkdir "data"
echo [i] 正在后台启动服务...
start "" /min cmd /c ""%NODE%" --env-file-if-exists=.env src\server\index.ts --prod >> "data\server.log" 2>&1"

rem ---- 4. 等它起来（最多 15 秒）----
set /a tries=0
:wait
ping -n 2 127.0.0.1 >nul
netstat -ano | findstr /C:"127.0.0.1:%PORT% " /C:"0.0.0.0:%PORT% " | findstr /C:"LISTENING" >nul 2>&1
if not errorlevel 1 goto :ok
set /a tries+=1
if %tries% lss 15 goto :wait

echo [x] 15 秒内没起来，最近日志：
echo --------------------------------------------
powershell -NoProfile -Command "Get-Content 'data\server.log' -Tail 20 -ErrorAction SilentlyContinue"
echo --------------------------------------------
goto :fail

:ok
echo [OK] 起来了：http://localhost:%PORT%
start "" http://localhost:%PORT%
goto :done

:fail
echo.
echo 排查顺序：
echo   1. node 在不在：node -v
echo   2. 依赖装了没：npm install
echo   3. 端口被占：netstat -ano ^| findstr %PORT%
echo   4. 日志：data\server.log
echo.
pause
exit /b 1

:done
ping -n 3 127.0.0.1 >nul
endlocal

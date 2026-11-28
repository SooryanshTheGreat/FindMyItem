@echo off
setlocal EnableExtensions EnableDelayedExpansion
title FindMyItem - Full Stack Launcher
cd /d "%~dp0"

set "DRY="
if /i "%~1"=="--dry-run" set "DRY=1"

echo ============================================================
echo   FindMyItem - starting web app + API server
echo ============================================================
echo.

rem --- 1. Prerequisites -------------------------------------------------
where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js is not on PATH. Install Node 20+ and retry.
  goto :fail
)
where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm is not on PATH. Install Node.js with npm and retry.
  goto :fail
)
for /f "delims=" %%v in ('node -v') do echo Node version: %%v

rem --- 2. Dependencies ---------------------------------------------------
if not exist "node_modules" (
  echo.
  echo node_modules not found - running npm install...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    goto :fail
  )
)

rem --- 3. Environment ----------------------------------------------------
set "ENVFILE=.env.local"
if not exist "%ENVFILE%" (
  echo.
  echo [WARN] %ENVFILE% not found.
  echo        The API server reads %ENVFILE% and cannot start without it.
  echo        Copy .env.example to %ENVFILE% and fill in:
  echo          SUPABASE_URL=...
  echo          SUPABASE_ANON_KEY=...
  echo          SUPABASE_SERVICE_ROLE_KEY=...
  echo          HANDOVER_OTP_PEPPER=...    at least 32 characters
  echo        Without it only the web app starts, in demo mode.
  echo.
  set "API_OK=0"
) else (
  set "API_OK=1"
  for %%k in (SUPABASE_URL SUPABASE_ANON_KEY SUPABASE_SERVICE_ROLE_KEY HANDOVER_OTP_PEPPER) do (
    findstr /b /c:"%%k=" "%ENVFILE%" >nul 2>&1
    if errorlevel 1 (
      echo [WARN] %ENVFILE% is missing %%k - the API server may exit.
      set "API_OK=0"
    )
  )
)

rem --- 4. Launch --------------------------------------------------------
echo.
if "%API_OK%"=="1" (
  echo Starting API server on http://localhost:3001 ...
  if defined DRY (
    echo   [dry-run] start "FindMyItem API 3001" cmd /k npm run dev:server
  ) else (
    start "FindMyItem API 3001" cmd /k npm run dev:server
  )
) else (
  echo Skipping API server - see environment warning above.
)

echo Starting Vite dev server on http://localhost:5173 ...
if defined DRY (
  echo   [dry-run] start "FindMyItem Web 5173" cmd /k npm run dev
) else (
  start "FindMyItem Web 5173" cmd /k npm run dev
)

echo.
echo ------------------------------------------------------------
echo   Web app : http://localhost:5173
if "%API_OK%"=="1" echo   API     : http://localhost:3001/api/health
echo.
echo   Each server runs in its own window - press Ctrl+C there
echo   or close the window to stop it.
echo   If VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY are unset in
echo   .env, the web app runs in demo mode with in-memory data.
echo ------------------------------------------------------------
if defined DRY echo   dry-run only - nothing was launched.
echo.
if not defined DRY pause
exit /b 0

:fail
echo.
pause
exit /b 1

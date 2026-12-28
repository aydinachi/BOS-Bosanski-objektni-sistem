@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo =====================================================
echo   BOS Studio — Lokalni IDE (Windows)
echo =====================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [GRESKA] Node.js nije pronadjen u PATH-u.
    echo Instalirajte Node.js 20+ (https://nodejs.org ili: winget install OpenJS.NodeJS.LTS)
    echo zatim ponovo pokrenite pokreni-ide.bat.
    pause
    exit /b 1
)

where g++ >nul 2>&1
if errorlevel 1 (
    echo [GRESKA] C++ kompajler g++ nije pronadjen u PATH-u.
    echo Instalirajte MinGW/WinLibs u PowerShell-u:
    echo   winget install BrechtSanders.WinLibs.POSIX.UCRT
    echo zatim zatvorite i ponovo otvorite terminal i pokrenite pokreni-ide.bat.
    pause
    exit /b 1
)

if not exist "bin\bos.exe" (
    echo [1/3] Gradnja BOS C++17 kompajlera i pokretanje testova...
    call build.bat test
    if errorlevel 1 (
        echo [GRESKA] Gradnja kompajlera nije uspjela.
        pause
        exit /b 1
    )
) else if not exist "bin\bos_tests.exe" (
    echo [1/3] Gradnja BOS testnog paketa...
    call build.bat test
    if errorlevel 1 (
        echo [GRESKA] Gradnja testnog paketa nije uspjela.
        pause
        exit /b 1
    )
) else (
    echo [1/3] BOS kompajler je spreman (bin\bos.exe).
)

if not exist "node_modules" (
    echo [2/3] Instalacija npm paketa (samo pri prvom pokretanju)...
    call npm install
    if errorlevel 1 (
        echo [GRESKA] npm install nije uspio.
        pause
        exit /b 1
    )
) else (
    echo [2/3] npm paketi su spremni.
)

echo [3/3] Pokretanje BOS Studio lokalnog IDE-a na http://localhost:3000 ...
echo       Za zaustavljanje servera pritisnite Ctrl+C.
echo.

start "" /b cmd /c "ping -n 4 127.0.0.1 >nul && start http://localhost:3000"
call npm run dev
if errorlevel 1 (
    echo.
    echo [GRESKA] BOS Studio server se neocekivano zaustavio.
    pause
    exit /b 1
)

@echo off
chcp 65001 >nul
setlocal
if not exist bin mkdir bin

set SRCS=compiler\diagnostics\diagnostic.cpp compiler\lexer\token.cpp compiler\lexer\lexer.cpp compiler\types\type.cpp compiler\ast\ast_printer.cpp compiler\parser\parser.cpp compiler\modules\module_loader.cpp compiler\semantic\symbol_table.cpp compiler\semantic\analyzer.cpp compiler\ir\ir.cpp compiler\ir\ir_generator.cpp compiler\runtime\bigint.cpp compiler\runtime\value.cpp compiler\runtime\stdlib.cpp compiler\backend\bytecode_format.cpp compiler\backend\vm.cpp

echo Gradnja BOS kompajlera (bin\bos.exe)...
g++ -std=c++17 -O2 -Icompiler %SRCS% compiler\cli\main.cpp -o bin\bos.exe
if errorlevel 1 (
    echo.
    echo [GRESKA] Kompilacija nije uspjela. Provjerite da li je g++ instaliran i dodan u PATH.
    exit /b 1
)

if "%1"=="test" (
    echo Gradnja i pokretanje testova (bin\bos_tests.exe)...
    g++ -std=c++17 -O2 -Icompiler %SRCS% tests\test_runner.cpp -o bin\bos_tests.exe
    if errorlevel 1 exit /b 1
    bin\bos_tests.exe
    exit /b %errorlevel%
)

echo.
echo [OK] Kompajler je spreman: bin\bos.exe
echo Primjer pokretanja:
echo   bin\bos.exe pokreni examples\dobrodosli.bos
echo Za testove pokrenite:
echo   build.bat test

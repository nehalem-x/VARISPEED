@echo off
rem Abre o VARISPEED sem usar VBScript, que o Windows esta retirando.
setlocal
cd /d "%~dp0"
if not exist "launcher.py" (
  echo Extraia o ZIP inteiro para uma pasta antes de abrir o VARISPEED.
  pause
  exit /b 1
)
if exist "runtime\python\pythonw.exe" (
  start "" "runtime\python\pythonw.exe" "launcher.py"
  exit /b 0
)
py -3 -c "import sys; raise SystemExit(sys.version_info < (3, 11))" >nul 2>nul
if not errorlevel 1 (
  start "" pyw -3 "launcher.py"
  exit /b 0
)
python -c "import sys; raise SystemExit(sys.version_info < (3, 11))" >nul 2>nul
if not errorlevel 1 (
  start "" pythonw "launcher.py"
  exit /b 0
)
echo Python 3.11 ou mais novo nao foi encontrado.
echo Esta pasta tem so o codigo. Instale o Python em python.org e abra de novo.
pause
exit /b 1

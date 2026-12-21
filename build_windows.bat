@echo off
echo Instalando PyInstaller...
pip install pyinstaller
echo Compilando HTML-Launcher-PC.exe...
pyinstaller --onefile --noconsole --clean --name HTML-Launcher-PC main.py
echo.
echo Listo! El archivo quedo en: dist\HTML-Launcher-PC.exe
pause

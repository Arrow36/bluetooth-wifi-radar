@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Windows Wireless Radar - Install

py -3 --version >nul 2>nul
if errorlevel 1 (
  echo [ERROR] 没有找到 Python 3。
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" py -3 -m venv .venv
".venv\Scripts\python.exe" -m pip install -r requirements-ble.txt
if errorlevel 1 (
  echo [ERROR] 依赖安装失败。
  pause
  exit /b 1
)

echo [OK] 安装完成。现在可以运行“启动BLE扫描器.cmd”。
pause
endlocal

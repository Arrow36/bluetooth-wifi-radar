@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Windows Wireless Radar - Local Scanner

if not exist ".venv\Scripts\python.exe" (
  echo [ERROR] 尚未安装本地 Python 依赖。
  echo 请先运行“安装BLE扫描器.cmd”。
  pause
  exit /b 1
)

echo [INFO] 本地无线扫描接口：http://127.0.0.1:8765
echo [INFO] Wi-Fi 若提示访问被拒绝，请关闭后右键以管理员身份重新运行本脚本。
echo [INFO] 请保持此窗口开启。
".venv\Scripts\python.exe" ble_scanner.py
pause
endlocal

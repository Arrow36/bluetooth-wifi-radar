# Bluetooth Wi-Fi Radar

一款隐私优先的 Windows 本地无线信号可视化工具。它通过本机 Python 扫描器汇总附近的 Bluetooth LE 广播、经典蓝牙/已配对设备和 Wi-Fi 接入点，再在浏览器中以雷达与信息卡片呈现。

![Bluetooth Wi-Fi Radar 雷达视图](docs/radar-overview.png)

> 当前项目面向 Windows 10/11。扫描结果只在本机 `127.0.0.1` 接口与浏览器之间传递。

## 功能

- 在雷达图中展示蓝牙与 Wi-Fi 信号强度，支持稳定避让、扫描线显隐、选择与星标。
- 查看 BLE 广播数据结构、ADV/SCAN_RSP 元数据、服务 UUID、厂商数据和原始字节。
- 枚举 Windows 已配对与当前可发现的蓝牙设备，并读取系统公开的型号、类别、连接状态与服务信息。
- 主动扫描 Wi-Fi BSS，展示 SSID/BSSID、频段、频道、RSSI、标准、安全方式、Beacon/Probe Response 信息元素及本地 OUI 厂商识别。
- 支持 Wi-Fi 2.4 GHz / 5 GHz 筛选；空 SSID 会显示为“隐藏网络”。

## 运行要求

- Windows 10 或 Windows 11
- Python 3
- Node.js 22.13 或更高版本
- pnpm
- 可用的蓝牙和/或 Wi-Fi 网卡

Wi-Fi 列表访问受 Windows 位置隐私策略控制。请在“设置 → 隐私和安全性 → 位置”中允许桌面应用访问位置；若系统仍返回“访问被拒绝”，请右键以管理员身份运行扫描器。

## 本地启动

### 1. 安装并启动 Windows 扫描器

双击：

```text
安装BLE扫描器.cmd
启动BLE扫描器.cmd
```

也可以在 PowerShell 中手动执行：

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements-ble.txt
.\.venv\Scripts\python.exe ble_scanner.py
```

扫描器只监听 `http://127.0.0.1:8765`。需要完整 Wi-Fi 扫描权限时，请以管理员身份启动最后一条命令或启动脚本。

### 2. 启动网页

打开另一个终端：

```powershell
pnpm install --frozen-lockfile
pnpm dev
```

访问终端显示的本地地址（通常为 `http://localhost:3000`）。

## 验证

```powershell
pnpm lint
pnpm exec tsc --noEmit
pnpm build
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
.\.venv\Scripts\python.exe -m pip check
```

## 隐私与限制

- 所有硬件扫描均由 Windows 本机 Python 进程完成，API 仅绑定回环地址。
- 工具只读取 Windows 与网卡驱动公开的数据，不连接设备、不写入设备，也不会模拟 BLE 广播。
- RSSI 只能近似表示接收强度，不能作为精确物理距离。
- Windows/驱动可能合并 ADV 与 SCAN_RSP，也不会提供包含 802.11 MAC 头与 FCS 的完整原始 Wi-Fi 帧。
- 隐藏网络能否出现取决于网卡驱动是否把相应 BSS 条目交给 Windows。

## 项目结构

```text
app/                    浏览器界面
lib/                    离线蓝牙厂商 ID 数据
ble_scanner.py          FastAPI、本机蓝牙与设备枚举
wifi_native.py          Windows Native Wi-Fi 扫描和 IE 解码
tests/                  Python 解析器回归测试
安装BLE扫描器.cmd       创建 Python 环境并安装依赖
启动BLE扫描器.cmd       启动本地扫描 API
```

## 开源许可

仓库尚未加入许可证。正式公开前请先选择许可证；若希望允许自由使用、修改和再发布，建议采用 MIT License。

## 贡献

欢迎提交 Issue 与 Pull Request。报告问题时请附上 Windows 版本、网卡型号、浏览器控制台错误以及扫描器窗口中的错误信息；请先隐藏 BSSID、蓝牙地址等不希望公开的设备标识。

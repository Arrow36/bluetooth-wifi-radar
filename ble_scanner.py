import asyncio
import locale
import re
import subprocess
import time
from contextlib import asynccontextmanager
from typing import Any

import uvicorn
from bleak import BleakScanner
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from winrt.windows.devices.bluetooth import BluetoothDevice, BluetoothLEDevice
from winrt.windows.devices.enumeration import DeviceInformation, DeviceInformationKind
from winrt.windows.foundation import IPropertyValue

from wifi_native import NativeWifiError, scan_bss_entries


scanner: BleakScanner | None = None
scanner_lock = asyncio.Lock()
devices: dict[str, dict[str, Any]] = {}
windows_devices: dict[str, dict[str, Any]] = {}
wifi_networks: dict[str, dict[str, Any]] = {}
scan_error: str | None = None
wifi_error: str | None = None
enumeration_task: asyncio.Task | None = None
wifi_task: asyncio.Task | None = None

RFCOMM_SERVICE_NAMES = {
    "00001101-0000-1000-8000-00805f9b34fb": "串口服务",
    "00001105-0000-1000-8000-00805f9b34fb": "对象推送",
    "00001106-0000-1000-8000-00805f9b34fb": "文件传输",
    "00001108-0000-1000-8000-00805f9b34fb": "耳机音频网关",
    "0000110a-0000-1000-8000-00805f9b34fb": "音频源",
    "0000110b-0000-1000-8000-00805f9b34fb": "音频接收器",
    "0000110c-0000-1000-8000-00805f9b34fb": "AV 遥控目标",
    "0000110e-0000-1000-8000-00805f9b34fb": "AV 遥控",
    "0000111e-0000-1000-8000-00805f9b34fb": "免提音频网关",
    "0000111f-0000-1000-8000-00805f9b34fb": "免提设备",
}

GATT_SERVICE_NAMES = {
    "00001800-0000-1000-8000-00805f9b34fb": "通用访问",
    "00001801-0000-1000-8000-00805f9b34fb": "通用属性",
    "0000180a-0000-1000-8000-00805f9b34fb": "设备信息",
    "0000180f-0000-1000-8000-00805f9b34fb": "电池服务",
    "00001812-0000-1000-8000-00805f9b34fb": "人机接口设备",
}


def data_view(values: dict[Any, bytes] | None) -> dict[str, str]:
    if not values:
        return {}
    return {str(key): bytes(value).hex().upper() for key, value in values.items()}


def raw_section_view(advertisement: Any) -> list[dict[str, str]]:
    """Expose the AD structures Windows gives Bleak, without claiming a full link-layer PDU."""
    sections: list[dict[str, str]] = []
    try:
        platform_data = getattr(advertisement, "platform_data", ()) or ()
        raw_pair = platform_data[1]
        for source, event_args in (("ADV", getattr(raw_pair, "adv", None)), ("SCAN_RSP", getattr(raw_pair, "scan", None))):
            if event_args is None:
                continue
            win_advertisement = event_args.advertisement
            for section in win_advertisement.data_sections:
                sections.append({
                    "source": source,
                    "type": f"0x{int(section.data_type):02X}",
                    "data": bytes(section.data).hex().upper(),
                })
            for manufacturer in win_advertisement.manufacturer_data:
                company = int(manufacturer.company_id)
                payload = company.to_bytes(2, "little") + bytes(manufacturer.data)
                sections.append({"source": source, "type": "0xFF", "data": payload.hex().upper()})
    except (AttributeError, IndexError, TypeError, ValueError, OSError):
        return []
    unique: list[dict[str, str]] = []
    seen: set[tuple[str, str, str]] = set()
    for section in sections:
        key = (section["source"], section["type"], section["data"])
        if key in seen:
            continue
        seen.add(key)
        unique.append(section)
    return unique


def enum_view(value: Any) -> str | None:
    if value is None:
        return None
    name = getattr(value, "name", None)
    return str(name or value).split(".")[-1]


def winrt_property(properties: Any, name: str, kind: str) -> Any:
    raw = properties.get(name)
    if raw is None or isinstance(raw, (str, bool, int, float)):
        return raw
    try:
        value = IPropertyValue._from(raw)
        if kind == "string":
            return value.get_string()
        if kind == "boolean":
            return value.get_boolean()
        if kind == "integer":
            return value.get_int32()
        if kind == "guid":
            return str(value.get_guid())
        if kind == "strings":
            return list(value.get_string_array())
    except (AttributeError, TypeError, ValueError, OSError, RuntimeError):
        return None
    return None


def winrt_string_list(properties: Any, name: str) -> list[str]:
    """Normalize WinRT properties that drivers expose as either one string or a string array."""
    value = winrt_property(properties, name, "strings")
    if isinstance(value, str):
        return [value] if value else []
    if isinstance(value, (list, tuple)):
        return [str(item) for item in value if item is not None and str(item)]
    return []


def platform_metadata_view(advertisement: Any) -> list[dict[str, Any]]:
    """Return every field exposed by this WinRT received-event binding."""
    result: list[dict[str, Any]] = []
    try:
        platform_data = getattr(advertisement, "platform_data", ()) or ()
        raw_pair = platform_data[1]
    except (AttributeError, IndexError, TypeError):
        return result
    for source, event_args in (("ADV", getattr(raw_pair, "adv", None)), ("SCAN_RSP", getattr(raw_pair, "scan", None))):
        if event_args is None:
            continue
        def read(name: str, default: Any = None) -> Any:
            try:
                return getattr(event_args, name)
            except (AttributeError, OSError, RuntimeError):
                return default

        timestamp = read("timestamp")
        address = read("bluetooth_address")
        result.append({
            "source": source,
            "advertisement_type": enum_view(read("advertisement_type")),
            "bluetooth_address": f"{int(address):012X}" if address is not None else None,
            "bluetooth_address_type": enum_view(read("bluetooth_address_type")),
            "raw_signal_strength_dbm": read("raw_signal_strength_in_dbm"),
            "timestamp": timestamp.isoformat() if timestamp is not None else None,
            "is_anonymous": read("is_anonymous"),
            "is_connectable": read("is_connectable"),
            "is_directed": read("is_directed"),
            "is_scan_response": read("is_scan_response"),
            "is_scannable": read("is_scannable"),
            "transmit_power_dbm": read("transmit_power_level_in_dbm"),
            "primary_phy": enum_view(read("primary_phy")),
            "secondary_phy": enum_view(read("secondary_phy")),
        })
    return result


def on_advertisement(device: Any, advertisement: Any) -> None:
    address = str(getattr(device, "address", "") or getattr(device, "name", "") or "unknown")
    if not address:
        return
    previous = devices.get(address, {})
    devices[address] = {
        "id": address,
        "name": getattr(advertisement, "local_name", None) or getattr(device, "name", None) or previous.get("name") or "未命名设备",
        "rssi": getattr(advertisement, "rssi", None),
        "tx_power": getattr(advertisement, "tx_power", None),
        "service_uuids": list(getattr(advertisement, "service_uuids", None) or []),
        "manufacturer_data": data_view(getattr(advertisement, "manufacturer_data", None)),
        "service_data": data_view(getattr(advertisement, "service_data", None)),
        "raw_sections": raw_section_view(advertisement),
        "platform_metadata": platform_metadata_view(advertisement),
        "last_seen": int(time.time() * 1000),
        "packets": int(previous.get("packets", 0)) + 1,
        "kind": "ble",
    }


async def find_windows_devices(selector: str, kind: str, protocol: str) -> list[dict[str, Any]]:
    properties = [
        "System.Devices.Aep.DeviceAddress", "System.Devices.Aep.IsPaired", "System.Devices.Aep.IsConnected",
        "System.Devices.Aep.IsPresent", "System.Devices.Aep.Manufacturer", "System.Devices.Aep.ModelId",
        "System.Devices.Aep.ModelName", "System.Devices.Aep.Category", "System.Devices.Aep.ProtocolId",
        "System.Devices.Aep.SignalStrength", "System.Devices.Aep.ContainerId",
    ]
    found = await DeviceInformation.find_all_async_with_kind_aqs_filter_and_additional_properties(
        selector, properties, DeviceInformationKind.ASSOCIATION_ENDPOINT
    )
    result: list[dict[str, Any]] = []
    for info in found:
        is_paired = bool(info.pairing.is_paired)
        if kind == "paired" and not is_paired:
            continue
        if kind == "classic" and is_paired:
            continue
        address = winrt_property(info.properties, "System.Devices.Aep.DeviceAddress", "string") or info.id
        is_connected = bool(winrt_property(info.properties, "System.Devices.Aep.IsConnected", "boolean"))
        result.append({
            "id": f"{kind}:{address}", "name": info.name or "未命名设备", "rssi": None, "tx_power": None,
            "service_uuids": [], "manufacturer_data": {}, "service_data": {}, "raw_sections": [], "platform_metadata": [],
            "last_seen": int(time.time() * 1000), "packets": 1, "kind": kind,
            "is_paired": is_paired, "is_connected": bool(is_connected),
            "is_present": bool(winrt_property(info.properties, "System.Devices.Aep.IsPresent", "boolean")),
            "device_information_id": info.id, "bluetooth_protocol": protocol,
            "manufacturer": winrt_property(info.properties, "System.Devices.Aep.Manufacturer", "string"),
            "model_id": winrt_property(info.properties, "System.Devices.Aep.ModelId", "guid"),
            "model_name": winrt_property(info.properties, "System.Devices.Aep.ModelName", "string"),
            "categories": winrt_string_list(info.properties, "System.Devices.Aep.Category"),
            "protocol_id": winrt_property(info.properties, "System.Devices.Aep.ProtocolId", "guid"),
            "signal_strength": (
                lambda value: value if value is not None and value < 0 else None
            )(winrt_property(info.properties, "System.Devices.Aep.SignalStrength", "integer")),
            "container_id": winrt_property(info.properties, "System.Devices.Aep.ContainerId", "guid"),
        })
    return result


async def refresh_windows_devices() -> None:
    global scan_error
    try:
        paired_classic, paired_le = await asyncio.gather(
            find_windows_devices(BluetoothDevice.get_device_selector_from_pairing_state(True), "paired", "classic"),
            find_windows_devices(BluetoothLEDevice.get_device_selector_from_pairing_state(True), "paired", "le"),
        )
        for key in [key for key, item in windows_devices.items() if item.get("kind") == "paired"]:
            del windows_devices[key]
        for item in paired_classic + paired_le:
            windows_devices[item["id"]] = item
        discoverable = await find_windows_devices(BluetoothDevice.get_device_selector_from_pairing_state(False), "classic", "classic")
        for key in [key for key, item in windows_devices.items() if item.get("kind") == "classic"]:
            del windows_devices[key]
        for item in discoverable:
            windows_devices[item["id"]] = item
        if scan_error and scan_error.startswith("Windows 设备枚举："):
            scan_error = None
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        scan_error = f"Windows 设备枚举：{exc}"


async def windows_refresh_loop() -> None:
    while True:
        await refresh_windows_devices()
        await asyncio.sleep(3)


def parse_wifi_networks(output: str) -> dict[str, dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    ssid = ""
    authentication = "未知"
    encryption = "未知"
    current: dict[str, Any] | None = None
    now = int(time.time() * 1000)
    for raw_line in output.splitlines():
        line = raw_line.strip()
        ssid_match = re.match(r"^SSID\s+\d+\s*:\s*(.*)$", line, re.IGNORECASE)
        if ssid_match:
            ssid = ssid_match.group(1).strip() or "隐藏网络"
            authentication, encryption, current = "未知", "未知", None
            continue
        if re.match(r"^(Authentication|身份验证)\s*:", line, re.IGNORECASE):
            authentication = line.split(":", 1)[1].strip()
            continue
        if re.match(r"^(Encryption|加密)\s*:", line, re.IGNORECASE):
            encryption = line.split(":", 1)[1].strip()
            continue
        bssid_match = re.match(r"^BSSID\s+\d+\s*:\s*([0-9A-Fa-f:-]{17})", line, re.IGNORECASE)
        if bssid_match:
            bssid = bssid_match.group(1).upper().replace("-", ":")
            current = {
                "id": f"wifi:{bssid}", "ssid": ssid or "隐藏网络", "bssid": bssid,
                "authentication": authentication, "encryption": encryption, "signal_percent": None,
                "rssi": None, "radio_type": "未知", "band": "未知", "channel": None, "last_seen": now,
            }
            found[current["id"]] = current
            continue
        if current is None:
            continue
        signal_match = re.match(r"^(Signal|信号)\s*:\s*(\d+)%", line, re.IGNORECASE)
        if signal_match:
            quality = min(100, max(0, int(signal_match.group(2))))
            current["signal_percent"] = quality
            current["rssi"] = round(quality / 2 - 100)
            continue
        field_match = re.match(r"^(Radio type|无线电类型|Band|频段|Channel|频道)\s*:\s*(.*)$", line, re.IGNORECASE)
        if field_match:
            label, value = field_match.group(1).lower(), field_match.group(2).strip()
            if label in ("radio type", "无线电类型"):
                current["radio_type"] = value
            elif label in ("band", "频段"):
                current["band"] = value
            else:
                try:
                    current["channel"] = int(value)
                except ValueError:
                    current["channel"] = value
    for network in found.values():
        if network["band"] == "未知" and isinstance(network["channel"], int):
            network["band"] = "2.4 GHz" if network["channel"] <= 14 else "5 GHz"
    return found


async def refresh_wifi_networks() -> None:
    global wifi_networks, wifi_error
    creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
    try:
        completed = await asyncio.to_thread(
            subprocess.run, ["netsh", "wlan", "show", "networks", "mode=bssid"],
            capture_output=True,
            creationflags=creation_flags, timeout=15, check=False,
        )
        def decode_console(data: bytes) -> str:
            try:
                return data.decode("utf-8")
            except UnicodeDecodeError:
                return data.decode(locale.getpreferredencoding(False), errors="replace")
        output = "\n".join(part for part in (decode_console(completed.stdout).strip(), decode_console(completed.stderr).strip()) if part)
        netsh_denied = completed.returncode != 0 or "requires elevation" in output.lower() or "location permission" in output.lower() or "需要位置权限" in output
        summary = {} if netsh_denied else parse_wifi_networks(output)
        try:
            native_details = await asyncio.to_thread(scan_bss_entries)
            merged: dict[str, dict[str, Any]] = {}
            for key in set(summary) | set(native_details):
                item = dict(summary.get(key, {}))
                item.update(native_details.get(key, {}))
                item.setdefault("last_seen", int(time.time() * 1000))
                item.setdefault("authentication", "未知")
                item.setdefault("encryption", "未知")
                merged[key] = item
            wifi_networks = merged
            if merged:
                wifi_error = None
                return
        except NativeWifiError as exc:
            for item in summary.values():
                item["native_detail_error"] = str(exc)
            wifi_networks = summary
            if not summary:
                wifi_error = f"Windows Wi-Fi 扫描被系统拒绝：{exc}"
                return
        if summary:
            wifi_error = None
        elif netsh_denied:
            wifi_error = "Windows Wi-Fi 扫描被系统拒绝。位置开关已开启时，请重新登录 Windows，或以管理员身份启动 Python 扫描器。"
        else:
            wifi_networks = {}
            wifi_error = None
    except asyncio.CancelledError:
        raise
    except Exception as exc:
        wifi_error = f"Windows WLAN 扫描：{exc}"


async def wifi_refresh_loop() -> None:
    while True:
        await refresh_wifi_networks()
        await asyncio.sleep(8)


async def start_scanner() -> None:
    global scanner, scan_error, enumeration_task, wifi_task
    async with scanner_lock:
        if scanner is not None:
            if enumeration_task is None or enumeration_task.done():
                enumeration_task = asyncio.create_task(windows_refresh_loop())
            if wifi_task is None or wifi_task.done():
                wifi_task = asyncio.create_task(wifi_refresh_loop())
            return
        scan_error = None
        try:
            scanner = BleakScanner(detection_callback=on_advertisement, scanning_mode="active")
            await scanner.start()
            if enumeration_task is None or enumeration_task.done():
                enumeration_task = asyncio.create_task(windows_refresh_loop())
            if wifi_task is None or wifi_task.done():
                wifi_task = asyncio.create_task(wifi_refresh_loop())
        except Exception as exc:
            scanner = None
            scan_error = str(exc)
            raise


async def stop_scanner() -> None:
    global scanner, enumeration_task, wifi_task
    async with scanner_lock:
        current = scanner
        scanner = None
        tasks = [task for task in (enumeration_task, wifi_task) if task is not None and not task.done()]
        enumeration_task = None
        wifi_task = None
        try:
            if current is not None:
                await current.stop()
        finally:
            for task in tasks:
                task.cancel()
            if tasks:
                await asyncio.gather(*tasks, return_exceptions=True)


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    await stop_scanner()


app = FastAPI(title="Windows Wireless Radar Local API", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[],
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)


@app.get("/api/state")
async def get_state() -> dict[str, Any]:
    ordered = sorted([*devices.values(), *windows_devices.values()], key=lambda item: (item.get("rssi") is not None, item.get("rssi") or -999), reverse=True)
    wifi_ordered = sorted(wifi_networks.values(), key=lambda item: item.get("signal_percent") or -1, reverse=True)
    return {"is_scanning": scanner is not None, "error": scan_error, "wifi_error": wifi_error, "devices": ordered, "wifi_networks": wifi_ordered, "timestamp": int(time.time() * 1000)}


@app.post("/api/devices/{device_id:path}/services")
async def get_paired_device_services(device_id: str) -> dict[str, Any]:
    item = windows_devices.get(device_id)
    if item is None or item.get("kind") != "paired":
        raise HTTPException(status_code=404, detail="已配对设备不存在，请重新扫描。")
    information_id = item.get("device_information_id")
    protocol = item.get("bluetooth_protocol")
    if not information_id or protocol not in {"classic", "le"}:
        raise HTTPException(status_code=400, detail="Windows 未提供可用于读取服务的设备标识。")

    try:
        if protocol == "classic":
            device = await asyncio.wait_for(BluetoothDevice.from_id_async(information_id), timeout=12)
            if device is None:
                raise HTTPException(status_code=404, detail="Windows 无法打开该经典蓝牙设备。")
            try:
                class_of_device = device.class_of_device
                result = await asyncio.wait_for(device.get_rfcomm_services_async(), timeout=15)
                services = []
                for service in result.services:
                    service_uuid = str(service.service_id.uuid).lower()
                    services.append({"uuid": service_uuid, "name": RFCOMM_SERVICE_NAMES.get(service_uuid, "未命名 RFCOMM 服务")})
                    service.close()
                return {
                    "protocol": "classic", "name": device.name,
                    "address": f"{int(device.bluetooth_address):012X}",
                    "connection_status": enum_view(device.connection_status),
                    "secure_pairing": bool(device.was_secure_connection_used_for_pairing),
                    "class_of_device": {
                        "raw": int(class_of_device.raw_value), "major": enum_view(class_of_device.major_class),
                        "minor": enum_view(class_of_device.minor_class), "capabilities": enum_view(class_of_device.service_capabilities),
                    },
                    "query_status": enum_view(result.error), "services": services,
                }
            finally:
                device.close()

        device = await asyncio.wait_for(BluetoothLEDevice.from_id_async(information_id), timeout=12)
        if device is None:
            raise HTTPException(status_code=404, detail="Windows 无法打开该 BLE 设备。")
        try:
            appearance = device.appearance
            result = await asyncio.wait_for(device.get_gatt_services_async(), timeout=15)
            services = []
            for service in result.services:
                service_uuid = str(service.uuid).lower()
                services.append({
                    "uuid": service_uuid, "name": GATT_SERVICE_NAMES.get(service_uuid, "未命名 GATT 服务"),
                    "attribute_handle": int(service.attribute_handle),
                })
                service.close()
            return {
                "protocol": "le", "name": device.name,
                "address": f"{int(device.bluetooth_address):012X}",
                "address_type": enum_view(device.bluetooth_address_type),
                "connection_status": enum_view(device.connection_status),
                "secure_pairing": bool(device.was_secure_connection_used_for_pairing),
                "appearance": {
                    "raw": int(appearance.raw_value), "category": int(appearance.category), "subcategory": int(appearance.sub_category),
                },
                "query_status": enum_view(result.status), "protocol_error": result.protocol_error,
                "services": services,
            }
        finally:
            device.close()
    except HTTPException:
        raise
    except asyncio.TimeoutError as exc:
        raise HTTPException(status_code=504, detail="读取设备服务超时，请确认设备仍在附近并保持连接。") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Windows 读取设备服务失败：{exc}") from exc


@app.post("/api/scan/start")
async def scan_start() -> dict[str, bool]:
    try:
        await start_scanner()
        return {"ok": True}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/scan/stop")
async def scan_stop() -> dict[str, bool]:
    await stop_scanner()
    return {"ok": True}


@app.post("/api/devices/clear")
async def clear_devices() -> dict[str, bool]:
    devices.clear()
    windows_devices.clear()
    wifi_networks.clear()
    return {"ok": True}


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="info")

"""Read nearby Wi-Fi BSS details from Windows Native Wi-Fi (wlanapi.dll)."""

from __future__ import annotations

import ctypes
import time
from ctypes import wintypes
from typing import Any

try:
    from manuf import manuf
except ImportError:
    manuf = None


_mac_parser: Any = None
_mac_parser_loaded = False


class NativeWifiError(RuntimeError):
    pass


class GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", wintypes.DWORD),
        ("Data2", wintypes.WORD),
        ("Data3", wintypes.WORD),
        ("Data4", ctypes.c_ubyte * 8),
    ]


class DOT11_SSID(ctypes.Structure):
    _fields_ = [("uSSIDLength", wintypes.ULONG), ("ucSSID", ctypes.c_ubyte * 32)]


class WLAN_RATE_SET(ctypes.Structure):
    _fields_ = [("uRateSetLength", wintypes.ULONG), ("usRateSet", wintypes.USHORT * 126)]


class WLAN_INTERFACE_INFO(ctypes.Structure):
    _fields_ = [
        ("InterfaceGuid", GUID),
        ("strInterfaceDescription", wintypes.WCHAR * 256),
        ("isState", ctypes.c_int),
    ]


class WLAN_BSS_ENTRY(ctypes.Structure):
    _fields_ = [
        ("dot11Ssid", DOT11_SSID),
        ("uPhyId", wintypes.ULONG),
        ("dot11Bssid", ctypes.c_ubyte * 6),
        ("dot11BssType", ctypes.c_int),
        ("dot11BssPhyType", ctypes.c_int),
        ("lRssi", wintypes.LONG),
        ("uLinkQuality", wintypes.ULONG),
        ("bInRegDomain", wintypes.BOOLEAN),
        ("usBeaconPeriod", wintypes.USHORT),
        ("ullTimestamp", ctypes.c_ulonglong),
        ("ullHostTimestamp", ctypes.c_ulonglong),
        ("usCapabilityInformation", wintypes.USHORT),
        ("ulChCenterFrequency", wintypes.ULONG),
        ("wlanRateSet", WLAN_RATE_SET),
        ("ulIeOffset", wintypes.ULONG),
        ("ulIeSize", wintypes.ULONG),
    ]


PHY_TYPES = {
    0: "未知/任意", 1: "FHSS", 2: "DSSS", 3: "IR", 4: "OFDM",
    5: "HR-DSSS", 6: "ERP", 7: "HT / 802.11n", 8: "VHT / 802.11ac",
    9: "DMG", 10: "HE / 802.11ax", 11: "EHT / 802.11be",
}
BSS_TYPES = {1: "基础设施网络", 2: "独立网络（IBSS）", 3: "任意"}
IE_NAMES = {
    0: "SSID", 1: "支持速率", 3: "DS 参数集", 5: "TIM", 7: "国家/地区",
    11: "BSS 负载", 32: "功率约束", 42: "ERP 信息", 45: "HT 能力",
    48: "RSN 安全信息", 50: "扩展支持速率", 61: "HT 操作", 70: "无线测量能力",
    107: "互联网络", 127: "扩展能力", 191: "VHT 能力", 192: "VHT 操作",
    195: "发射功率包络", 201: "精简邻居报告", 221: "厂商特定", 244: "RSNXE",
    255: "扩展元素",
}
CAPABILITY_BITS = [
    (0x0001, "ESS"), (0x0002, "IBSS"), (0x0004, "CF-Pollable"),
    (0x0008, "CF-Poll 请求"), (0x0010, "隐私/加密"), (0x0020, "短前导码"),
    (0x0040, "PBCC"), (0x0080, "信道捷变"), (0x0100, "频谱管理"),
    (0x0200, "QoS"), (0x0400, "短时隙"), (0x0800, "APSD"),
    (0x1000, "无线测量"), (0x2000, "DSSS-OFDM"),
    (0x4000, "延迟块确认"), (0x8000, "立即块确认"),
]


def _decode_ssid(raw: bytes) -> str:
    if not raw:
        return "隐藏网络"
    return raw.decode("utf-8", errors="replace")


def _rates(raw: bytes) -> list[float]:
    return [round((value & 0x7F) * 0.5, 1) for value in raw]


def _decode_wps(raw: bytes) -> tuple[str, dict[str, str]]:
    """Decode readable identity fields from the WPS vendor IE 00:50:F2:04."""
    if not raw.startswith(bytes.fromhex("0050F204")):
        return "", {}
    names = {0x1021: "manufacturer", 0x1023: "model", 0x1024: "model_number", 0x1011: "device_name"}
    values: dict[str, str] = {}
    offset = 4
    while offset + 4 <= len(raw):
        attribute = int.from_bytes(raw[offset:offset + 2], "big")
        length = int.from_bytes(raw[offset + 2:offset + 4], "big")
        start, end = offset + 4, offset + 4 + length
        if end > len(raw):
            break
        if attribute in names:
            text = raw[start:end].decode("utf-8", errors="replace").strip("\x00 ")
            if text:
                values[names[attribute]] = text
        offset = end
    labels = {"manufacturer": "制造商", "model": "型号名称", "model_number": "型号编号", "device_name": "设备名称"}
    return "，".join(f"{labels[key]}：{value}" for key, value in values.items()), values


def _lookup_mac_vendor(address: str) -> tuple[str, str]:
    global _mac_parser, _mac_parser_loaded
    if not _mac_parser_loaded:
        _mac_parser = manuf.MacParser() if manuf is not None else None
        _mac_parser_loaded = True
    if _mac_parser is None:
        return "", "本地 OUI 库未安装"
    result = _mac_parser.get_all(address)
    return result.manuf_long or result.manuf or "", result.comment or ""


def _pretty_brand(value: str) -> str:
    known = {"xiaomi": "Xiaomi（小米）", "huawei": "Huawei（华为）", "tp-link": "TP-Link", "netgear": "NETGEAR"}
    return known.get(value.strip().lower(), value.strip())


def _decode_ie(element_id: int, raw: bytes) -> str:
    if element_id == 0:
        return f"SSID：{_decode_ssid(raw)}"
    if element_id in (1, 50):
        values = [f"{(value & 0x7F) * 0.5:g} Mbps{'（基本）' if value & 0x80 else ''}" for value in raw]
        return "、".join(values) or "空"
    if element_id == 3 and raw:
        return f"当前频道：{raw[0]}"
    if element_id == 5 and len(raw) >= 2:
        return f"DTIM 计数：{raw[0]}，DTIM 周期：{raw[1]}"
    if element_id == 7 and len(raw) >= 3:
        return f"国家/地区代码：{raw[:3].decode('ascii', errors='replace')}"
    if element_id == 11 and len(raw) >= 5:
        stations = int.from_bytes(raw[:2], "little")
        return f"关联终端：{stations}，信道利用率：{round(raw[2] / 255 * 100, 1)}%"
    if element_id == 32 and raw:
        return f"本地功率约束：{raw[0]} dB"
    if element_id == 48:
        return "RSN（WPA2/WPA3）安全参数；密码套件与认证套件保留在原始字节中"
    if element_id == 221 and len(raw) >= 3:
        oui = ":".join(f"{value:02X}" for value in raw[:3])
        kind = f"，厂商类型：0x{raw[3]:02X}" if len(raw) >= 4 else ""
        wps, _ = _decode_wps(raw)
        return f"OUI：{oui}{kind}{f'；{wps}' if wps else ''}"
    if element_id == 255 and raw:
        return f"扩展元素 ID：{raw[0]}"
    return "Windows 已保留该信息元素的完整原始字节"


def _parse_information_elements(raw: bytes) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    offset = 0
    while offset + 2 <= len(raw):
        element_id = raw[offset]
        length = raw[offset + 1]
        start, end = offset + 2, offset + 2 + length
        if end > len(raw):
            result.append({
                "id": element_id, "name": IE_NAMES.get(element_id, "未知元素"),
                "length": length, "data": raw[start:].hex().upper(),
                "decoded": "数据被截断，声明长度超过剩余字节", "truncated": True,
            })
            break
        payload = raw[start:end]
        result.append({
            "id": element_id, "name": IE_NAMES.get(element_id, "未知元素"),
            "length": length, "data": payload.hex().upper(),
            "decoded": _decode_ie(element_id, payload), "truncated": False,
        })
        offset = end
    return result


def _channel_and_band(frequency_khz: int) -> tuple[int | None, str]:
    mhz = frequency_khz / 1000
    if mhz == 2484:
        return 14, "2.4 GHz"
    if 2412 <= mhz <= 2472:
        return round((mhz - 2407) / 5), "2.4 GHz"
    if 5000 <= mhz < 5950:
        return round((mhz - 5000) / 5), "5 GHz"
    if 5950 <= mhz <= 7125:
        return round((mhz - 5950) / 5), "6 GHz"
    return None, f"{mhz:g} MHz" if mhz else "未知"


def _open_wlan() -> tuple[Any, Any]:
    wlan = ctypes.WinDLL("wlanapi.dll")
    wlan.WlanOpenHandle.argtypes = [wintypes.DWORD, ctypes.c_void_p, ctypes.POINTER(wintypes.DWORD), ctypes.POINTER(wintypes.HANDLE)]
    wlan.WlanOpenHandle.restype = wintypes.DWORD
    wlan.WlanEnumInterfaces.argtypes = [wintypes.HANDLE, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
    wlan.WlanEnumInterfaces.restype = wintypes.DWORD
    wlan.WlanScan.argtypes = [wintypes.HANDLE, ctypes.POINTER(GUID), ctypes.POINTER(DOT11_SSID), ctypes.c_void_p, ctypes.c_void_p]
    wlan.WlanScan.restype = wintypes.DWORD
    wlan.WlanGetNetworkBssList.argtypes = [wintypes.HANDLE, ctypes.POINTER(GUID), ctypes.POINTER(DOT11_SSID), ctypes.c_int, wintypes.BOOL, ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
    wlan.WlanGetNetworkBssList.restype = wintypes.DWORD
    wlan.WlanFreeMemory.argtypes = [ctypes.c_void_p]
    wlan.WlanFreeMemory.restype = None
    wlan.WlanCloseHandle.argtypes = [wintypes.HANDLE, ctypes.c_void_p]
    wlan.WlanCloseHandle.restype = wintypes.DWORD
    negotiated = wintypes.DWORD()
    handle = wintypes.HANDLE()
    result = wlan.WlanOpenHandle(2, None, ctypes.byref(negotiated), ctypes.byref(handle))
    if result:
        raise NativeWifiError(f"WlanOpenHandle 失败（错误 {result}）")
    return wlan, handle


def scan_bss_entries() -> dict[str, dict[str, Any]]:
    """Request an active scan, then return the refreshed Windows BSS/IE cache."""
    wlan, handle = _open_wlan()
    interface_list = ctypes.c_void_p()
    found: dict[str, dict[str, Any]] = {}
    try:
        result = wlan.WlanEnumInterfaces(handle, None, ctypes.byref(interface_list))
        if result:
            raise NativeWifiError(f"WlanEnumInterfaces 失败（错误 {result}）")
        header = ctypes.cast(interface_list, ctypes.POINTER(wintypes.DWORD * 2)).contents
        count = int(header[0])
        interfaces_base = int(interface_list.value) + ctypes.sizeof(wintypes.DWORD) * 2
        scan_requests = 0
        access_denied = False
        for index in range(count):
            interface = WLAN_INTERFACE_INFO.from_address(interfaces_base + index * ctypes.sizeof(WLAN_INTERFACE_INFO))
            scan_result = wlan.WlanScan(handle, ctypes.byref(interface.InterfaceGuid), None, None, None)
            if scan_result == 0:
                scan_requests += 1
            elif scan_result == 5:
                access_denied = True
        if scan_requests:
            # WlanScan is asynchronous. Give Windows time to update the BSS cache
            # before WlanGetNetworkBssList reads it; cached results remain usable
            # if a driver finishes later or rejects an active scan.
            time.sleep(3.0)
        for index in range(count):
            interface = WLAN_INTERFACE_INFO.from_address(interfaces_base + index * ctypes.sizeof(WLAN_INTERFACE_INFO))
            # With a NULL SSID, Windows returns an empty list when the BSS type
            # is ANY. Query infrastructure and IBSS separately, then merge.
            for bss_type in (1, 2):
                bss_list = ctypes.c_void_p()
                result = wlan.WlanGetNetworkBssList(handle, ctypes.byref(interface.InterfaceGuid), None, bss_type, False, None, ctypes.byref(bss_list))
                if result:
                    access_denied = access_denied or result == 5
                    continue
                try:
                    bss_header = ctypes.cast(bss_list, ctypes.POINTER(wintypes.DWORD * 2)).contents
                    entries_count = int(bss_header[1])
                    entries_base = int(bss_list.value) + ctypes.sizeof(wintypes.DWORD) * 2
                    for entry_index in range(entries_count):
                        address = entries_base + entry_index * ctypes.sizeof(WLAN_BSS_ENTRY)
                        entry = WLAN_BSS_ENTRY.from_address(address)
                        bssid = ":".join(f"{value:02X}" for value in entry.dot11Bssid)
                        ssid_length = min(32, int(entry.dot11Ssid.uSSIDLength))
                        ssid = _decode_ssid(bytes(entry.dot11Ssid.ucSSID[:ssid_length]))
                        ie_size = min(2324, int(entry.ulIeSize))
                        ie_offset = int(entry.ulIeOffset)
                        ie_bytes = ctypes.string_at(address + ie_offset, ie_size) if ie_size and ie_offset >= ctypes.sizeof(WLAN_BSS_ENTRY) else b""
                        channel, band = _channel_and_band(int(entry.ulChCenterFrequency))
                        rate_count = min(126, int(entry.wlanRateSet.uRateSetLength))
                        native_rates = [round((int(entry.wlanRateSet.usRateSet[i]) & 0x7FFF) * 0.5, 1) for i in range(rate_count)]
                        ies = _parse_information_elements(ie_bytes)
                        ie_rates = [rate for element in ies if element["id"] in (1, 50) for rate in _rates(bytes.fromhex(element["data"]))]
                        vendor_ouis: list[str] = []
                        wps_identity: dict[str, str] = {}
                        for element in ies:
                            if element["id"] != 221 or len(element["data"]) < 6:
                                continue
                            payload = bytes.fromhex(element["data"])
                            oui = ":".join(f"{value:02X}" for value in payload[:3])
                            if oui not in vendor_ouis:
                                vendor_ouis.append(oui)
                            _, identity = _decode_wps(payload)
                            wps_identity.update(identity)
                        bssid_vendor, bssid_vendor_comment = _lookup_mac_vendor(bssid)
                        router_brand = _pretty_brand(wps_identity.get("manufacturer", "") or bssid_vendor)
                        router_model = wps_identity.get("device_name") or wps_identity.get("model") or wps_identity.get("model_number", "")
                        vendor_source = "Beacon WPS 制造商字段" if wps_identity.get("manufacturer") else "BSSID OUI 本地库" if bssid_vendor else "未识别"
                        capability = int(entry.usCapabilityInformation)
                        found[f"wifi:{bssid}"] = {
                            "id": f"wifi:{bssid}", "ssid": ssid, "bssid": bssid,
                            "rssi": int(entry.lRssi), "rssi_source": "Windows Native Wi-Fi",
                            "signal_percent": int(entry.uLinkQuality), "phy_id": int(entry.uPhyId),
                            "phy_type": PHY_TYPES.get(int(entry.dot11BssPhyType), f"未知（{int(entry.dot11BssPhyType)}）"),
                            "bss_type": BSS_TYPES.get(int(entry.dot11BssType), f"未知（{int(entry.dot11BssType)}）"),
                            "in_reg_domain": bool(entry.bInRegDomain), "beacon_period_tu": int(entry.usBeaconPeriod),
                            "timestamp": int(entry.ullTimestamp), "host_timestamp": int(entry.ullHostTimestamp),
                            "capability_value": capability,
                            "capability_flags": [label for mask, label in CAPABILITY_BITS if capability & mask],
                            "center_frequency_khz": int(entry.ulChCenterFrequency), "channel": channel, "band": band,
                            "supported_rates_mbps": sorted(set(native_rates + ie_rates)),
                            "information_elements_size": ie_size, "information_elements_raw": ie_bytes.hex().upper(),
                            "information_elements": ies, "interface": interface.strInterfaceDescription,
                            "router_brand": router_brand, "router_model": router_model,
                            "vendor_source": vendor_source, "bssid_vendor": bssid_vendor,
                            "bssid_vendor_comment": bssid_vendor_comment, "vendor_ouis": vendor_ouis,
                            "wps_identity": wps_identity,
                        }
                finally:
                    if bss_list.value:
                        wlan.WlanFreeMemory(bss_list)
        if not found and access_denied:
            raise NativeWifiError("Windows WLAN API 返回访问被拒绝（错误 5）；请确认允许桌面应用访问位置，或以管理员身份启动扫描器")
    finally:
        if interface_list.value:
            wlan.WlanFreeMemory(interface_list)
        wlan.WlanCloseHandle(handle, None)
    return found

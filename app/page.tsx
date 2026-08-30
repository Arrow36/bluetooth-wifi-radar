'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Bluetooth, CircleStop, Info, Radar, Radio, RefreshCw, Search, ShieldCheck, Signal, Smartphone, Star, Wifi } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { bluetoothCompanyName } from '@/lib/bluetooth-company-ids';

type WifiInformationElement = { id: number; name: string; length: number; data: string; decoded: string; truncated?: boolean };
type DeviceServiceDetails = {
  protocol: 'classic' | 'le'; name: string; address: string; connection_status: string | null;
  secure_pairing: boolean; query_status: string | null; protocol_error?: number | null;
  address_type?: string | null; appearance?: { raw: number; category: number; subcategory: number };
  class_of_device?: { raw: number; major: string | null; minor: string | null; capabilities: string | null };
  services: Array<{ uuid: string; name: string; attribute_handle?: number }>;
};
type WifiDetails = {
  ssid: string; bssid: string; signalPercent: number | null; radioType: string; band: string;
  channel: number | string | null; authentication: string; encryption: string; exactRssi: boolean;
  phyId: number | null; phyType: string; bssType: string; inRegDomain: boolean | null;
  beaconPeriodTu: number | null; timestamp: number | null; hostTimestamp: number | null;
  capabilityValue: number | null; capabilityFlags: string[]; centerFrequencyKhz: number | null;
  supportedRatesMbps: number[]; informationElementsSize: number | null; informationElementsRaw: string;
  informationElements: WifiInformationElement[]; interfaceName: string; nativeDetailError: string;
  routerBrand: string; routerModel: string; vendorSource: string; bssidVendor: string;
  bssidVendorComment: string; vendorOuis: string[]; wpsIdentity: Record<string, string>;
};

type SeenDevice = {
  id: string; name: string; rssi: number | null; txPower: number | null; uuids: string[];
  manufacturerIds: number[]; manufacturerData: Record<string, string>; serviceData: Record<string, string>;
  lastSeen: number; packets: number; kind: 'ble' | 'classic' | 'paired' | 'wifi'; active: boolean;
  connected: boolean; paired: boolean;
  present: boolean; bluetoothProtocol: 'classic' | 'le' | null; deviceInformationId: string;
  windowsManufacturer: string; modelId: string; modelName: string; categories: string[];
  protocolId: string; signalStrength: number | null; containerId: string;
  wifi?: WifiDetails;
  rawSections: Array<{ source: string; type: string; data: string }>;
  platformMetadata: Array<{
    source: string; advertisement_type: string | null; bluetooth_address: string | null; bluetooth_address_type: string | null;
    raw_signal_strength_dbm: number | null; timestamp: string | null; is_anonymous: boolean | null; is_connectable: boolean | null;
    is_directed: boolean | null; is_scan_response: boolean | null; is_scannable: boolean | null; transmit_power_dbm: number | null;
    primary_phy: string | null; secondary_phy: string | null;
  }>;
};

const appleCompanyId = 76;
const apiBase = 'http://127.0.0.1:8765';
type DeviceFilter = 'all' | 'ble' | 'classic' | 'paired';
type ScanMode = 'bluetooth' | 'wifi';
type WifiBandFilter = 'all' | '2.4 GHz' | '5 GHz';
const strengthLabel = (rssi: number | null) => rssi === null ? '未知' : rssi >= -55 ? '很近' : rssi >= -70 ? '附近' : rssi >= -85 ? '较远' : '很远';
const timeLabel = (time: number) => {
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  return seconds < 2 ? '刚刚' : `${seconds} 秒前`;
};
const deviceIsActive = (kind: SeenDevice['kind'], lastSeen: number, now: number) => kind === 'ble' ? now - lastSeen <= 12_000 : kind === 'wifi' ? now - lastSeen <= 25_000 : true;
const adTypeNames: Record<string, string> = { '0x01': 'Flags', '0x02': '16 位服务 UUID（部分）', '0x03': '16 位服务 UUID（完整）', '0x04': '32 位服务 UUID（部分）', '0x05': '32 位服务 UUID（完整）', '0x06': '128 位服务 UUID（部分）', '0x07': '128 位服务 UUID（完整）', '0x08': '缩短名称', '0x09': '完整名称', '0x0A': 'Tx Power', '0x16': '16 位服务数据', '0x20': '32 位服务数据', '0x21': '128 位服务数据', '0xFF': '厂商数据' };
const serviceNames: Record<string, string> = {
  '1800': '通用访问', '1801': '通用属性', '1805': '当前时间', '180A': '设备信息', '180D': '心率', '180F': '电池',
  '1812': '人机接口设备（HID）', '1816': '骑行速度与踏频', '1818': '骑行功率', '181A': '环境感知', '181F': '连续血糖监测',
};
const hexBytes = (hex: string) => hex.match(/.{1,2}/g)?.map((value) => Number.parseInt(value, 16)) ?? [];
const bluetoothBaseUuid = (short: string) => `0000${short.toLowerCase()}-0000-1000-8000-00805f9b34fb`;
const decodeUuid16 = (bytes: number[]) => {
  const short = `${bytes[1]?.toString(16).padStart(2, '0') ?? '00'}${bytes[0]?.toString(16).padStart(2, '0') ?? '00'}`.toUpperCase();
  return `0x${short}${serviceNames[short] ? ` · ${serviceNames[short]}服务` : ''} · ${bluetoothBaseUuid(short)}`;
};
const decodeUuid32 = (bytes: number[]) => `0x${bytes.slice(0, 4).reverse().map((value) => value.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
const decodeUuid128 = (bytes: number[]) => {
  const hex = bytes.slice(0, 16).reverse().map((value) => value.toString(16).padStart(2, '0')).join('');
  return hex.length === 32 ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` : '数据长度不足';
};
const decodeAdSection = (section: SeenDevice['rawSections'][number]) => {
  const bytes = hexBytes(section.data);
  if (section.type === '0x01') {
    const flags = bytes[0] ?? 0;
    const meanings = [[0x01, '有限可发现'], [0x02, '通用可发现'], [0x04, '不支持经典蓝牙 BR/EDR'], [0x08, '控制器支持 LE + BR/EDR'], [0x10, '主机支持 LE + BR/EDR']]
      .filter(([mask]) => Boolean(flags & (mask as number))).map(([, label]) => label);
    return meanings.length ? meanings.join('、') : '未设置已知标志位';
  }
  if (section.type === '0x08' || section.type === '0x09') {
    try {
      const decodedName = Array.from(new TextDecoder().decode(Uint8Array.from(bytes)))
        .filter((character) => {
          const code = character.charCodeAt(0);
          return code > 31 && code !== 127;
        })
        .join('')
        .trimEnd();
      return `UTF-8 名称“${decodedName || '空名称'}”`;
    } catch { return '名称解码失败'; }
  }
  if (section.type === '0x0A') return `${bytes[0] === undefined ? '未知' : bytes[0] > 127 ? bytes[0] - 256 : bytes[0]} dBm`;
  if (section.type === '0x02' || section.type === '0x03') return Array.from({ length: Math.floor(bytes.length / 2) }, (_, index) => decodeUuid16(bytes.slice(index * 2, index * 2 + 2))).join('\n');
  if (section.type === '0x04' || section.type === '0x05') return Array.from({ length: Math.floor(bytes.length / 4) }, (_, index) => decodeUuid32(bytes.slice(index * 4, index * 4 + 4))).join('\n');
  if (section.type === '0x06' || section.type === '0x07') return Array.from({ length: Math.floor(bytes.length / 16) }, (_, index) => decodeUuid128(bytes.slice(index * 16, index * 16 + 16))).join('\n');
  if (section.type === '0x16') return bytes.length >= 2 ? `服务 ${decodeUuid16(bytes.slice(0, 2))}\n载荷 ${section.data.slice(4) || '空'}` : '数据长度不足';
  if (section.type === '0x20') return bytes.length >= 4 ? `服务 ${decodeUuid32(bytes.slice(0, 4))}\n载荷 ${section.data.slice(8) || '空'}` : '数据长度不足';
  if (section.type === '0x21') return bytes.length >= 16 ? `服务 ${decodeUuid128(bytes.slice(0, 16))}\n载荷 ${section.data.slice(32) || '空'}` : '数据长度不足';
  if (section.type === '0xFF') {
    if (bytes.length < 2) return '缺少厂商 ID';
    const companyId = bytes[0] | (bytes[1] << 8);
    return `厂商 ${bluetoothCompanyName(companyId)}（${companyId} / 0x${companyId.toString(16).padStart(4, '0').toUpperCase()}）\n厂商载荷 ${section.data.slice(4) || '空'}`;
  }
  return '暂无内置解码规则';
};
const metadataLines = (metadata: SeenDevice['platformMetadata'][number] | undefined) => metadata ? [
  `广播类型 ${metadata.advertisement_type ?? '不可用'}`,
  `蓝牙地址 ${metadata.bluetooth_address ?? '不可用'} · 地址类型 ${metadata.bluetooth_address_type ?? '不可用'}`,
  `原始 RSSI ${metadata.raw_signal_strength_dbm ?? '不可用'} dBm · Tx Power ${metadata.transmit_power_dbm ?? '不可用'} dBm`,
  `Windows 时间戳 ${metadata.timestamp ?? '不可用'}`,
  `匿名 ${metadata.is_anonymous === null ? '不可用' : metadata.is_anonymous ? '是' : '否'} · 可连接 ${metadata.is_connectable === null ? '不可用' : metadata.is_connectable ? '是' : '否'} · 定向 ${metadata.is_directed === null ? '不可用' : metadata.is_directed ? '是' : '否'}`,
  `扫描响应 ${metadata.is_scan_response === null ? '不可用' : metadata.is_scan_response ? '是' : '否'} · 可扫描 ${metadata.is_scannable === null ? '不可用' : metadata.is_scannable ? '是' : '否'}`,
  `Primary PHY ${metadata.primary_phy ?? '不可用'} · Secondary PHY ${metadata.secondary_phy ?? '不可用'}`,
].join('\n') : '本设备尚未提供这一类广播事件元数据';
const radarRadius = (device: SeenDevice) => {
  const rssi = device.rssi;
  if (rssi === null) return 50;
  if (rssi < -100) return 50 + Math.min(8, (-100 - rssi) * 0.4);
  const normalized = Math.min(1, Math.max(0, (-rssi - 35) / 65));
  return 11 + normalized * 39;
};
type RadarGroup = 'bluetooth' | 'wifi';
type RadarPlacement = { angle: number; order: number; layoutVersion: number; group: RadarGroup; lastRssi?: number | null };
const radarLayoutVersion = 5;
const radarFadeDurationMs = 600;
const fullTurn = Math.PI * 2;
const normalizeAngle = (angle: number) => (angle % fullTurn + fullTurn) % fullTurn;
const radarGroupFor = (device: SeenDevice): RadarGroup => device.kind === 'wifi' ? 'wifi' : 'bluetooth';
const mostOpenRadarAngle = (placements: Map<string, RadarPlacement>, group: RadarGroup) => {
  const angles = [...placements.values()].filter((placement) => placement.group === group).map((placement) => normalizeAngle(placement.angle)).sort((a, b) => a - b);
  if (!angles.length) return normalizeAngle(-Math.PI / 2);
  let largestGap = -1;
  let gapStart = angles[0];
  for (let index = 0; index < angles.length; index += 1) {
    const start = angles[index];
    const end = index === angles.length - 1 ? angles[0] + fullTurn : angles[index + 1];
    if (end - start <= largestGap) continue;
    largestGap = end - start;
    gapStart = start;
  }
  return normalizeAngle(gapStart + largestGap / 2);
};
const sweepCrossedAngle = (previous: number, current: number, target: number) => {
  const travelled = normalizeAngle(current - previous);
  const targetDistance = normalizeAngle(target - previous);
  return targetDistance > 0 && targetDistance <= travelled;
};
type RadarBody = {
  point: { left: number; top: number };
  labelBox: { left: number; top: number; width: number; height: number };
};
const radarLayout = (items: SeenDevice[], placements: Map<string, RadarPlacement>, nextOrder: { value: number }) => {
  const laneCount = 144;
  if ([...placements.values()].some((placement) => placement.layoutVersion !== radarLayoutVersion)) {
    placements.clear();
    nextOrder.value = 0;
  }
  for (const device of items) {
    if (placements.has(device.id)) continue;
    const order = nextOrder.value++;
    const group = radarGroupFor(device);
    placements.set(device.id, { angle: mostOpenRadarAngle(placements, group), order, group, layoutVersion: radarLayoutVersion, lastRssi: undefined });
  }

  const labelFor = (device: SeenDevice) => {
    const source = device.name === '未命名设备' ? device.id.slice(-5) : device.name;
    return Array.from(source).slice(0, 8).join('');
  };
  const bodyFor = (device: SeenDevice, angle: number): RadarBody => {
    const radius = radarRadius(device);
    const point = { left: 50 + Math.cos(angle) * radius, top: 50 + Math.sin(angle) * radius };
    const label = labelFor(device);
    const labelText = `${label}-${device.rssi === null ? '—' : Math.abs(device.rssi)}dBm`;
    const visualUnits = Array.from(labelText).reduce((total, character) => total + (character.charCodeAt(0) > 255 ? 1.7 : 1), 0);
    const labelWidth = Math.min(28, Math.max(12, visualUnits * 0.9 + 3.5));
    const labelHeight = 4.4;
    return { point, labelBox: { left: point.left, top: point.top - labelHeight / 2 - 1.3, width: labelWidth, height: labelHeight } };
  };
  const overlaps = (candidate: RadarBody, other: RadarBody) => {
    const labelsOverlap = Math.abs(candidate.labelBox.left - other.labelBox.left) < (candidate.labelBox.width + other.labelBox.width) / 2 + 0.8
      && Math.abs(candidate.labelBox.top - other.labelBox.top) < (candidate.labelBox.height + other.labelBox.height) / 2 + 0.8;
    const pointsOverlap = Math.hypot(candidate.point.left - other.point.left, candidate.point.top - other.point.top) < 5.8;
    const pointHitsLabel = (point: RadarBody['point'], label: RadarBody['labelBox']) => Math.abs(point.left - label.left) < label.width / 2 + 1.3
      && Math.abs(point.top - label.top) < label.height / 2 + 1.3;
    return labelsOverlap || pointsOverlap || pointHitsLabel(candidate.point, other.labelBox) || pointHitsLabel(other.point, candidate.labelBox);
  };
  const inBounds = (body: RadarBody) => body.point.left > 0.75 && body.point.left < 99.25 && body.point.top > 0.75 && body.point.top < 98.5
    && body.labelBox.left - body.labelBox.width / 2 > 1
    && body.labelBox.left + body.labelBox.width / 2 < 99
    && body.labelBox.top - body.labelBox.height / 2 > 1
    && body.labelBox.top + body.labelBox.height / 2 < 94;

  const placedItems = items.map((device) => ({ device, placement: placements.get(device.id)! }))
    .sort((a, b) => a.placement.order - b.placement.order);
  const initialLayout = placedItems.every(({ placement }) => placement.lastRssi === undefined);
  const originalAngles = new Map(placedItems.map(({ device, placement }) => [device.id, placement.angle]));
  const nearbyLanes = (angle: number) => {
    const currentLane = Math.round(angle / (Math.PI * 2) * laneCount) % laneCount;
    const candidateLanes = [currentLane];
    for (let distance = 1; distance <= laneCount / 2; distance += 1) candidateLanes.push((currentLane + distance) % laneCount, (currentLane - distance + laneCount) % laneCount);
    return candidateLanes;
  };
  const incrementalBodies = new Map<string, RadarBody>();
  const occupied: RadarBody[] = [];
  let incrementalComplete = true;
  const stableItems = placedItems.filter(({ device, placement }) => placement.lastRssi === device.rssi);
  const movingItems = placedItems.filter(({ device, placement }) => placement.lastRssi !== device.rssi);
  for (const { device, placement } of stableItems) {
    const body = bodyFor(device, placement.angle);
    incrementalBodies.set(device.id, body);
    occupied.push(body);
  }
  for (const { device, placement } of movingItems) {
    let chosen: { angle: number; body: RadarBody } | null = null;
    for (const lane of nearbyLanes(placement.angle)) {
      const angle = lane / laneCount * Math.PI * 2;
      const candidate = bodyFor(device, angle);
      if (inBounds(candidate) && occupied.every((other) => !overlaps(candidate, other))) {
        chosen = { angle, body: candidate };
        break;
      }
    }
    if (!chosen) {
      incrementalComplete = false;
      chosen = { angle: placement.angle, body: bodyFor(device, placement.angle) };
    }
    placement.angle = chosen.angle;
    placement.lastRssi = device.rssi;
    incrementalBodies.set(device.id, chosen.body);
    occupied.push(chosen.body);
  }

  let finalBodies = incrementalBodies;
  if (!incrementalComplete && initialLayout) {
    type LayoutAttempt = { bodies: Map<string, RadarBody>; angles: Map<string, number>; movement: number };
    const tryOrder = (ordered: typeof placedItems): LayoutAttempt | null => {
      const bodies = new Map<string, RadarBody>();
      const angles = new Map<string, number>();
      const reserved: RadarBody[] = [];
      let movement = 0;
      for (const { device } of ordered) {
        const preferredAngle = originalAngles.get(device.id)!;
        let found = false;
        for (const lane of nearbyLanes(preferredAngle)) {
          const angle = lane / laneCount * Math.PI * 2;
          const candidate = bodyFor(device, angle);
          if (!inBounds(candidate) || reserved.some((other) => overlaps(candidate, other))) continue;
          const preferredLane = Math.round(preferredAngle / (Math.PI * 2) * laneCount) % laneCount;
          const laneDistance = Math.min(Math.abs(lane - preferredLane), laneCount - Math.abs(lane - preferredLane));
          bodies.set(device.id, candidate);
          angles.set(device.id, angle);
          reserved.push(candidate);
          movement += laneDistance;
          found = true;
          break;
        }
        if (!found) return null;
      }
      return { bodies, angles, movement };
    };
    const orders: Array<typeof placedItems> = [
      placedItems,
      [...placedItems].reverse(),
      [...placedItems].sort((a, b) => bodyFor(b.device, originalAngles.get(b.device.id)!).labelBox.width - bodyFor(a.device, originalAngles.get(a.device.id)!).labelBox.width),
      [...placedItems].sort((a, b) => radarRadius(a.device) - radarRadius(b.device)),
      [...placedItems].sort((a, b) => radarRadius(b.device) - radarRadius(a.device)),
      ...placedItems.map((_, index) => [...placedItems.slice(index), ...placedItems.slice(0, index)]),
    ];
    const best = orders.map(tryOrder).filter((attempt): attempt is LayoutAttempt => attempt !== null)
      .sort((a, b) => a.movement - b.movement)[0];
    if (best) {
      finalBodies = best.bodies;
      for (const { device, placement } of placedItems) {
        placement.angle = best.angles.get(device.id)!;
        placement.lastRssi = device.rssi;
      }
    }
  }

  return placedItems.map(({ device }) => {
    const body = finalBodies.get(device.id)!;
    return { device, point: body.point, label: labelFor(device), labelLeft: body.labelBox.left, labelTop: body.labelBox.top };
  });
};

export default function Home() {
  const [devices, setDevices] = useState<Record<string, SeenDevice>>({});
  const [radarDevices, setRadarDevices] = useState<Record<string, SeenDevice>>({});
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [deviceFilter, setDeviceFilter] = useState<DeviceFilter>('all');
  const [wifiBandFilter, setWifiBandFilter] = useState<WifiBandFilter>('all');
  const [scanMode, setScanMode] = useState<ScanMode>('bluetooth');
  const [wifiError, setWifiError] = useState('');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [starredDeviceIds, setStarredDeviceIds] = useState<Set<string>>(new Set());
  const [radarExitingIds, setRadarExitingIds] = useState<Set<string>>(new Set());
  const [deviceServiceDetails, setDeviceServiceDetails] = useState<Record<string, DeviceServiceDetails>>({});
  const [deviceServiceLoadingId, setDeviceServiceLoadingId] = useState<string | null>(null);
  const [deviceServiceErrors, setDeviceServiceErrors] = useState<Record<string, string>>({});
  const [backendConnected, setBackendConnected] = useState(false);
  const radarSweepRef = useRef<HTMLDivElement>(null);
  const radarPlacementsRef = useRef<Map<string, RadarPlacement>>(new Map());
  const radarOrderRef = useRef({ value: 0 });
  const radarDevicesRef = useRef<Record<string, SeenDevice>>({});
  const retainedDevicesRef = useRef<Record<string, SeenDevice>>({});
  const pendingRadarDevicesRef = useRef<Map<string, SeenDevice>>(new Map());
  const pendingRadarRevealAtRef = useRef<Map<string, number>>(new Map());
  const pendingRadarExitIdsRef = useRef<Set<string>>(new Set());
  const radarExitTimersRef = useRef<Map<string, number>>(new Map());
  const radarHydratedRef = useRef(false);
  const sweepAngleRef = useRef(-Math.PI / 2);

  const beginRadarExit = (id: string) => {
    if (!radarDevicesRef.current[id] || radarExitTimersRef.current.has(id)) return;
    pendingRadarExitIdsRef.current.delete(id);
    setRadarExitingIds((current) => new Set(current).add(id));
    const exitTimer = window.setTimeout(() => {
      delete radarDevicesRef.current[id];
      pendingRadarDevicesRef.current.delete(id);
      pendingRadarRevealAtRef.current.delete(id);
      pendingRadarExitIdsRef.current.delete(id);
      radarPlacementsRef.current.delete(id);
      radarExitTimersRef.current.delete(id);
      setRadarDevices({ ...radarDevicesRef.current });
      setRadarExitingIds((current) => {
        const nextIds = new Set(current);
        nextIds.delete(id);
        return nextIds;
      });
    }, radarFadeDurationMs + 50);
    radarExitTimersRef.current.set(id, exitTimer);
  };

  useEffect(() => {
    try {
      const stored = JSON.parse(window.localStorage.getItem('wireless-lab-starred-devices') ?? '[]');
      if (Array.isArray(stored)) setStarredDeviceIds(new Set(stored.filter((id): id is string => typeof id === 'string')));
    } catch { /* Ignore invalid local preference data. */ }
  }, []);

  useEffect(() => {
    const clearSelectionFromBlankArea = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.closest('[data-device-card], button, input, summary, details, a, [role="tab"]')) return;
      setSelectedDeviceId(null);
    };
    document.addEventListener('pointerdown', clearSelectionFromBlankArea);
    return () => document.removeEventListener('pointerdown', clearSelectionFromBlankArea);
  }, []);

  useEffect(() => {
    let active = true;
    let fetching = false;
    const exitTimers = radarExitTimersRef.current;
    const pendingExitIds = pendingRadarExitIdsRef.current;
    const fetchState = async () => {
      if (fetching) return;
      fetching = true;
      try {
        const response = await fetch(`${apiBase}/api/state`, { cache: 'no-store' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const state = await response.json() as { is_scanning: boolean; error?: string | null; wifi_error?: string | null; devices: Array<{
          id: string; name: string; rssi?: number | null; tx_power?: number | null; service_uuids?: string[];
          manufacturer_data?: Record<string, string>; service_data?: Record<string, string>; raw_sections?: Array<{ source: string; type: string; data: string }>;
          platform_metadata?: SeenDevice['platformMetadata']; last_seen: number; packets: number;
          kind?: 'ble' | 'classic' | 'paired'; is_connected?: boolean; is_paired?: boolean; is_present?: boolean;
          device_information_id?: string; bluetooth_protocol?: 'classic' | 'le'; manufacturer?: string | null;
          model_id?: string | null; model_name?: string | null; categories?: string[]; protocol_id?: string | null;
          signal_strength?: number | null; container_id?: string | null;
        }>; wifi_networks?: Array<{ id: string; ssid: string; bssid: string; signal_percent?: number | null; rssi?: number | null; rssi_source?: string; radio_type?: string; band?: string; channel?: number | string | null; authentication?: string; encryption?: string; last_seen: number; phy_id?: number; phy_type?: string; bss_type?: string; in_reg_domain?: boolean; beacon_period_tu?: number; timestamp?: number; host_timestamp?: number; capability_value?: number; capability_flags?: string[]; center_frequency_khz?: number; supported_rates_mbps?: number[]; information_elements_size?: number; information_elements_raw?: string; information_elements?: WifiInformationElement[]; interface?: string; native_detail_error?: string; router_brand?: string; router_model?: string; vendor_source?: string; bssid_vendor?: string; bssid_vendor_comment?: string; vendor_ouis?: string[]; wps_identity?: Record<string, string> }> };
        if (!active) return;
        const next: Record<string, SeenDevice> = {};
        const receivedAt = Date.now();
        for (const device of state.devices) {
          const manufacturerData = device.manufacturer_data ?? {};
          const kind = device.kind ?? 'ble';
          const lastSeen = device.last_seen;
          next[device.id] = {
            id: device.id, name: device.name, rssi: device.rssi ?? null, txPower: device.tx_power ?? null,
            uuids: device.service_uuids ?? [], manufacturerIds: Object.keys(manufacturerData).map(Number),
            manufacturerData, serviceData: device.service_data ?? {}, rawSections: device.raw_sections ?? [], platformMetadata: device.platform_metadata ?? [], lastSeen, packets: device.packets,
            kind, active: deviceIsActive(kind, lastSeen, receivedAt), connected: device.is_connected ?? false, paired: device.is_paired ?? kind === 'paired',
            present: device.is_present ?? kind === 'ble', bluetoothProtocol: device.bluetooth_protocol ?? (kind === 'ble' ? 'le' : kind === 'classic' ? 'classic' : null),
            deviceInformationId: device.device_information_id ?? '', windowsManufacturer: device.manufacturer ?? '', modelId: device.model_id ?? '',
            modelName: device.model_name ?? '', categories: device.categories ?? [], protocolId: device.protocol_id ?? '',
            signalStrength: device.signal_strength ?? null, containerId: device.container_id ?? '',
          };
        }
        for (const network of state.wifi_networks ?? []) {
          const lastSeen = network.last_seen;
          next[network.id] = {
            id: network.id, name: network.ssid || '隐藏网络', rssi: network.rssi ?? null, txPower: null,
            uuids: [], manufacturerIds: [], manufacturerData: {}, serviceData: {}, rawSections: [], platformMetadata: [],
            lastSeen, packets: 1, kind: 'wifi', active: deviceIsActive('wifi', lastSeen, receivedAt), connected: false, paired: false,
            present: true, bluetoothProtocol: null, deviceInformationId: '', windowsManufacturer: '', modelId: '', modelName: '', categories: [], protocolId: '', signalStrength: null, containerId: '',
            wifi: {
              ssid: network.ssid || '隐藏网络', bssid: network.bssid, signalPercent: network.signal_percent ?? null,
              radioType: network.radio_type && network.radio_type !== '未知' ? network.radio_type : network.phy_type ?? '未知', band: network.band ?? '未知', channel: network.channel ?? null,
              authentication: network.authentication ?? '未知', encryption: network.encryption ?? '未知', exactRssi: network.rssi_source === 'Windows Native Wi-Fi',
              phyId: network.phy_id ?? null, phyType: network.phy_type ?? '未知', bssType: network.bss_type ?? '未知', inRegDomain: network.in_reg_domain ?? null,
              beaconPeriodTu: network.beacon_period_tu ?? null, timestamp: network.timestamp ?? null, hostTimestamp: network.host_timestamp ?? null,
              capabilityValue: network.capability_value ?? null, capabilityFlags: network.capability_flags ?? [], centerFrequencyKhz: network.center_frequency_khz ?? null,
              supportedRatesMbps: network.supported_rates_mbps ?? [], informationElementsSize: network.information_elements_size ?? null,
              informationElementsRaw: network.information_elements_raw ?? '', informationElements: network.information_elements ?? [],
              interfaceName: network.interface ?? '', nativeDetailError: network.native_detail_error ?? '',
              routerBrand: network.router_brand ?? '', routerModel: network.router_model ?? '', vendorSource: network.vendor_source ?? '未识别',
              bssidVendor: network.bssid_vendor ?? '', bssidVendorComment: network.bssid_vendor_comment ?? '',
              vendorOuis: network.vendor_ouis ?? [], wpsIdentity: network.wps_identity ?? {},
            },
          };
        }
        const retained = { ...next };
        for (const previous of Object.values(retainedDevicesRef.current)) {
          if (!retained[previous.id]) retained[previous.id] = { ...previous, active: false };
        }
        retainedDevicesRef.current = retained;
        setDevices(retained); setScanning(state.is_scanning); setBackendConnected(true);
        const visibleNext = Object.fromEntries(Object.entries(next).filter(([, device]) => device.active));
        // A browser refresh must replay the radar sweep instead of painting the
        // backend's cached signals immediately. Prime every active signal as
        // pending even if the first poll catches the scanner briefly stopped;
        // they will appear when scanning starts/resumes and the sweep crosses.
        if (!radarHydratedRef.current) {
          radarHydratedRef.current = true;
          sweepAngleRef.current = -Math.PI / 2;
          radarDevicesRef.current = {};
          pendingRadarDevicesRef.current.clear();
          pendingRadarRevealAtRef.current.clear();
          pendingRadarExitIdsRef.current.clear();
          for (const exitTimer of radarExitTimersRef.current.values()) window.clearTimeout(exitTimer);
          radarExitTimersRef.current.clear();
          setRadarExitingIds(new Set());
          radarPlacementsRef.current.clear();
          radarOrderRef.current.value = 0;
          for (const device of Object.values(visibleNext)) {
            const order = radarOrderRef.current.value++;
            const group = radarGroupFor(device);
            radarPlacementsRef.current.set(device.id, {
              angle: mostOpenRadarAngle(radarPlacementsRef.current, group),
              order,
              group,
              layoutVersion: radarLayoutVersion,
              lastRssi: undefined,
            });
            pendingRadarDevicesRef.current.set(device.id, device);
            const distance = normalizeAngle(radarPlacementsRef.current.get(device.id)!.angle - sweepAngleRef.current);
            pendingRadarRevealAtRef.current.set(device.id, performance.now() + 120 + distance / fullTurn * 4000);
          }
          setRadarDevices({});
        } else {
          radarHydratedRef.current = true;
          const displayed = radarDevicesRef.current;
          let radarChanged = false;
          for (const id of Object.keys(displayed)) {
            if (visibleNext[id]) {
              pendingRadarExitIdsRef.current.delete(id);
              const exitTimer = radarExitTimersRef.current.get(id);
              if (exitTimer !== undefined) {
                window.clearTimeout(exitTimer);
                radarExitTimersRef.current.delete(id);
                setRadarExitingIds((current) => {
                  const nextIds = new Set(current);
                  nextIds.delete(id);
                  return nextIds;
                });
              }
              if (!state.is_scanning) {
                displayed[id] = visibleNext[id];
                radarChanged = true;
              }
              continue;
            }
            if (radarExitTimersRef.current.has(id) || pendingRadarExitIdsRef.current.has(id)) continue;
            if (state.is_scanning && radarPlacementsRef.current.has(id)) pendingRadarExitIdsRef.current.add(id);
            else beginRadarExit(id);
          }
          for (const id of radarPlacementsRef.current.keys()) {
            if (visibleNext[id] || displayed[id]) continue;
            pendingRadarDevicesRef.current.delete(id);
            pendingRadarRevealAtRef.current.delete(id);
            radarPlacementsRef.current.delete(id);
          }
          for (const device of Object.values(visibleNext)) {
            if (displayed[device.id]) {
              if (state.is_scanning) pendingRadarDevicesRef.current.set(device.id, device);
              continue;
            }
            if (!state.is_scanning) {
              displayed[device.id] = device;
              radarChanged = true;
              continue;
            }
            if (pendingRadarDevicesRef.current.has(device.id)) {
              pendingRadarDevicesRef.current.set(device.id, device);
              continue;
            }
            const order = radarOrderRef.current.value++;
            const group = radarGroupFor(device);
            radarPlacementsRef.current.set(device.id, {
              angle: mostOpenRadarAngle(radarPlacementsRef.current, group),
              order,
              group,
              layoutVersion: radarLayoutVersion,
              lastRssi: undefined,
            });
            pendingRadarDevicesRef.current.set(device.id, device);
          }
          if (radarChanged) setRadarDevices({ ...displayed });
        }
        setWifiError(state.wifi_error ?? '');
        setError(state.error ?? '');
      } catch {
        if (!active) return;
        setBackendConnected(false); setScanning(false);
        setError('请先双击“启动BLE扫描器.cmd”，并保持命令窗口开启。');
      } finally {
        fetching = false;
      }
    };
    void fetchState();
    const timer = window.setInterval(() => { void fetchState(); }, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
      for (const exitTimer of exitTimers.values()) window.clearTimeout(exitTimer);
      exitTimers.clear();
      pendingExitIds.clear();
    };
  }, []);

  useEffect(() => {
    if (!scanning) {
      if (radarSweepRef.current) radarSweepRef.current.style.transform = `rotate(${sweepAngleRef.current + Math.PI / 2}rad)`;
      return;
    }
    let animationFrame = 0;
    let previousTime = performance.now();
    const animateSweep = (now: number) => {
      const previousAngle = sweepAngleRef.current;
      const elapsed = Math.min(100, now - previousTime);
      previousTime = now;
      sweepAngleRef.current = normalizeAngle(previousAngle + elapsed / 4000 * fullTurn);
      if (radarSweepRef.current) {
        radarSweepRef.current.style.transform = `rotate(${sweepAngleRef.current + Math.PI / 2}rad)`;
      }
      if (pendingRadarDevicesRef.current.size) {
        let radarChanged = false;
        for (const [id, device] of pendingRadarDevicesRef.current) {
          const placement = radarPlacementsRef.current.get(id);
          const scheduledReveal = pendingRadarRevealAtRef.current.get(id);
          const shouldReveal = scheduledReveal === undefined
            ? sweepCrossedAngle(previousAngle, sweepAngleRef.current, placement?.angle ?? 0)
            : now >= scheduledReveal;
          if (!placement || !shouldReveal) continue;
          radarDevicesRef.current[id] = device;
          pendingRadarDevicesRef.current.delete(id);
          pendingRadarRevealAtRef.current.delete(id);
          radarChanged = true;
        }
        if (radarChanged) setRadarDevices({ ...radarDevicesRef.current });
      }
      if (pendingRadarExitIdsRef.current.size) {
        for (const id of pendingRadarExitIdsRef.current) {
          const placement = radarPlacementsRef.current.get(id);
          if (!placement || !sweepCrossedAngle(previousAngle, sweepAngleRef.current, placement.angle)) continue;
          beginRadarExit(id);
        }
      }
      animationFrame = requestAnimationFrame(animateSweep);
    };
    animationFrame = requestAnimationFrame(animateSweep);
    return () => cancelAnimationFrame(animationFrame);
  }, [scanning]);

  const filteredDevices = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return Object.values(devices)
      .filter((device) => {
        const matchesQuery = !needle || device.name.toLowerCase().includes(needle) || device.id.toLowerCase().includes(needle) || device.wifi?.routerBrand.toLowerCase().includes(needle) || device.wifi?.routerModel.toLowerCase().includes(needle);
        if (scanMode === 'wifi') {
          const matchesBand = wifiBandFilter === 'all' || device.wifi?.band === wifiBandFilter;
          return matchesQuery && device.kind === 'wifi' && matchesBand;
        }
        const matchesTab = device.kind !== 'wifi' && (deviceFilter === 'all' || device.kind === deviceFilter);
        return matchesQuery && matchesTab;
      })
      .sort((a, b) => Number(b.active) - Number(a.active) || Number(starredDeviceIds.has(b.id)) - Number(starredDeviceIds.has(a.id)) || (b.rssi ?? -999) - (a.rssi ?? -999));
  }, [devices, query, deviceFilter, scanMode, wifiBandFilter, starredDeviceIds]);
  const filteredRadarDevices = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return Object.values(radarDevices)
      .filter((device) => {
        const matchesQuery = !needle || device.name.toLowerCase().includes(needle) || device.id.toLowerCase().includes(needle) || device.wifi?.routerBrand.toLowerCase().includes(needle) || device.wifi?.routerModel.toLowerCase().includes(needle);
        if (scanMode === 'wifi') {
          const matchesBand = wifiBandFilter === 'all' || device.wifi?.band === wifiBandFilter;
          return matchesQuery && device.kind === 'wifi' && matchesBand;
        }
        return matchesQuery && device.kind !== 'wifi' && device.rssi !== null && (deviceFilter === 'all' || device.kind === deviceFilter);
      })
      .sort((a, b) => Number(starredDeviceIds.has(b.id)) - Number(starredDeviceIds.has(a.id)) || (b.rssi ?? -999) - (a.rssi ?? -999));
  }, [radarDevices, query, deviceFilter, scanMode, wifiBandFilter, starredDeviceIds]);
  const list = useMemo(
    () => selectedDeviceId ? filteredDevices.filter((device) => device.id === selectedDeviceId) : filteredDevices,
    [filteredDevices, selectedDeviceId],
  );
  const activeDeviceCount = useMemo(() => filteredDevices.filter((device) => device.active).length, [filteredDevices]);
  const inactiveDeviceCount = filteredDevices.length - activeDeviceCount;
  const radarItems = useMemo(() => radarLayout(filteredRadarDevices, radarPlacementsRef.current, radarOrderRef.current), [filteredRadarDevices]);
  const spectrumMessage = useMemo(() => {
    if (!backendConnected) return '正在连接本地 Python 无线扫描器';
    if (scanMode === 'wifi') {
      if (!scanning) return '扫描已停止 · 附近 Wi-Fi 接入点';
      if (wifiError) return 'Wi-Fi 扫描等待 Windows 位置权限';
      return '正在主动扫描频道并读取 Windows WLAN 接入点';
    }
    const labels: Record<DeviceFilter, string> = {
      all: '全部可见蓝牙设备',
      ble: 'BLE 广播',
      classic: '经典蓝牙可发现设备',
      paired: 'Windows 已配对设备',
    };
    if (!scanning) return `扫描已停止 · ${labels[deviceFilter]}`;
    const active: Record<DeviceFilter, string> = {
      all: '正在汇总全部可见蓝牙设备',
      ble: '正在监听 BLE 广播',
      classic: '正在查找经典蓝牙可发现设备',
      paired: '正在读取 Windows 已配对设备',
    };
    return active[deviceFilter];
  }, [backendConnected, scanning, deviceFilter, scanMode, wifiError]);

  const startScan = async () => {
    setError('');
    try {
      const response = await fetch(`${apiBase}/api/scan/start`, { method: 'POST' });
      if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { detail?: string };
        throw new Error(body.detail || `HTTP ${response.status}`);
      }
      setScanning(true);
    } catch (reason) {
      setScanning(false); setError(reason instanceof Error ? reason.message : '未能启动本地无线扫描。');
    }
  };

  const stopScan = async () => {
    try { await fetch(`${apiBase}/api/scan/stop`, { method: 'POST' }); }
    finally { setScanning(false); }
  };

  const clearDevices = async () => {
    for (const exitTimer of radarExitTimersRef.current.values()) window.clearTimeout(exitTimer);
    radarExitTimersRef.current.clear();
    pendingRadarExitIdsRef.current.clear();
    setRadarExitingIds(new Set());
    setDeviceServiceDetails({});
    setDeviceServiceErrors({});
    setDevices({}); setRadarDevices({}); retainedDevicesRef.current = {}; radarDevicesRef.current = {}; pendingRadarDevicesRef.current.clear(); pendingRadarRevealAtRef.current.clear(); radarPlacementsRef.current.clear(); radarOrderRef.current.value = 0; setSelectedDeviceId(null);
    try { await fetch(`${apiBase}/api/devices/clear`, { method: 'POST' }); } catch { /* offline state is already shown */ }
  };

  const toggleStarredDevice = (id: string) => {
    setStarredDeviceIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      try { window.localStorage.setItem('wireless-lab-starred-devices', JSON.stringify([...next])); } catch { /* Local persistence is optional. */ }
      return next;
    });
  };

  const loadDeviceServices = async (id: string) => {
    setDeviceServiceLoadingId(id);
    setDeviceServiceErrors((current) => ({ ...current, [id]: '' }));
    try {
      const response = await fetch(`${apiBase}/api/devices/${encodeURIComponent(id)}/services`, { method: 'POST' });
      const result = await response.json() as DeviceServiceDetails & { detail?: string };
      if (!response.ok) throw new Error(result.detail || `HTTP ${response.status}`);
      setDeviceServiceDetails((current) => ({ ...current, [id]: result }));
    } catch (reason) {
      setDeviceServiceErrors((current) => ({ ...current, [id]: reason instanceof Error ? reason.message : '读取设备服务失败。' }));
    } finally {
      setDeviceServiceLoadingId((current) => current === id ? null : current);
    }
  };

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto w-full max-w-6xl px-5 py-6 sm:px-8 sm:py-9">
        <header className="mb-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-2xl border border-[#6B5A4D]/20 bg-[#D1C0A7] text-[#6B5A4D]"><Radar className="size-5" /></div>
            <div><p className="font-mono text-[10px] tracking-[0.24em] text-[#6B5A4D]/70">WIRELESS LAB</p><h1 className="text-lg font-semibold tracking-tight">附近无线雷达</h1></div>
          </div>
          <Badge variant="outline" className="border-[#6B5A4D]/15 bg-[#D1C0A7]/55 px-3 text-[#6B5A4D]">
            <span className={`size-1.5 rounded-full ${backendConnected ? 'bg-[#6B5A4D]' : 'bg-[#AFA391]'}`} />{backendConnected ? 'Python 已连接' : '扫描器离线'}
          </Badge>
        </header>

        <div className="mb-5 grid w-full grid-cols-2 gap-1 rounded-[22px] bg-[#D1C0A7]/55 p-1 sm:w-80">
          <button type="button" onClick={() => { setScanMode('bluetooth'); setSelectedDeviceId(null); }} className={`flex h-10 items-center justify-center gap-2 rounded-[18px] text-sm transition-colors ${scanMode === 'bluetooth' ? 'bg-[#F9EED8] font-medium text-[#6B5A4D] shadow-sm' : 'text-[#6B5A4D]/65 hover:text-[#6B5A4D]'}`}><Bluetooth className="size-4" />蓝牙</button>
          <button type="button" onClick={() => { setScanMode('wifi'); setSelectedDeviceId(null); }} className={`flex h-10 items-center justify-center gap-2 rounded-[18px] text-sm transition-colors ${scanMode === 'wifi' ? 'bg-[#F9EED8] font-medium text-[#6B5A4D] shadow-sm' : 'text-[#6B5A4D]/65 hover:text-[#6B5A4D]'}`}><Wifi className="size-4" />Wi-Fi</button>
        </div>

        <section className="space-y-5">
          <div className="overflow-hidden rounded-[28px] border border-[#6B5A4D]/15 bg-card shadow-2xl shadow-[#6B5A4D]/15">
            <div className="relative min-h-[700px] overflow-hidden border-b border-[#6B5A4D]/15 bg-[#D1C0A7] p-6 sm:min-h-[740px] sm:p-8 lg:min-h-[820px]">
              <div className="absolute left-1/2 top-[44%] size-[min(88vw,500px)] -translate-x-1/2 -translate-y-1/2 select-none sm:size-[560px] lg:top-1/2 lg:size-[720px]" aria-label="无线雷达">
                <svg className="absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" aria-hidden="true">
                  <defs><pattern id="radar-grid-pattern" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M 5 0 L 0 0 0 5" fill="none" stroke="#6B5A4D" strokeOpacity="0.09" strokeWidth="0.22" vectorEffect="non-scaling-stroke" /></pattern><clipPath id="radar-circle-clip"><circle cx="50" cy="50" r="50" /></clipPath></defs>
                  <rect width="100" height="100" fill="url(#radar-grid-pattern)" clipPath="url(#radar-circle-clip)" />
                  {[{ radius: 50, label: '−100 dBm' }, { radius: 37, label: '−80 dBm' }, { radius: 24, label: '−55 dBm' }, { radius: 11, label: '−35 dBm' }].map(({ radius, label }) => <g key={radius}><circle cx="50" cy="50" r={radius} fill="none" stroke="#6B5A4D" strokeOpacity="0.2" strokeWidth="0.28" vectorEffect="non-scaling-stroke" /><text x="51.5" y={Math.max(1.8, 50 - radius + 0.75)} fill="#6B5A4D" fillOpacity="0.2" fontSize="1.8" fontFamily="monospace">{label}</text></g>)}
                  <line x1="0" y1="50" x2="100" y2="50" stroke="#6B5A4D" strokeOpacity="0.12" strokeWidth="0.25" vectorEffect="non-scaling-stroke" />
                  <line x1="50" y1="0" x2="50" y2="100" stroke="#6B5A4D" strokeOpacity="0.12" strokeWidth="0.25" vectorEffect="non-scaling-stroke" />
                </svg>
                <div ref={radarSweepRef} className={`radar-sweep absolute inset-0 rounded-full will-change-transform ${scanning ? '' : 'opacity-25'}`} />
                {radarItems.map(({ device, point, label, labelLeft, labelTop }) => {
                  const selected = selectedDeviceId === device.id;
                  const starred = starredDeviceIds.has(device.id);
                  const outsideOuterRing = device.rssi !== null && device.rssi < -100;
                  const exiting = radarExitingIds.has(device.id);
                  const radarOpacity = exiting ? 0 : outsideOuterRing ? 0.75 : 1;
                  const radarLayer = selected ? 'z-50' : starred ? 'z-40' : 'z-20';
                  return <div key={device.id}>
                    <button type="button" onClick={() => setSelectedDeviceId((current) => current === device.id ? null : device.id)} title={`${device.name} · ${device.rssi ?? '—'} dBm（点击选择）`} aria-label={`选择 ${device.name} 信号点`} aria-pressed={selected} className={`radar-device-enter absolute ${radarLayer} -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#6B5A4D] transition-all ease-out ${selected ? 'size-4 border-2 border-[#F9EED8] shadow-[0_0_0_5px_rgb(249_238_216/45%),0_0_18px_6px_rgb(107_90_77/45%)]' : starred ? 'size-4 border-2 border-[#F9EED8] shadow-[0_0_0_4px_rgb(249_238_216/35%),0_0_14px_4px_rgb(107_90_77/35%)]' : 'size-3 shadow-[0_0_12px_3px_rgb(107_90_77/30%)] hover:scale-125'}`} style={{ left: `${point.left}%`, top: `${point.top}%`, opacity: radarOpacity, transitionDuration: `${radarFadeDurationMs}ms` }} />
                    <button type="button" onClick={() => setSelectedDeviceId((current) => current === device.id ? null : device.id)} title={`${device.name} · ${device.rssi ?? '—'} dBm（点击筛选）`} aria-pressed={selected} className={`radar-device-enter absolute ${radarLayer} -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-lg border px-2 py-1 font-mono text-[9px] shadow-sm backdrop-blur-sm transition-[left,top,background-color,border-color,color,opacity] ease-out ${selected ? 'border-[#6B5A4D] bg-[#6B5A4D] text-[#F9EED8]' : starred ? 'border-[#6B5A4D]/45 bg-[#F9EED8] font-semibold text-[#6B5A4D] shadow-md' : 'border-[#6B5A4D]/15 bg-[#F9EED8]/90 text-[#6B5A4D] hover:bg-[#F9EED8]'}`} style={{ left: `${labelLeft}%`, top: `${labelTop}%`, opacity: radarOpacity, transitionDuration: `${radarFadeDurationMs}ms` }}>{starred ? '★ ' : ''}{label}-{device.rssi === null ? '—' : Math.abs(device.rssi)}dBm</button>
                  </div>;
                })}
              </div>
              <div className="relative z-20 flex items-start justify-between gap-4">
                <div><p className="font-mono text-xs uppercase tracking-[0.18em] text-[#6B5A4D]/65">Live spectrum</p><p className="mt-1 text-sm text-[#6B5A4D]/85">{spectrumMessage}</p></div>
                <div className="flex flex-col items-end gap-2"><Badge className={scanning ? 'bg-[#6B5A4D]/12 text-[#6B5A4D]' : 'bg-[#AFA391]/35 text-[#6B5A4D]'}><Radio className={scanning ? 'animate-pulse' : ''} />{scanning ? '监听中' : '待机'}</Badge></div>
              </div>
              <div className="absolute bottom-7 left-1/2 z-20 flex -translate-x-1/2 gap-3">
                {scanning ? (
                  <Button onClick={stopScan} size="lg" className="h-11 rounded-full bg-[#F9EED8] px-5 text-[#6B5A4D] hover:bg-[#F9EED8]/85"><CircleStop />停止扫描</Button>
                ) : (
                  <Button onClick={startScan} size="lg" className="h-11 rounded-full bg-[#6B5A4D] px-5 text-[#F9EED8] hover:bg-[#6B5A4D]/90">{scanMode === 'wifi' ? <Wifi /> : <Bluetooth />}开始扫描</Button>
                )}
                <Button onClick={clearDevices} variant="outline" size="icon-lg" aria-label="清空结果" className="size-11 rounded-full border-[#6B5A4D]/15 bg-[#AFA391]/30 hover:bg-[#AFA391]/50"><RefreshCw /></Button>
              </div>
            </div>

            <div className="p-5 sm:p-6">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div><h2 className="font-semibold">{scanMode === 'wifi' ? '发现的 Wi-Fi' : '发现的设备'}</h2><p className="mt-0.5 text-xs text-muted-foreground">当前 {activeDeviceCount} {scanMode === 'wifi' ? '个接入点' : '台'}{inactiveDeviceCount ? ` · 已消失 ${inactiveDeviceCount}` : ''}{selectedDeviceId ? ' · 已选中 1 个' : ''}</p></div>
                <label className="flex h-9 items-center gap-2 rounded-xl border border-[#6B5A4D]/15 bg-[#D1C0A7]/35 px-3 text-sm focus-within:border-[#6B5A4D]/45"><Search className="size-4 text-muted-foreground" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={scanMode === 'wifi' ? '筛选 SSID、品牌或 BSSID' : '筛选名称或 ID'} className="w-48 bg-transparent text-sm outline-none placeholder:text-muted-foreground" /></label>
              </div>
              {scanMode === 'bluetooth' ? <Tabs value={deviceFilter} onValueChange={(value) => { setDeviceFilter(value as DeviceFilter); setSelectedDeviceId(null); }} className="mb-5 mt-1">
                <TabsList className="grid !h-12 w-full grid-cols-4 items-center gap-1 overflow-hidden rounded-[24px] bg-[#D1C0A7]/55 p-1.5">
                  <TabsTrigger value="all" className="h-9 min-w-0 rounded-[18px] px-1.5 text-xs data-active:bg-[#F9EED8] sm:px-3">全部</TabsTrigger>
                  <TabsTrigger value="ble" className="h-9 min-w-0 rounded-[18px] px-1.5 text-xs data-active:bg-[#F9EED8] sm:px-3">BLE</TabsTrigger>
                  <TabsTrigger value="classic" className="h-9 min-w-0 rounded-[18px] px-1.5 text-xs data-active:bg-[#F9EED8] sm:px-3">可发现</TabsTrigger>
                  <TabsTrigger value="paired" className="h-9 min-w-0 rounded-[18px] px-1.5 text-xs data-active:bg-[#F9EED8] sm:px-3">已配对</TabsTrigger>
                </TabsList>
              </Tabs> : <div className="mb-5 mt-1 space-y-2">
                <Tabs value={wifiBandFilter} onValueChange={(value) => { setWifiBandFilter(value as WifiBandFilter); setSelectedDeviceId(null); }}>
                  <TabsList className="grid !h-12 w-full grid-cols-3 items-center gap-1 overflow-hidden rounded-[24px] bg-[#D1C0A7]/55 p-1.5">
                    <TabsTrigger value="all" className="h-9 min-w-0 rounded-[18px] px-2 text-xs data-active:bg-[#F9EED8] sm:px-3">全部</TabsTrigger>
                    <TabsTrigger value="2.4 GHz" className="h-9 min-w-0 rounded-[18px] px-2 text-xs data-active:bg-[#F9EED8] sm:px-3">2.4 GHz</TabsTrigger>
                    <TabsTrigger value="5 GHz" className="h-9 min-w-0 rounded-[18px] px-2 text-xs data-active:bg-[#F9EED8] sm:px-3">5 GHz</TabsTrigger>
                  </TabsList>
                </Tabs>
                <div className="flex items-center justify-between px-1 text-[10px] text-[#6B5A4D]/65 sm:text-xs">
                  <span>{wifiBandFilter === 'all' ? '全部附近 Wi-Fi 接入点' : `${wifiBandFilter} 接入点`}</span>
                  <span className="font-mono">主动扫描 · 约每 15 秒刷新</span>
                </div>
              </div>}
              {error && <div role="alert" className="mb-4 rounded-xl border border-[#6B5A4D]/20 bg-[#D1C0A7]/45 p-3 text-sm leading-6 text-[#6B5A4D]">{error}</div>}
              {scanMode === 'wifi' && wifiError && <div role="alert" className="mb-4 rounded-xl border border-[#6B5A4D]/20 bg-[#D1C0A7]/45 p-3 text-sm leading-6 text-[#6B5A4D]"><p className="font-medium">Wi-Fi 扫描需要 Windows 位置权限</p><p className="mt-1 text-xs text-[#6B5A4D]/75">{wifiError}</p></div>}
              {list.length ? <div className="space-y-2">{list.map((device) => {
                if (device.kind === 'wifi' && device.wifi) {
                  const wifi = device.wifi;
                  const selected = selectedDeviceId === device.id;
                  const starred = starredDeviceIds.has(device.id);
                  const inactive = !device.active;
                  return <article key={device.id} data-device-card role="button" tabIndex={0} aria-expanded={selected} onClick={() => setSelectedDeviceId((current) => current === device.id ? null : device.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedDeviceId((current) => current === device.id ? null : device.id); } }} className={`grid cursor-pointer gap-3 rounded-2xl border p-4 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#6B5A4D]/35 sm:grid-cols-[1fr_auto] sm:items-center ${inactive ? 'opacity-75' : ''} ${selected ? 'border-[#6B5A4D]/40 bg-[#D1C0A7]/45 shadow-sm' : starred ? 'border-[#6B5A4D]/30 bg-[#D1C0A7]/32 shadow-sm' : 'border-[#6B5A4D]/10 bg-[#D1C0A7]/18 hover:bg-[#D1C0A7]/35'}`}>
                    <div className="flex min-w-0 items-center gap-3"><div className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#AFA391]/35 text-[#6B5A4D]"><Wifi className="size-5" /></div><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="truncate text-sm font-medium">{wifi.ssid}</h3>{inactive && <Badge className="bg-[#AFA391]/45 text-[10px] text-[#6B5A4D]">已消失</Badge>}{wifi.routerBrand && <Badge className="bg-[#6B5A4D]/12 text-[10px] text-[#6B5A4D]">{wifi.routerBrand}</Badge>}<Badge className="bg-[#D1C0A7]/55 text-[10px] text-[#6B5A4D]">{wifi.band}</Badge><Badge className="bg-[#AFA391]/35 text-[10px] text-[#6B5A4D]">{wifi.radioType}</Badge></div><p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">BSSID {wifi.bssid} · {timeLabel(device.lastSeen)}</p><p className="mt-1 truncate text-[10px] text-[#6B5A4D]/70">{wifi.routerModel ? `${wifi.routerModel} · ` : ''}频道 {wifi.channel ?? '未知'} · {wifi.authentication} · {wifi.encryption}</p></div></div>
                    <div className="flex items-center justify-between gap-3 pl-[52px] sm:justify-end sm:pl-0"><div className="flex items-center gap-3"><Signal className="size-4 text-[#6B5A4D]" /><div className="text-right"><p className="font-mono text-sm">{wifi.signalPercent ?? '—'}%</p><p className="text-[10px] text-muted-foreground">{wifi.exactRssi ? '' : '约 '}{device.rssi ?? '—'} dBm</p></div></div><button type="button" onClick={(event) => { event.stopPropagation(); toggleStarredDevice(device.id); }} onKeyDown={(event) => event.stopPropagation()} aria-label={starred ? `取消星标 ${wifi.ssid}` : `星标 ${wifi.ssid}`} aria-pressed={starred} title={starred ? '取消星标' : '星标'} className={`grid size-9 shrink-0 place-items-center rounded-full border transition-colors ${starred ? 'border-[#6B5A4D] bg-[#6B5A4D] text-[#F9EED8]' : 'border-[#6B5A4D]/15 bg-[#F9EED8]/55 text-[#6B5A4D] hover:bg-[#F9EED8]'}`}><Star className={`size-4 ${starred ? 'fill-current' : ''}`} /></button></div>
                    {selected && <div className="col-span-full mt-1 grid gap-3 border-t border-[#6B5A4D]/12 pt-4 text-xs sm:grid-cols-2">
                      <div className="rounded-xl bg-[#F9EED8]/50 p-3"><p className="mb-1 font-medium">路由器识别</p><p className="break-all font-mono text-[10px] leading-5 text-muted-foreground">品牌 {wifi.routerBrand || '未识别'}<br />型号/设备名 {wifi.routerModel || '未提供'}<br />识别来源 {wifi.vendorSource}<br />BSSID 注册厂商 {wifi.bssidVendor || '本地 OUI 库未命中'}<br />厂商 OUI {wifi.vendorOuis.join('、') || '未提供'}{wifi.bssidVendorComment && <><br />注册备注 {wifi.bssidVendorComment}</>}</p><p className="mt-3 border-t border-[#6B5A4D]/10 pt-3 text-[10px] leading-5 text-[#6B5A4D]/70">品牌优先取 Beacon 的 WPS 制造商字段；没有时才使用 BSSID 的注册厂商。它可能是代工厂或网络设备芯片厂商，不一定等于零售品牌。</p></div>
                      <div className="rounded-xl bg-[#F9EED8]/50 p-3"><p className="mb-1 font-medium">接入点与信号</p><p className="break-all font-mono text-[10px] leading-5 text-muted-foreground">SSID {wifi.ssid}<br />BSSID {wifi.bssid}<br />网卡 {wifi.interfaceName || '未提供'}<br />信号质量 {wifi.signalPercent ?? '—'}%<br />{wifi.exactRssi ? '原生' : '估算'} RSSI {device.rssi ?? '—'} dBm<br />中心频率 {wifi.centerFrequencyKhz ? `${wifi.centerFrequencyKhz / 1000} MHz` : '未提供'}<br />频段 {wifi.band} · 频道 {wifi.channel ?? '未知'}</p></div>
                      <div className="rounded-xl bg-[#F9EED8]/50 p-3"><p className="mb-1 font-medium">Beacon 固定字段</p><p className="break-all font-mono text-[10px] leading-5 text-muted-foreground">BSS 类型 {wifi.bssType}<br />PHY {wifi.phyType}{wifi.phyId === null ? '' : `（ID ${wifi.phyId}）`}<br />Beacon 间隔 {wifi.beaconPeriodTu ?? '未提供'} TU{wifi.beaconPeriodTu === null ? '' : ` ≈ ${(wifi.beaconPeriodTu * 1.024).toFixed(2)} ms`}<br />能力值 {wifi.capabilityValue === null ? '未提供' : `0x${wifi.capabilityValue.toString(16).padStart(4, '0').toUpperCase()}`}<br />能力位 {wifi.capabilityFlags.join('、') || '无'}<br />受法规域约束 {wifi.inRegDomain === null ? '未提供' : wifi.inRegDomain ? '是' : '否'}<br />AP 时间戳 {wifi.timestamp ?? '未提供'}<br />主机时间戳 {wifi.hostTimestamp ?? '未提供'}</p></div>
                      <div className="rounded-xl bg-[#F9EED8]/50 p-3"><p className="mb-1 font-medium">无线、速率与安全</p><p className="break-all font-mono text-[10px] leading-5 text-muted-foreground">无线标准 {wifi.radioType}<br />PHY 类型 {wifi.phyType}<br />支持速率 {wifi.supportedRatesMbps.length ? `${wifi.supportedRatesMbps.join('、')} Mbps` : '未提供'}<br />身份验证 {wifi.authentication}<br />加密 {wifi.encryption}</p><p className="mt-3 border-t border-[#6B5A4D]/10 pt-3 text-[10px] leading-5 text-[#6B5A4D]/70">Windows 原生 API 返回的 RSSI 也只代表接收强度，不是精确物理距离。</p></div>
                      <div className="rounded-xl bg-[#F9EED8]/50 p-3"><p className="mb-2 font-medium">Beacon / Probe Response 信息元素（{wifi.informationElementsSize ?? 0} 字节）</p>{wifi.informationElements.length ? <div className="max-h-96 space-y-3 overflow-y-auto pr-1 font-mono text-[10px] leading-5 text-muted-foreground">{wifi.informationElements.map((element, index) => <div key={`${element.id}-${index}`} className="border-b border-[#6B5A4D]/10 pb-2 last:border-0"><p className="font-medium text-[#6B5A4D]/85">ID {element.id} · {element.name} · {element.length} 字节{element.truncated ? ' · 已截断' : ''}</p><p className="break-all">原始 {element.data || '空'}<br />解码 {element.decoded}</p></div>)}</div> : <p className="font-mono text-[10px] leading-5 text-muted-foreground">{wifi.nativeDetailError || '当前未获取到信息元素'}</p>}<p className="mt-3 border-t border-[#6B5A4D]/10 pt-3 text-[10px] leading-5 text-[#6B5A4D]/70">Windows 返回最后收到的 Beacon 或 Probe Response 信息元素，系统可能合并两者；这不是包含 802.11 MAC 头和 FCS 的完整原始帧。</p></div>
                      {wifi.informationElementsRaw && <details onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()} className="rounded-xl bg-[#F9EED8]/50 p-3 sm:col-span-2"><summary className="cursor-pointer font-medium">查看完整 IE 原始字节</summary><p className="mt-2 break-all font-mono text-[10px] leading-5 text-muted-foreground">{wifi.informationElementsRaw}</p></details>}
                    </div>}
                  </article>;
                }
                const isApple = device.manufacturerIds.includes(appleCompanyId);
                const selected = selectedDeviceId === device.id;
                const starred = starredDeviceIds.has(device.id);
                const inactive = !device.active;
                const sourceLabel = device.kind === 'ble' ? 'BLE 广播' : device.kind === 'classic' ? '经典蓝牙' : 'Windows 已配对';
                const companyLabels = device.manufacturerIds.map((id) => `${bluetoothCompanyName(id)} (${id})`);
                return <article key={device.id} data-device-card role="button" tabIndex={0} aria-expanded={selected} onClick={() => setSelectedDeviceId((current) => current === device.id ? null : device.id)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedDeviceId((current) => current === device.id ? null : device.id); } }} className={`grid cursor-pointer gap-3 rounded-2xl border p-4 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#6B5A4D]/35 sm:grid-cols-[1fr_auto] sm:items-center ${inactive ? 'opacity-75' : ''} ${selected ? 'border-[#6B5A4D]/40 bg-[#D1C0A7]/45 shadow-sm' : starred ? 'border-[#6B5A4D]/30 bg-[#D1C0A7]/32 shadow-sm' : 'border-[#6B5A4D]/10 bg-[#D1C0A7]/18 hover:bg-[#D1C0A7]/35'}`}>
                  <div className="flex min-w-0 items-center gap-3"><div className="grid size-10 shrink-0 place-items-center rounded-xl bg-[#AFA391]/35 text-[#6B5A4D]"><Bluetooth className="size-5" /></div><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="truncate text-sm font-medium">{device.name}</h3>{device.connected && <Badge className="bg-[#6B5A4D] text-[10px] text-[#F9EED8]">已连接</Badge>}{inactive && <Badge className="bg-[#AFA391]/45 text-[10px] text-[#6B5A4D]">已消失</Badge>}<Badge className="bg-[#D1C0A7]/55 text-[10px] text-[#6B5A4D]">{sourceLabel}</Badge>{device.kind === 'paired' && <Badge className="bg-[#AFA391]/35 text-[10px] text-[#6B5A4D]">{device.bluetoothProtocol === 'le' ? 'BLE' : '经典蓝牙'}</Badge>}{isApple && <Badge className="bg-[#AFA391]/40 text-[10px] text-[#6B5A4D]">Apple 广播</Badge>}</div><p className="mt-1 truncate font-mono text-[10px] text-muted-foreground">{device.id} · {timeLabel(device.lastSeen)}{device.kind === 'paired' ? '' : ` · ${device.packets} 个包`}</p>{device.manufacturerIds.length > 0 && <><p className="mt-1 truncate text-[10px] font-medium text-[#6B5A4D]/80">厂商 {companyLabels.join('、')}</p><p className="mt-1 truncate font-mono text-[10px] text-[#6B5A4D]/55">载荷 {Object.values(device.manufacturerData)[0]?.slice(0, 24) || '无'}</p></>}</div></div>
                  <div className="flex items-center justify-between gap-3 pl-[52px] sm:justify-end sm:pl-0"><div className="flex items-center gap-3"><Signal className="size-4 text-[#6B5A4D]" /><div className="text-right"><p className="font-mono text-sm">{device.rssi === null ? '—' : `${device.rssi} dBm`}</p><p className="text-[10px] text-muted-foreground">{strengthLabel(device.rssi)}</p></div></div><button type="button" onClick={(event) => { event.stopPropagation(); toggleStarredDevice(device.id); }} onKeyDown={(event) => event.stopPropagation()} aria-label={starred ? `取消星标 ${device.name}` : `星标 ${device.name}`} aria-pressed={starred} title={starred ? '取消星标' : '星标'} className={`grid size-9 shrink-0 place-items-center rounded-full border transition-colors ${starred ? 'border-[#6B5A4D] bg-[#6B5A4D] text-[#F9EED8]' : 'border-[#6B5A4D]/15 bg-[#F9EED8]/55 text-[#6B5A4D] hover:bg-[#F9EED8]'}`}><Star className={`size-4 ${starred ? 'fill-current' : ''}`} /></button></div>
                  {selected && <div className="col-span-full mt-1 grid gap-3 border-t border-[#6B5A4D]/12 pt-4 text-xs sm:grid-cols-2">
                    <div className="rounded-xl bg-[#F9EED8]/50 p-3"><p className="mb-1 font-medium">设备详情</p><p className="break-all font-mono text-[10px] leading-5 text-muted-foreground">地址 {device.id}<br />类型 {sourceLabel}<br />连接状态 {device.connected ? '已连接' : device.paired ? '已配对，未连接' : '未连接'}<br />RSSI {device.rssi === null ? 'Windows 未提供' : `${device.rssi} dBm`}<br />Tx Power {device.txPower === null ? 'Windows 未提供' : `${device.txPower} dBm`}{device.kind === 'paired' ? '' : <><br />累计数据包 {device.packets}</>}</p></div>
                    {device.kind === 'paired' ? <>
                      <div className="rounded-xl bg-[#F9EED8]/50 p-3"><p className="mb-1 font-medium">Windows 设备属性</p><p className="break-all font-mono text-[10px] leading-5 text-muted-foreground">协议 {device.bluetoothProtocol === 'le' ? 'Bluetooth LE' : '经典蓝牙'}<br />当前在线 {device.present ? '是' : '否'}<br />厂商 {device.windowsManufacturer || '未提供'}<br />型号 {device.modelName || '未提供'}<br />型号 ID {device.modelId || '未提供'}<br />类别 {device.categories.join('、') || '未提供'}<br />系统信号强度 {device.signalStrength ?? '未提供'}{device.signalStrength === null ? '' : ' dBm'}<br />协议 ID {device.protocolId || '未提供'}<br />容器 ID {device.containerId || '未提供'}<br />Windows 设备 ID {device.deviceInformationId || '未提供'}</p></div>
                      <div className="rounded-xl bg-[#F9EED8]/50 p-3 sm:col-span-2"><div className="flex flex-wrap items-center justify-between gap-3"><div><p className="font-medium">设备服务</p><p className="mt-1 text-[10px] leading-5 text-[#6B5A4D]/65">仅在点击后读取，可能短暂唤醒或连接设备。</p></div><Button type="button" size="sm" disabled={deviceServiceLoadingId === device.id} onClick={(event) => { event.stopPropagation(); void loadDeviceServices(device.id); }} onKeyDown={(event) => event.stopPropagation()} className="rounded-full bg-[#6B5A4D] text-[#F9EED8] hover:bg-[#6B5A4D]/90">{deviceServiceLoadingId === device.id ? '正在读取…' : deviceServiceDetails[device.id] ? '重新读取' : '读取设备服务'}</Button></div>{deviceServiceErrors[device.id] && <p role="alert" className="mt-3 rounded-lg bg-[#D1C0A7]/35 p-2 text-[10px] leading-5 text-[#6B5A4D]">{deviceServiceErrors[device.id]}</p>}{deviceServiceDetails[device.id] && <div className="mt-3 space-y-3 border-t border-[#6B5A4D]/10 pt-3 font-mono text-[10px] leading-5 text-muted-foreground"><p>名称 {deviceServiceDetails[device.id].name}<br />地址 {deviceServiceDetails[device.id].address}<br />连接状态 {deviceServiceDetails[device.id].connection_status ?? '未知'}<br />安全连接配对 {deviceServiceDetails[device.id].secure_pairing ? '是' : '否'}<br />查询状态 {deviceServiceDetails[device.id].query_status ?? '未知'}{deviceServiceDetails[device.id].address_type && <><br />地址类型 {deviceServiceDetails[device.id].address_type}</>}{deviceServiceDetails[device.id].class_of_device && <><br />设备类别 {deviceServiceDetails[device.id].class_of_device?.major} / {deviceServiceDetails[device.id].class_of_device?.minor}<br />类别原始值 0x{deviceServiceDetails[device.id].class_of_device?.raw.toString(16).toUpperCase()}<br />服务能力 {deviceServiceDetails[device.id].class_of_device?.capabilities ?? '未提供'}</>}{deviceServiceDetails[device.id].appearance && <><br />BLE 外观 {deviceServiceDetails[device.id].appearance?.category} / {deviceServiceDetails[device.id].appearance?.subcategory}（原始 {deviceServiceDetails[device.id].appearance?.raw}）</>}</p><div><p className="mb-1 font-medium text-[#6B5A4D]/85">服务列表（{deviceServiceDetails[device.id].services.length}）</p>{deviceServiceDetails[device.id].services.length ? deviceServiceDetails[device.id].services.map((service) => <p key={service.uuid} className="border-t border-[#6B5A4D]/10 py-1.5 first:border-0">{service.name}<br />{service.uuid}{service.attribute_handle === undefined ? '' : ` · Handle ${service.attribute_handle}`}</p>) : <p>设备没有返回可访问的服务。</p>}</div></div>}</div>
                    </> : <>
                      <div className="rounded-xl bg-[#F9EED8]/50 p-3"><p className="mb-2 font-medium">广播数据结构</p><div className="space-y-3 font-mono text-[10px] leading-5 text-muted-foreground">{device.rawSections.length ? device.rawSections.map((section, index) => <div key={`${section.source}-${section.type}-${index}`} className="border-b border-[#6B5A4D]/10 pb-2 last:border-0 last:pb-0"><p className="font-medium text-[#6B5A4D]/85">{section.source} · {section.type} {adTypeNames[section.type] ?? '未知类型'}</p><p className="break-all">原始数据 {section.data || '空'}<br />解码结果 {decodeAdSection(section)}</p></div>) : <p>当前回调未提供 AD 数据段</p>}<p className="border-t border-[#6B5A4D]/10 pt-2">完整链路层 PDU：Windows/Bleak 未提供</p></div></div>
                      <div className="rounded-xl bg-[#F9EED8]/50 p-3"><p className="mb-1 font-medium">ADV（Advertisement）· 主广播</p><p className="whitespace-pre-wrap break-all font-mono text-[10px] leading-5 text-muted-foreground">{metadataLines(device.platformMetadata.find((metadata) => metadata.source === 'ADV'))}</p><p className="mt-3 border-t border-[#6B5A4D]/10 pt-3 text-[10px] leading-5 text-[#6B5A4D]/70">定义：设备主动、周期性发送的主广播，用于声明自身存在，并携带 Flags、服务 UUID、厂商数据等主要信息。</p></div>
                      <div className="rounded-xl bg-[#F9EED8]/50 p-3"><p className="mb-1 font-medium">SCAN_RSP（Scan Response）· 扫描响应</p><p className="whitespace-pre-wrap break-all font-mono text-[10px] leading-5 text-muted-foreground">{metadataLines(device.platformMetadata.find((metadata) => metadata.source === 'SCAN_RSP'))}</p><p className="mt-3 border-t border-[#6B5A4D]/10 pt-3 text-[10px] leading-5 text-[#6B5A4D]/70">定义：电脑向可扫描设备发送扫描请求后，设备返回的补充数据，常用于提供完整名称、更多服务 UUID 或其他附加信息。</p></div>
                    </>}
                  </div>}
                </article>;
              })}</div> : <div className="grid min-h-32 place-items-center rounded-2xl border border-dashed border-[#6B5A4D]/18 bg-[#D1C0A7]/18 text-center"><div>{scanMode === 'wifi' ? <Wifi className="mx-auto mb-2 size-5 text-muted-foreground" /> : <Radio className="mx-auto mb-2 size-5 text-muted-foreground" />}<p className="text-sm text-muted-foreground">{scanning ? scanMode === 'wifi' ? '暂未扫描到 Wi-Fi 接入点' : '当前筛选条件下没有设备' : '开始扫描后，附近信号会出现在这里'}</p></div></div>}
            </div>
          </div>

          <aside className="grid gap-5 lg:grid-cols-3">
            <section className="rounded-[24px] border border-[#6B5A4D]/15 bg-card p-5 sm:p-6">
              <div className="mb-4 flex items-center gap-3"><Smartphone className="size-5 text-[#6B5A4D]" /><h2 className="font-semibold">这页能做什么</h2></div>
              <ul className="space-y-4 text-sm leading-6 text-muted-foreground">
                <li className="flex gap-3"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-[#6B5A4D]" />通过 Windows 本地 Python 扫描器汇总蓝牙设备与附近 Wi-Fi 接入点。</li>
                <li className="flex gap-3"><span className="mt-2 size-1.5 shrink-0 rounded-full bg-[#AFA391]" />蓝牙显示广播结构与厂商数据；Wi-Fi 显示 SSID、BSSID、频段、频道、标准和安全方式。</li>
              </ul>
            </section>
            <section className="rounded-[24px] border border-[#6B5A4D]/15 bg-card p-5 sm:p-6">
              <div className="mb-4 flex items-center gap-3"><ShieldCheck className="size-5 text-[#6B5A4D]" /><h2 className="font-semibold">本地扫描与隐私</h2></div>
              <div className="space-y-3 text-sm leading-6 text-muted-foreground"><p>蓝牙与 Wi-Fi 扫描均由 Windows 本机执行；Wi-Fi 列表需要开启 Windows 位置权限。</p><p>接口只监听 127.0.0.1，扫描结果不会上传。关闭 Python 窗口即停止本地接口。</p></div>
            </section>
            <section className="rounded-[24px] border border-[#6B5A4D]/15 bg-[#D1C0A7]/35 p-5"><div className="flex gap-3"><Info className="mt-0.5 size-5 shrink-0 text-[#6B5A4D]" /><p className="text-sm leading-6 text-[#6B5A4D]/75">本工具只接收广播，不连接设备、不写入数据，也不会模拟 BLE 广播。</p></div></section>
          </aside>
        </section>
      </div>
    </main>
  );
}

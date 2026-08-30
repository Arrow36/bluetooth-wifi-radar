// Offline subset of Bluetooth SIG company identifiers used by the local scanner.
// Add new entries here as needed; unknown IDs remain visible in the UI.
export const bluetoothCompanyIds: Record<number, string> = {
  0: 'Ericsson Technology Licensing',
  1: 'Nokia Mobile Phones',
  2: 'Intel Corp.',
  3: 'IBM Corp.',
  4: 'Toshiba Corp.',
  5: '3Com',
  6: 'Microsoft',
  7: 'Lucent',
  8: 'Motorola',
  9: 'Infineon Technologies AG',
  10: 'Qualcomm Technologies International',
  11: 'Silicon Wave',
  12: 'Digianswer A/S',
  13: 'Texas Instruments Inc.',
  14: 'Parthus Technologies Inc.',
  15: 'Broadcom Corporation',
  29: 'Qualcomm',
  48: 'STMicroelectronics',
  76: 'Apple, Inc.',
  89: 'Nordic Semiconductor ASA',
  117: 'Samsung Electronics Co. Ltd.',
  224: 'Google',
};

export const bluetoothCompanyName = (id: number) => bluetoothCompanyIds[id] ?? `未知厂商`;

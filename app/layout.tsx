import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';

const geistSans = Geist({
  variable: '--font-geist-sans',
  subsets: ['latin'],
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: '附近无线雷达 · Wireless Lab',
  description: '通过 Windows 本地扫描器观察附近蓝牙设备、BLE 广播与 Wi-Fi 接入点。',
  openGraph: {
    title: '附近无线雷达 · Wireless Lab',
    description: '在本机可视化附近蓝牙设备、BLE 广播与 Wi-Fi 接入点',
  },
  twitter: {
    card: 'summary',
    title: '附近无线雷达 · Wireless Lab',
    description: '在本机可视化附近蓝牙设备、BLE 广播与 Wi-Fi 接入点',
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}

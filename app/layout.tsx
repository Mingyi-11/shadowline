import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "ShadowLine · 本地英语跟读工作台",
  description: "在本机创建学习项目，自动对齐英语音频与 PDF，逐句跟读并积累生词。",
  openGraph: {
    title: "ShadowLine · 本地英语跟读工作台",
    description: "听见一句，读好一句。所有学习材料留在你的设备上。",
  },
  twitter: {
    card: "summary_large_image",
    title: "ShadowLine · 本地英语跟读工作台",
    description: "听见一句，读好一句。所有学习材料留在你的设备上。",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="zh-CN"><body>{children}</body></html>;
}

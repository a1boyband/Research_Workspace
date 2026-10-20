import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: "投资技术雷达 · Research Workspace",
  description: "从技术信号到产业兑现的可解释研究工作台",
};
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}

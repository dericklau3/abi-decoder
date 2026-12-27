import type { Metadata } from "next";
import "./globals.css";
import GoogleAnalytics from "./components/GoogleAnalytics";
import WalletRootProvider from "./components/wallet/WalletRootProvider";

const gaId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim();

export const metadata: Metadata = {
  title: "Chainbox",
  description: "一个面向 EVM 的交易解析、地址计算、ABI 管理与合约交互工具箱。",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className="antialiased">
        <WalletRootProvider>{children}</WalletRootProvider>
        {process.env.NODE_ENV === "production" && gaId && /^G-[A-Z0-9]+$/.test(gaId) && (
          <GoogleAnalytics id={gaId} />
        )}
      </body>
    </html>
  );
}

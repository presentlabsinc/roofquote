import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";
import { BottomNav } from "@/components/BottomNav";
import { APP_NAME } from "@/lib/app-name";

export const metadata: Metadata = {
  title: APP_NAME,
  description: "지붕공사 견적",
  applicationName: APP_NAME,
  appleWebApp: {
    capable: true,
    title: APP_NAME,
    statusBarStyle: "default",
  },
  formatDetection: {
    telephone: true,
  },
  icons: {
    icon: "/icon.svg",
    apple: "/apple-touch-icon.png", // iOS 는 SVG apple-touch-icon 을 못 씀
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f7f8fa" },
    { media: "(prefers-color-scheme: dark)", color: "#f7f8fa" },
  ],
};

const ABOVE_BOTTOM_BARS = "calc(10.5rem + env(safe-area-inset-bottom, 0px))";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" className="h-full">
      <head>
        {/* 폰트 CDN 연결 선행 — 첫 페인트 전 DNS+TLS 핸드셰이크를 미리 끝냄 */}
        <link rel="preconnect" href="https://cdn.jsdelivr.net" crossOrigin="anonymous" />
        <link
          rel="preload"
          as="style"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
        <link
          rel="stylesheet"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
        />
      </head>
      <body className="min-h-full flex flex-col bg-background text-foreground antialiased">
        <main className="flex-1 pb-32 safe-x">{children}</main>
        <BottomNav />
        {/* bottom: 아래쪽 토스트(가격 안내)가 하단 메뉴와 '견적서 미리보기'·제출 단추를 덮지 않게 그 위로 띄운다. */}
        <Toaster containerAriaLabel="알림" richColors position="top-center" offset={{ bottom: ABOVE_BOTTOM_BARS }} mobileOffset={{ bottom: ABOVE_BOTTOM_BARS }} />
      </body>
    </html>
  );
}

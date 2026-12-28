import { Suspense } from "react";
import type { Viewport } from "next";
import { LoginForm } from "./LoginForm";
import { APP_NAME } from "@/lib/app-name";

export const dynamic = "force-dynamic";

// 폰 위쪽 상태 표시줄까지 파랗게 (앱의 primary)
export const viewport: Viewport = { themeColor: "#026fd7" };

export default function LoginPage() {
  return (
    // -mb-32: 레이아웃이 하단 메뉴 자리로 비워 두는 여백 — 이 화면엔 메뉴가 없다.
    <div className="min-h-dvh -mb-32 flex flex-col text-primary-foreground">
      <div aria-hidden className="fixed inset-0 bg-primary" />
      <div className="relative flex-1 flex flex-col items-center justify-center px-6 py-10">
        <div className="w-full max-w-sm">
          {/* App logo + name */}
          <div className="flex flex-col items-center mb-10">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo-mark.svg" alt="" width={192} height={150} className="mb-6" />
            <h1 className="text-4xl font-extrabold">{APP_NAME}</h1>
          </div>

          <Suspense fallback={<div className="text-sm font-medium text-center">로딩중…</div>}>
            <LoginForm />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

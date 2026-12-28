import type { MetadataRoute } from "next";
import { APP_NAME } from "@/lib/app-name";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    description: "지붕공사 견적",
    start_url: "/",
    display: "standalone",
    orientation: "portrait",
    // 앱을 열 때 폰이 잠깐 띄우는 화면 — 로그인 화면과 같은 파랑 (앱의 primary)
    background_color: "#026fd7",
    theme_color: "#026fd7",
    // PNG 아이콘 — 안드로이드 설치 요건(192·512)과 iOS 홈 화면(SVG 미지원) 때문에 추가 (2026-09-28).
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
    categories: ["business", "productivity"],
    lang: "ko",
  };
}

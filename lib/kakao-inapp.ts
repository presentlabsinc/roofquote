/** 카카오톡 안 브라우저 — 파일 공유창을 못 열어서 견적서 PDF 를 보낼 수 없다. 로그인·미리보기 화면이 같이 쓴다. */
export function isKakaoInApp(): boolean {
  return typeof navigator !== "undefined" && /KAKAOTALK/i.test(navigator.userAgent);
}

/** 지금 화면을 폰의 기본 브라우저(크롬·사파리 등)로 다시 연다. 로그인은 브라우저마다 따로라 다시 해야 할 수 있다. */
export function openInExternalBrowser(): void {
  window.location.href = `kakaotalk://web/openExternal?url=${encodeURIComponent(window.location.href)}`;
}

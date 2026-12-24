import "server-only";
import { cookies } from "next/headers";
import { CLIENT_VIEW_COOKIE } from "./client-view-cookie";

/** 서버가 첫 HTML 을 그릴 때 쓰는 고객 보기 여부 — 화면에선 lib/client-view.ts 의 useClientView 가 이어받는다. */
export async function readClientView(): Promise<boolean> {
  return (await cookies()).get(CLIENT_VIEW_COOKIE)?.value === "1";
}

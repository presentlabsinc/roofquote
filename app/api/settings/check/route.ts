import { NextResponse } from "next/server";
import { requireUserAndSettings } from "@/lib/auth";
import { parseRequestId, SETTINGS_REQUEST_HEADER } from "@/lib/request-id";
import { checkRequest } from "@/lib/settings-request";

/**
 * POST /api/settings/check — 응답이 끊긴 설정·단가표 요청이 됐는가 (요청 번호는 그 요청과 같은 머리글). → { done, state }
 * 안 됐으면 그 요청을 취소한다: 늦게 도착해도 하지 않는다. 그래서 GET 이 아니다. 여러 번 물어도 답은 같다.
 */
export async function POST(req: Request) {
  const { user } = await requireUserAndSettings();
  const id = parseRequestId(req.headers.get(SETTINGS_REQUEST_HEADER));
  if (!id) return NextResponse.json({ error: "요청 형식이 올바르지 않습니다" }, { status: 400 });
  return NextResponse.json(await checkRequest(user.id, id));
}

import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { supabaseAdmin } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Supabase 무료 프로젝트 일시정지 방지 (2026-10-21) — 7일간 활동이 없으면 프로젝트가 멈춘다.
 * Vercel Cron(vercel.json, 하루 1번)이 이 라우트를 부른다. 데이터는 읽지도 쓰지도 않는다.
 *
 * 2026-12-18: DB `SELECT 1`(Prisma → 풀러) 만으로는 Supabase 가 활동으로 치지 않았다 — 크론이 매일 돌았는데도
 * 일시정지 예고가 왔다. 그래서 앱이 평소 쓰는 Supabase API 게이트웨이(Storage·Auth)로도 요청을 보낸다.
 * 셋 중 하나라도 성공하면 ok. 각 결과는 응답과 로그에 남긴다.
 *
 * CRON_SECRET 이 설정돼 있으면 Vercel 이 보내는 `Authorization: Bearer <CRON_SECRET>` 만 받는다.
 * 로그인 없는 경로라 proxy.ts 의 공개 경로에 /api/cron/ 이 들어 있다.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [db, storage, auth] = await Promise.all([
    run(async () => {
      await prisma.$queryRaw`SELECT 1`;
    }),
    run(async () => {
      const { error } = await supabaseAdmin().storage.listBuckets();
      if (error) throw error;
    }),
    run(async () => {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/health`, {
        headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "" },
        cache: "no-store",
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`auth health ${res.status}`);
    }),
  ]);

  const checks = { db, storage, auth };
  const ok = db === "ok" || storage === "ok" || auth === "ok";
  if (!ok || db !== "ok" || storage !== "ok" || auth !== "ok") {
    console.error("[keepalive]", JSON.stringify(checks));
  }
  return NextResponse.json(
    { ok, checks, at: new Date().toISOString() },
    { status: ok ? 200 : 500, headers: { "Cache-Control": "no-store" } },
  );
}

async function run(fn: () => Promise<void>): Promise<string> {
  try {
    await fn();
    return "ok";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

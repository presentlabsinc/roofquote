import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

const settingsTable = vi.hoisted(() => ({ findUnique: vi.fn(), create: vi.fn(), findUniqueOrThrow: vi.fn(), update: vi.fn(), upsert: vi.fn() }));
vi.mock("../prisma", () => ({ prisma: { pricingSettings: settingsTable } }));
vi.mock("../supabase-server", () => ({ supabaseServer: vi.fn() }));

import { getOrCreatePricingSettings } from "../auth";

const dbError = (code: string) => new Prisma.PrismaClientKnownRequestError("db", { code, clientVersion: "test" });
beforeEach(() => { vi.resetAllMocks(); });

describe("새 계정 첫 접속 — 설정 행 만들기", () => {
  it("요청이 겹쳐도 모두 같은 행을 받고, 행은 하나만 생긴다", async () => {
    // userId 유일 제약이 있는 저장소 흉내 — 조회와 생성 사이에 다른 요청이 끼어든다
    const rows = new Map<string, { userId: string }>();
    const tick = () => new Promise((r) => setTimeout(r, 0));
    settingsTable.findUnique.mockImplementation(async ({ where }) => { const row = rows.get(where.userId) ?? null; await tick(); return row; });
    settingsTable.create.mockImplementation(async ({ data }) => { if (rows.has(data.userId)) throw dbError("P2002"); rows.set(data.userId, data); return data; });
    settingsTable.findUniqueOrThrow.mockImplementation(async ({ where }) => rows.get(where.userId));

    const got = await Promise.all(Array.from({ length: 5 }, () => getOrCreatePricingSettings("new-user")));
    expect(rows.size).toBe(1);
    for (const s of got) expect(s).toBe(rows.get("new-user"));
    expect(settingsTable.create.mock.calls.length).toBeGreaterThan(1); // 정말 겹쳤는지
    expect(settingsTable.update).not.toHaveBeenCalled(); // 먼저 저장된 값을 덮지 않는다
    expect(settingsTable.upsert).not.toHaveBeenCalled();
  });

  it("다른 오류는 감추지 않는다", async () => {
    settingsTable.findUnique.mockResolvedValue(null);
    settingsTable.create.mockRejectedValue(dbError("P1001"));
    await expect(getOrCreatePricingSettings("new-user")).rejects.toMatchObject({ code: "P1001" });
    expect(settingsTable.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});

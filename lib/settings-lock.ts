import type { Prisma, PricingSettings } from "@prisma/client";

/**
 * 설정 행을 잠그고 **지금** 값을 읽는다 — 폰과 PC 에서 겹친 설정·단가표 저장을 줄 세운다 (트랜잭션 안에서만).
 * 요청 처음에 읽은 `settings` 는 그새 낡았을 수 있어, 단가를 옮기는 저장은 이 값을 쓴다.
 */
export async function lockSettings(tx: Prisma.TransactionClient, userId: string): Promise<PricingSettings> {
  await tx.$queryRaw`SELECT "id" FROM "PricingSettings" WHERE "userId" = ${userId} FOR UPDATE`;
  return tx.pricingSettings.findUniqueOrThrow({ where: { userId } });
}

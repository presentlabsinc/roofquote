-- AlterTable
ALTER TABLE "PricingSettings" ADD COLUMN     "lastEstimateNumber" TEXT;

-- 기존 계정: 지금 있는 견적 중 가장 큰 번호 (가장 최근 연도). 비워 두면 배포 뒤 첫 견적을 만들기 전에 최근 견적을 지웠을 때
-- 그 번호가 다시 쓰인다.
UPDATE "PricingSettings" AS p
SET "lastEstimateNumber" = latest."estimateNumber"
FROM (
  SELECT DISTINCT ON (s."userId") s."userId", e."estimateNumber"
  FROM "Estimate" e
  JOIN "Site" s ON s."id" = e."siteId"
  WHERE e."estimateNumber" ~ '^[0-9]{4}-[0-9]{1,9}$'
  ORDER BY s."userId", split_part(e."estimateNumber", '-', 1)::int DESC, split_part(e."estimateNumber", '-', 2)::int DESC
) AS latest
WHERE latest."userId" = p."userId";

import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { EstimateDetail } from "./EstimateDetail";
import { AppHeader } from "@/components/AppHeader";
import { readClientView } from "@/lib/client-view-server";

export const dynamic = "force-dynamic";

export default async function EstimateDetailPage({
  params,
}: {
  params: Promise<{ id: string; eid: string }>;
}) {
  const user = await requireUser();
  const { id, eid } = await params;
  // Ownership enforced via site.userId join filter — findFirst returns null for
  // estimates owned by other users (no 404/403 distinction).
  // 견적과 설정은 독립 쿼리 — 병렬 실행 (직렬이면 DB 왕복 2번 비용).
  const [clientView, e, settings] = await Promise.all([
    readClientView(),
    prisma.estimate.findFirst({
      where: { id: eid, site: { userId: user.id } },
      include: { lineItems: { orderBy: { sortOrder: "asc" } }, site: true },
    }),
    // Margin distribution ratios — same source the PDF route uses. Passed to
    // EstimateDetail so the in-app line items can show '(고객가 X원)' next to
    // each cost using the SAME numbers the customer will see on the PDF.
    prisma.pricingSettings.findUnique({ where: { userId: user.id } }),
  ]);
  if (!e || e.siteId !== id) notFound();
  // PDF 와 같은 규칙: 견적 시점 스냅샷 우선, 스냅샷 없는 구 견적만 현재 설정.
  const marginRatios = {
    material: e.marginMaterialRatioSnapshot ?? settings?.marginMaterialRatio ?? 0.5,
    labor: e.marginLaborRatioSnapshot ?? settings?.marginLaborRatio ?? 0.25,
    profit: e.marginProfitRatioSnapshot ?? settings?.marginProfitRatio ?? 0.25,
  };

  return (
    <>
      <AppHeader title="견적서" subtitle={e.site.customerName} />
      <div className="max-w-lg mx-auto px-4 pt-4">
        <EstimateDetail
          estimate={e as Parameters<typeof EstimateDetail>[0]["estimate"]}
          marginRatios={marginRatios}
          serverClientView={clientView}
        />
      </div>
    </>
  );
}

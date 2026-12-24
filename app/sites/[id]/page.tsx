import { notFound } from "next/navigation";
import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { FileText, Plus, ChevronRight, Send, Zap } from "lucide-react";
import { AppHeader } from "@/components/AppHeader";
import { InternalOnly } from "@/components/ClientView";
import { SitePhotos } from "@/components/SitePhotos";
import { EditableSiteCard } from "@/components/EditableSiteCard";
import { DeleteSiteButton } from "@/components/DeleteSiteButton";
import { readClientView } from "@/lib/client-view-server";
import type { PhotoItem } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function SiteDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const [clientView, site] = await Promise.all([
    readClientView(),
    prisma.site.findFirst({
      where: { id, userId: user.id },
      include: { estimates: { orderBy: { createdAt: "desc" } } },
    }),
  ]);
  if (!site) notFound();

  const photos = (site.photos as unknown as PhotoItem[]) ?? [];
  const typeLabel = (t: string) => (t === "steelWaterproof" ? "옥상 스틸방수" : t === "rooftopRoof" ? "옥상지붕" : "지붕공사");

  return (
    <>
      <AppHeader title={site.customerName} subtitle={site.siteAddress} />

      <div className="max-w-lg mx-auto px-4 pt-4 pb-4 space-y-3">
        {/* Customer card — 보기/편집 토글 */}
        <EditableSiteCard
          siteId={id}
          customerName={site.customerName}
          customerPhone={site.customerPhone}
          siteAddress={site.siteAddress}
          generalMemo={site.generalMemo}
          serverClientView={clientView}
        />

        {/* Photos — always shown (with empty-state CTA inside) so the user
            can add more even when no photos exist yet. */}
        <SitePhotos siteId={id} initialPhotos={photos} serverClientView={clientView} />

        {/* Estimates header */}
        <div className="flex items-center justify-between gap-2 pl-1 pt-2">
          <h2 className="font-semibold text-foreground shrink-0">견적 ({site.estimates.length})</h2>
          {site.estimates.length > 0 && (
            <InternalOnly serverHidden={clientView}>
              <div className="flex items-center">
                {/* 번개 견적 = 유형·면적·평당가만으로 견적 (lib/quick-estimate.ts) */}
                <Link href={`/sites/${id}/estimates/quick`}
                  className="flex items-center gap-1 min-h-11 px-2.5 text-sm font-semibold text-primary pressable">
                  <Zap size={15} />번개 견적
                </Link>
                <Link href={`/sites/${id}/estimates/new`}
                  className="flex items-center gap-1 min-h-11 pl-2.5 pr-1 text-sm font-semibold text-primary pressable">
                  <Plus size={16} />새 견적
                </Link>
              </div>
            </InternalOnly>
          )}
        </div>

        {site.estimates.length === 0 ? (
          <div className="bg-card rounded-2xl border-2 border-dashed border-border px-5 py-8 text-center">
            <div className="w-14 h-14 bg-primary/10 rounded-2xl mx-auto mb-3 flex items-center justify-center">
              <FileText size={26} className="text-primary" />
            </div>
            <p className="text-sm text-muted-foreground mb-4">아직 견적이 없습니다</p>
            <InternalOnly serverHidden={clientView}>
              <div className="grid grid-cols-2 gap-2 max-w-xs mx-auto">
                <Link href={`/sites/${id}/estimates/quick`}
                  className="inline-flex items-center justify-center gap-1.5 px-3 h-11 bg-primary/10 text-primary text-sm font-semibold rounded-2xl pressable">
                  <Zap size={16} />번개 견적
                </Link>
                <Link href={`/sites/${id}/estimates/new`}
                  className="inline-flex items-center justify-center gap-1.5 px-3 h-11 bg-primary text-primary-foreground text-sm font-semibold rounded-2xl pressable">
                  <Plus size={17} />견적 만들기
                </Link>
              </div>
            </InternalOnly>
          </div>
        ) : (
          <div className="space-y-2">
            {site.estimates.map((est) => (
              <Link key={est.id} href={`/sites/${id}/estimates/${est.id}`}
                className="flex items-center justify-between bg-card rounded-2xl border border-border/60 p-4 pressable">
                <div className="min-w-0">
                  <p className="font-bold text-foreground tabular-nums text-[15px]">
                    {est.finalPrice.toLocaleString("ko-KR")}<span className="text-xs ml-0.5 font-medium">원</span>
                  </p>
                  {/* 어떤 안(案)인지 구분되게 — 번호·공사 유형·날짜 */}
                  <p className="text-[11px] text-muted-foreground mt-1">
                    {est.estimateNumber ? `No. ${est.estimateNumber} · ` : ""}{typeLabel(est.constructionType)} · {new Date(est.createdAt).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "short", day: "numeric" })}<InternalOnly serverHidden={clientView}> · 마진 {Math.round(est.marginRate * 100)}%</InternalOnly> · {est.areaM2}㎡
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {est.pdfSentAt && (
                    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium px-2 py-0.5 bg-green-50 text-green-700 rounded-full">
                      <Send size={10} />발송
                    </span>
                  )}
                  <ChevronRight size={18} className="text-muted-foreground/60" />
                </div>
              </Link>
            ))}
          </div>
        )}

        <InternalOnly serverHidden={clientView}>
          <div className="pt-4">
            <DeleteSiteButton
              siteId={id}
              estimateCount={site.estimates.length}
              sentCount={site.estimates.filter((e) => e.pdfSentAt).length}
            />
          </div>
        </InternalOnly>
      </div>
    </>
  );
}

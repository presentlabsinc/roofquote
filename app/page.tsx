import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireUser, getOrCreatePricingSettings } from "@/lib/auth";
import { MapPin, FileText, ChevronRight, Building2, Send } from "lucide-react";
import { LargeTitle } from "@/components/AppHeader";
import { InternalScreen } from "@/components/ClientView";
import { readClientView } from "@/lib/client-view-server";
import { isCompanyNameFilled } from "@/lib/company";
import { isAppDefault } from "@/lib/setting-boxes";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await requireUser();
  // 설정과 현장 목록은 서로 독립 — 병렬로 (직렬이면 왕복 2번 비용).
  const [clientView, settings, sites] = await Promise.all([
    readClientView(),
    getOrCreatePricingSettings(user.id),
    prisma.site.findMany({
      where: { userId: user.id },
      include: {
        // 최신 견적 1건만 가격 표시용으로 가져오되, 실제 개수는 _count 로 따로 센다.
        // (take:1 만 쓰면 estimates.length 가 항상 1 이라 "견적 1건" 버그가 났었음.)
        estimates: { orderBy: { createdAt: "desc" }, take: 1 },
        _count: { select: { estimates: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const companyReady = isCompanyNameFilled(settings.companyName);
  // 아직 앱 기본값으로 계산하는 새 계정 — 단가표를 만들어 두고 일부러 앱 기본값을 쓰는 계정에는 권하지 않는다.
  const newToPrices = settings.activePresetId === null && isAppDefault(settings)
    && (await prisma.pricingPreset.count({ where: { userId: user.id } })) === 0;
  const companyMissing = !companyReady || settings.companyName.includes("@"); // 이메일이 들어간 옛 계정

  const list = (
    <div className="max-w-lg mx-auto">
      <LargeTitle
        title="현장 목록"
        subtitle={companyReady ? settings.companyName : "지붕공사 견적"}
        rightSlot={
          <span className="text-sm font-semibold text-muted-foreground bg-muted px-3 py-1.5 rounded-full">
            {sites.length}건
          </span>
        }
      />

      <div className="px-4 pb-4">
        {/* 처음 시작 — 내 단가표가 없으면 그것부터, 있는데 회사명만 비었으면 회사 정보. 어느 쪽이든 견적은 바로 만들 수 있다. */}
        {newToPrices ? (
          <SetupBanner href="/settings/start" icon="🧮" title="내 단가표 만들기" text="지금은 앱 기본값으로 계산합니다 — 중요한 숫자만 맞추면 내 견적이 됩니다" />
        ) : companyMissing && (
          <SetupBanner href="/settings" icon="🏢" title="회사 정보를 넣어 주세요" text="회사명과 연락처가 견적서에 찍힙니다" />
        )}

        {sites.length === 0 ? (
          <EmptyState />
        ) : (
          <div className="space-y-2.5">
            {sites.map((site) => {
              const est = site.estimates[0];
              return (
                <Link
                  key={site.id}
                  href={`/sites/${site.id}`}
                  className="block bg-card rounded-2xl border border-border/60 p-4 pressable"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="font-semibold text-foreground text-[15px] leading-tight">
                        {site.customerName}
                      </p>
                      <div className="flex items-start gap-1 mt-1.5 text-[13px] text-muted-foreground">
                        <MapPin size={13} className="mt-0.5 shrink-0" />
                        <span className="truncate">{site.siteAddress}</span>
                      </div>
                    </div>
                    {est ? (
                      <div className="text-right shrink-0">
                        <p className="text-[15px] font-bold text-primary tabular-nums leading-tight">
                          {(est.finalPrice / 10000).toFixed(0)}<span className="text-xs font-medium ml-0.5">만</span>
                        </p>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          마진 {Math.round(est.marginRate * 100)}%
                        </p>
                      </div>
                    ) : (
                      <span className="text-[11px] font-medium text-muted-foreground px-2 py-1 bg-muted rounded-full shrink-0">
                        견적 없음
                      </span>
                    )}
                  </div>
                  <div className="mt-3 pt-3 border-t border-border/40 flex items-center justify-between text-[11px]">
                    <span className="text-muted-foreground">
                      {new Date(site.createdAt).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" })}
                    </span>
                    {est && (
                      <div className="flex items-center gap-1.5">
                        {est.pdfSentAt && (
                          <span className="inline-flex items-center gap-0.5 px-2 py-0.5 bg-green-50 text-green-700 rounded-full font-medium">
                            <Send size={10} />발송완료
                          </span>
                        )}
                        <span className="text-muted-foreground">
                          견적 {site._count.estimates}건{site._count.estimates > 1 ? " · 최신가" : ""}
                        </span>
                      </div>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
  // 고객 보기 중엔 목록 자체를 열지 않는다 — 다른 고객의 이름·주소·금액이 보이는 화면이라서.
  return <InternalScreen title="현장 목록" serverHidden={clientView}>{list}</InternalScreen>;
}

function SetupBanner({ href, icon, title, text }: { href: string; icon: string; title: string; text: string }) {
  return (
    <Link href={href} className="block mb-4 p-4 bg-amber-50 border border-amber-200 rounded-2xl pressable">
      <div className="flex items-center gap-3">
        <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center shrink-0">{icon}</div>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-amber-900 text-sm">{title}</p>
          <p className="text-xs text-amber-700 mt-0.5 leading-relaxed">{text}</p>
        </div>
        <ChevronRight size={18} className="text-amber-600 shrink-0" />
      </div>
    </Link>
  );
}

function EmptyState() {
  return (
    <div className="text-center py-16">
      <div className="w-20 h-20 rounded-3xl bg-primary/10 mx-auto mb-5 flex items-center justify-center">
        <Building2 size={36} strokeWidth={1.8} className="text-primary" />
      </div>
      <p className="text-base font-semibold text-foreground">아직 등록된 현장이 없습니다</p>
      <p className="text-sm text-muted-foreground mt-1.5 mb-6">
        아래 <span className="inline-block w-5 h-5 align-middle rounded-full bg-primary text-white text-xs font-bold leading-5">＋</span> 버튼을 눌러<br />새 현장을 추가해 보세요
      </p>
      <FileText size={0} aria-hidden />
    </div>
  );
}

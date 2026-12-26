"use client";
/**
 * 내 단가표 만들기 (2026-12-26) — 앱 기본값에서 내 단가로 넘어가는 가장 짧은 길.
 *
 * 설정의 칸 약 170개 중 견적을 크게 움직이는 것만 묻는다. 20% 바꿨을 때(인원은 1명) 30·60평 견적가가 움직이는 폭으로 골랐다:
 * 인원 11~13%, 마진율 9%, 인건비 6~7%, 강판 4~6%, 하지 방식 12~15%(목재→철재). 하루 시공 면적은 작업 일수가 바뀔 때 11%.
 * 나머지 칸은 어느 것이나 3% 아래다. 칸을 더하기 전에 같은 방법으로 재 볼 것.
 */
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check } from "lucide-react";
import type { PricingSettings } from "@prisma/client";
import { AppHeader } from "@/components/AppHeader";
import { Button } from "@/components/ui/button";
import { BufferedNumberInput } from "@/components/ui/buffered-number-input";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NumberStepper } from "@/components/ui/number-stepper";
import { StickySubmit } from "@/app/sites/new/NewSiteForm";
import { ApiError, jsonInit, toastError } from "@/lib/api-client";
import { formatKRW, sqmToPyeong } from "@/lib/calculations";
import { isClientViewOn } from "@/lib/client-view";
import { cleanCompanyName, formatPhone, formatWhileTyping, isCompanyNameFilled } from "@/lib/company";
import { autoPresetName } from "@/lib/preset-name";
import { sampleEstimate } from "@/lib/quick-estimate";
import { newRequestId } from "@/lib/request-id";
import type { SettingsState } from "@/lib/price-list";
import { boxChanges, LIST_BOXES } from "@/lib/setting-boxes";
import { changedEntries, rebaseEntries } from "@/lib/settings-diff";
import { CONSTRUCTION_TYPES, type ConstructionType } from "@/lib/types";
import { confirmLeave, useLeaveWarning } from "@/lib/use-leave-warning";
import { useMountedRef } from "@/lib/use-mounted";
import { changedElsewhere, listIn, sinceThen } from "../PriceLists";
import { dismissSwitchToast, openScreen, requestStatus, send, settle, tell, tellStopped, useButtonLabel, useRequestStatus } from "../requests";

const SAMPLE_PYEONG = [20, 30, 60];
const KEYS = [
  "dailyWage", "defaultWorkerCount", "workDaysAreaDivisor", "materialPriceZinc250PerM", "materialPriceSlatePerM",
  "substructureMode", "substructureWoodPricePerPiece", "substructureSteelPricePerPiece", "defaultMarginRate",
] as const;
type Prices = Pick<PricingSettings, (typeof KEYS)[number]>;
const pricesOf = (s: PricingSettings) => Object.fromEntries(KEYS.map((k) => [k, s[k]])) as Prices;

type Props = {
  settings: PricingSettings;
  lists: { id: string; name: string }[];
  onAppDefault: boolean;
  hasSites: boolean;
};

/**
 * 폼은 앱 기본값에서만 시작한다. 내 단가를 쓰는 동안 열렸다가 (설정에서 [쓰기]를 누르고 응답 전에 왔다) 앱 기본값으로
 * 바뀌면 그때 새로 시작한다 — 이어 쓰면 그 전 단가를 '앱 기본값'이라고 보여 준다.
 */
export function StartForm(props: Props) {
  const [started, setStarted] = useState(props.onAppDefault);
  if (props.onAppDefault && !started) setStarted(true);
  return <FirstPrices key={String(started)} {...props} />;
}

function FirstPrices({ settings: loaded, lists, onAppDefault, hasSites }: Props) {
  const router = useRouter();
  const mounted = useMountedRef();
  /** 연 때의 앱 기본값. 응답이 끊긴 사이 단가표가 만들어지면 `loaded` 는 내 단가로 바뀐다 — 그것을 '앱 기본값'이라고 하지 않게. */
  const [settings] = useState(loaded);
  const [prices, setPrices] = useState<Prices>(() => pricesOf(settings));
  const [workers, setWorkers] = useState(String(settings.defaultWorkerCount));
  /** 인원 칸에 들어올 때의 값 — 칸을 비우면 이 값으로 (BufferedNumberInput 과 같은 규칙). */
  const workersBefore = useRef(settings.defaultWorkerCount);
  const [sampleType, setSampleType] = useState<ConstructionType>("roof");
  const [samplePyeong, setSamplePyeong] = useState(30);
  const askCompany = !isCompanyNameFilled(settings.companyName);
  const [companyName, setCompanyName] = useState(cleanCompanyName(settings.companyName));
  const [companyPhone, setCompanyPhone] = useState(settings.companyPhone ?? "");
  const { busy } = useRequestStatus();
  /** 만들어진 단가표 이름 — 있으면 끝난 화면. */
  const [made, setMade] = useState<string | null>(null);
  /** 이 화면이 아는 서버 상태 — 여기서 고친 칸만 보낸다. */
  const [server, setServer] = useState<PricingSettings>(settings);
  /** 응답이 끊긴 사이 만들어진 내 단가표 — 이제 거기 이어 담는다. */
  const [ownList, setOwnList] = useState<{ id: string; name: string } | null>(null);

  const set = <K extends keyof Prices>(key: K, value: Prices[K]) => setPrices((p) => ({ ...p, [key]: value }));
  const mine = useMemo(() => ({ ...server, ...prices }), [server, prices]);
  const sample = useMemo(() => sampleEstimate(mine, sampleType, samplePyeong), [mine, sampleType, samplePyeong]);
  const before = useMemo(() => sampleEstimate(settings, sampleType, samplePyeong), [settings, sampleType, samplePyeong]);
  const changed = new Map(boxChanges(settings, mine, LIST_BOXES).map((c) => [c.box.id, c.from]));
  const listName = autoPresetName(lists);
  const label = useButtonLabel(ownList ? `'${ownList.name}'에 저장` : `'${listName}' 만들기`);
  const steel = prices.substructureMode === "steel";

  const latest = useRef({ prices, companyName, companyPhone, server, ownList });
  useLayoutEffect(() => { latest.current = { prices, companyName, companyPhone, server, ownList }; });
  const typedNow = () => JSON.stringify([latest.current.prices, latest.current.companyName, latest.current.companyPhone]);
  const finished = useRef(false);

  /** 그새 바뀐 서버 상태로 맞춘다 — `base` 에서 고친 칸만 그대로 두고 나머지는 지금 단가로. 쓰는 단가표가 생겼으면 이제 거기 담는다. */
  function follow(state: SettingsState, base: Prices = pricesOf(latest.current.server)) {
    const next = rebaseEntries(latest.current.prices, base, pricesOf(state));
    const own = listIn(state, state.activePresetId) ?? null;
    latest.current = { ...latest.current, prices: next, server: state, ownList: own };
    setPrices(next);
    setWorkers(String(next.defaultWorkerCount));
    setServer(state);
    setOwnList(own);
  }
  /** 앞의 것이 안 됐는데 쓰는 단가표가 바뀌어 있으면 다른 화면에서 바꾼 것이다 — 이제 누르면 거기 담긴다고 알린다. */
  function catchUp(state: SettingsState) {
    const had = latest.current.ownList?.id ?? null;
    follow(state);
    if (state.activePresetId !== had && !isClientViewOn()) toast(changedElsewhere(state), { duration: 10_000 });
  }

  const edited = Object.keys(changedEntries(prices, pricesOf(server))).length > 0;
  const dirty = made === null && (edited || companyName !== cleanCompanyName(settings.companyName) || companyPhone !== (settings.companyPhone ?? ""));
  const allowLeave = useLeaveWarning(dirty);

  function changeWorkers(v: string) {
    setWorkers(v);
    const n = Math.round(Number(v));
    if (v.trim() === "") set("defaultWorkerCount", workersBefore.current); // 지우는 동안 올라간 한 자리가 남지 않게
    else if (n >= 1) set("defaultWorkerCount", Math.min(n, 100));
  }

  /** **고친 칸만** 보낸다. 아무것도 안 고쳐도 내 단가표가 생긴다. */
  async function create() {
    if (!sample.ok) { toast.error(sample.error); return; }
    const { busy: sending, unknown: asked } = requestStatus();
    if (sending) return;
    const named = latest.current.ownList?.id ?? null; // 단추에 적힌 단가표 — null 이면 새로 만든다
    let failed = named === null ? "단가표를 만들지 못했습니다" : "저장에 실패했습니다";
    try {
      if (asked) { // 앞서 누른 것이 됐는지부터
        const { done, now } = await settle();
        const again = asked.by === mounted;
        if (again && finished.current) return;
        // 이 화면이 누른 것이고 쓰는 단가표가 그대로일 때만 이어서 한다 (됐으면 그 요청이 만든 단가표에)
        if (!again || !mounted.current || now.activePresetId !== (named ?? (done ? asked.id : null))) {
          if (mounted.current) (done ? follow : catchUp)(now); // 된 것은 `finish` 가 알렸다
          tellStopped(asked, done, again && (!done || !mounted.current));
          router.refresh(); // 그새 내 단가를 쓰고 있을 수 있다
          return;
        }
      }
      const { prices: sent, server: known, ownList: own } = latest.current;
      const typed = typedNow();
      const base = own?.id ?? null;
      if (base !== null) failed = "저장에 실패했습니다";
      const id = newRequestId();
      const { done, now } = await send({
        by: mounted, id, key: "start", failed,
        url: "/api/settings",
        init: jsonInit("POST", {
          ...changedEntries(sent, pricesOf(known)),
          ...(askCompany && companyName.trim() ? { companyName: companyName.trim() } : {}),
          ...(askCompany && companyPhone.trim() ? { companyPhone: companyPhone.trim() } : {}),
          basePresetId: base, saveList: base === null ? {} : true,
        }),
        finish: (state) => {
          const target = base ?? id;
          const list = listIn(state, target);
          const since = sinceThen(state, target); // 늦게 알았다 — 그 뒤 다른 화면에서 지웠거나 다른 단가표를 썼다
          const more = mounted.current && typedNow() !== typed; // 끊긴 뒤에 더 고쳤다 — 이어서 담는다
          dismissSwitchToast();
          router.refresh(); // 뒤로 가도 홈·설정이 라우터 캐시의 옛 단가로 보이지 않게
          if (!mounted.current || !list || since) {
            openScreen()?.take(state); // 저장하는 사이 설정 화면으로 갔다 — 앱 기본값인 줄 알고 있다가 다음 저장이 거절된다
            tell(list ? `${base === null ? "새 단가표 " : ""}'${list.name}'에 저장했습니다` : "저장했습니다", { description: since });
          }
          if (more) { follow(state, sent); return; }
          if (!mounted.current) return;
          finished.current = true;
          if (!list || since) { allowLeave(); router.push("/settings"); return; } // 무엇을 쓰는지 거기서 보인다
          setMade(list.name);
          window.scrollTo(0, 0);
        },
      });
      if (done) return;
      if (mounted.current) catchUp(now);
      else router.refresh(); // 나갔다 다시 연 이 화면이 그새 바뀐 단가표를 모르는 채 있지 않게
      toast.error(mounted.current ? `${failed} — 다시 눌러 주세요` : failed);
    } catch (e) {
      // 다른 화면에서 이미 만들었다 — 다시 눌러도 계속 거절되므로 새로 열게 한다 (홈 화면 앱에는 새로고침 단추가 없다).
      if (e instanceof ApiError && e.code === "settings_stale") {
        toast.error(e.message, { duration: 20_000, action: { label: "새로고침", onClick: () => {
          // 토스트는 다른 화면까지 따라간다 — 거기서 누르면 그 화면에 적던 글이 사라지지 않게.
          if (window.location.pathname !== "/settings/start") { router.refresh(); return; }
          allowLeave();
          window.location.reload();
        } } });
      } else toastError(e, failed, { keepInput: true });
    }
  }

  if (made !== null) {
    return (
      <>
        <AppHeader title="내 단가표 만들기" showBack={false} />
        <div className="max-w-lg mx-auto px-4 pt-10 text-center">
          <div className="w-16 h-16 rounded-3xl bg-primary/10 text-primary mx-auto mb-4 grid place-items-center"><Check size={32} strokeWidth={2.6} /></div>
          <h2 className="text-lg font-bold text-foreground">&lsquo;{made}&rsquo;에 저장했습니다</h2>
          <p className="text-sm text-muted-foreground mt-2 leading-relaxed">
            이제부터 이 단가로 견적을 만듭니다.<br />나머지 단가도 설정에서 고치면 여기에 쌓입니다.
          </p>
          <div className="mt-8 space-y-2.5">
            <Button onClick={() => router.push(hasSites ? "/" : "/sites/new")} className="w-full h-14 text-base font-semibold rounded-2xl pressable">
              {hasSites ? "현장 목록으로" : "첫 현장 등록하기"}
            </Button>
            <Button variant="outline" onClick={() => router.push("/settings")} className="w-full h-12 text-sm font-semibold rounded-2xl pressable">
              나머지 단가 보기
            </Button>
          </div>
        </div>
      </>
    );
  }

  if (!onAppDefault && ownList === null) {
    return (
      <>
        <AppHeader title="내 단가표 만들기" />
        <div className="max-w-lg mx-auto px-4 pt-10 text-center">
          <p className="text-base font-semibold text-foreground">이미 내 단가를 쓰고 있습니다</p>
          <p className="text-sm text-muted-foreground mt-1.5 mb-6">단가를 고치거나 단가표를 더 만드는 건 설정에서 합니다</p>
          <Button onClick={() => router.push("/settings")} className="w-full h-12 text-sm font-semibold rounded-2xl pressable">설정으로</Button>
        </div>
      </>
    );
  }

  function leaveByHeader() {
    if (dirty && !confirmLeave()) return false;
    allowLeave(); // 방금 물었다 — 뒤로 가기를 막는 쪽이 또 묻지 않게
    return true;
  }

  const gap = sample.ok && before.ok ? sample.finalPrice - before.finalPrice : 0;
  return (
    <>
      <AppHeader title="내 단가표 만들기" subtitle="앱 기본값에서 시작 — 다른 숫자만 고치세요" beforeBack={leaveByHeader} />
      {/* 저장하는 사이 친 글자가 빠진 채 끝나지 않게 */}
      <fieldset disabled={busy} className="block min-w-0 max-w-lg mx-auto px-4 pt-3 pb-36 space-y-3">
        <section aria-label="예시로 볼 공사" className="space-y-1.5">
          <p className="text-xs text-muted-foreground px-1 pb-0.5">예시 견적으로 보면서 맞추세요</p>
          <div className="flex gap-1.5">
            {CONSTRUCTION_TYPES.map((t) => (
              <Chip key={t.value} active={sampleType === t.value} onClick={() => setSampleType(t.value)}>{t.label.split(" (")[0]}</Chip>
            ))}
          </div>
          <div className="flex gap-1.5">
            {SAMPLE_PYEONG.map((p) => (
              <Chip key={p} active={samplePyeong === p} onClick={() => setSamplePyeong(p)}>{p}평</Chip>
            ))}
          </div>
        </section>
        {/* 금액만 위에 붙는다 — 고르는 단추까지 붙이면 폰 자판이 올라왔을 때 치는 칸을 가린다 */}
        <section aria-label="예시 견적" className="sticky top-[calc(3.5rem+env(safe-area-inset-top)+0.25rem)] z-20 bg-card rounded-2xl border-2 border-primary/30 shadow-md px-3.5 py-2.5">
          {sample.ok ? (
            <div aria-live="polite">
              <p className="text-xl font-bold text-foreground tabular-nums leading-tight">
                {formatKRW(sample.finalPrice)}
                <span className="text-xs font-medium text-muted-foreground ml-1.5">{sample.vatIncluded ? "부가세 포함" : "부가세 별도"}</span>
              </p>
              <p className="text-xs text-muted-foreground tabular-nums mt-0.5">
                평당 {formatKRW(sample.pyeongPrice)} · {sample.workerCount}명 × {sample.workDays}일 · 원가 {formatKRW(sample.totalCost)}
              </p>
              <p className={`text-xs tabular-nums mt-0.5 ${gap === 0 ? "text-muted-foreground" : "font-semibold text-primary"}`}>
                {changed.size === 0 ? "앱 기본값 그대로" : gap === 0 ? "이 예시에서는 앱 기본값과 금액이 같습니다" : `앱 기본값보다 ${formatKRW(Math.abs(gap))} ${gap > 0 ? "높음" : "낮음"}`}
              </p>
            </div>
          ) : (
            <p className="text-xs text-red-700" role="alert">{sample.error}</p>
          )}
        </section>

        <Card title="인건비">
          <Row label="1인 1일 인건비" was={changed.get("dailyWage")}>
            <Money id="start-wage" value={prices.dailyWage} unit="원" onChange={(n) => set("dailyWage", n)} label="1인 1일 인건비" />
          </Row>
          <div className="py-3">
            <p className="text-sm font-medium text-foreground">보통 나가는 인원</p>
            <Was text={changed.get("defaultWorkerCount")} />
            {/* 칸을 나가면 실제로 쓰는 인원으로 — 0·2.5·150 을 치면 화면과 저장되는 수가 달랐다 */}
            <div className="mt-2" onFocus={() => { workersBefore.current = prices.defaultWorkerCount; }} onBlur={() => setWorkers(String(prices.defaultWorkerCount))}>
              <NumberStepper value={workers} onChange={changeWorkers} min={1} max={100} unit="명" inputLabel="보통 나가는 인원" />
            </div>
          </div>
          <Row label="하루에 하는 면적" hint={`약 ${Math.round(sqmToPyeong(prices.workDaysAreaDivisor))}평 · 작업 일수 계산`} was={changed.get("workDaysAreaDivisor")}>
            <Money id="start-area" value={prices.workDaysAreaDivisor} unit="㎡" min={1} onChange={(n) => set("workDaysAreaDivisor", n)} label="하루에 하는 면적" />
          </Row>
        </Card>

        <Card title="자재 매입 단가">
          <Row label="징크250 (m당)" was={changed.get("materialPriceZinc250PerM")}>
            <Money id="start-zinc" value={prices.materialPriceZinc250PerM} unit="원" onChange={(n) => set("materialPriceZinc250PerM", n)} label="징크250 m당 단가" />
          </Row>
          <Row label="S골 / 슬레이트 (m당)" was={changed.get("materialPriceSlatePerM")}>
            <Money id="start-slate" value={prices.materialPriceSlatePerM} unit="원" onChange={(n) => set("materialPriceSlatePerM", n)} label="S골 m당 단가" />
          </Row>
          <div className="py-3">
            <p className="text-sm font-medium text-foreground">주로 쓰는 하지</p>
            <Was text={changed.get("substructureMode")} />
            <div className="grid grid-cols-2 gap-2 mt-2">
              {([["wood", "목재"], ["steel", "철재"]] as const).map(([v, label]) => (
                <button
                  key={v} type="button" aria-pressed={prices.substructureMode === v} onClick={() => set("substructureMode", v)}
                  className={`pressable h-12 rounded-xl text-sm font-semibold border-2 ${prices.substructureMode === v ? "border-primary bg-primary/5 text-primary" : "border-border/60 bg-card text-foreground"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          {steel ? (
            <Row label="철재 하지 (개당)" hint="아연각관 40×40×6m" was={changed.get("substructureSteelPricePerPiece")}>
              <Money id="start-steel" value={prices.substructureSteelPricePerPiece} unit="원" onChange={(n) => set("substructureSteelPricePerPiece", n)} label="철재 하지 개당 단가" />
            </Row>
          ) : (
            <Row label="목재 하지 (개당)" hint="40×50×3.6m 낙송" was={changed.get("substructureWoodPricePerPiece")}>
              <Money id="start-wood" value={prices.substructureWoodPricePerPiece} unit="원" onChange={(n) => set("substructureWoodPricePerPiece", n)} label="목재 하지 개당 단가" />
            </Row>
          )}
        </Card>

        <Card title="마진">
          <Row label="기본 마진율" hint="매출 대비" was={changed.get("defaultMarginRate")}>
            <div className="relative">
              <BufferedNumberInput
                id="start-margin" aria-label="기본 마진율" value={prices.defaultMarginRate} scale={100} maxDecimals={2} min={-1} max={0.99}
                onValueChange={(n) => { if (n !== undefined) set("defaultMarginRate", n); }}
                className="h-12 text-right pr-9 text-base md:text-base font-semibold tabular-nums rounded-xl"
              />
              <Unit>%</Unit>
            </div>
          </Row>
        </Card>

        {askCompany && (
          <Card title="견적서에 찍을 회사 정보" note="나중에 넣어도 됩니다">
            <div className="py-3 space-y-3">
              <div>
                <Label htmlFor="start-company" className="text-xs text-muted-foreground mb-1.5 block font-medium">회사명</Label>
                <Input id="start-company" value={companyName} autoComplete="organization" placeholder="예: 한빛지붕" onChange={(e) => setCompanyName(e.target.value)} className="h-12 rounded-xl text-base md:text-base" />
              </div>
              <div>
                <Label htmlFor="start-phone" className="text-xs text-muted-foreground mb-1.5 block font-medium">대표 연락처</Label>
                <Input
                  id="start-phone" type="tel" inputMode="tel" autoComplete="tel" value={companyPhone} placeholder="010-1234-5678"
                  onChange={(e) => setCompanyPhone(formatWhileTyping(e.target, formatPhone))} onBlur={() => setCompanyPhone(formatPhone(companyPhone))}
                  className="h-12 rounded-xl text-base md:text-base tabular-nums"
                />
              </div>
            </div>
          </Card>
        )}

        <p className="text-xs text-muted-foreground text-center leading-relaxed px-2 break-keep">
          나머지 단가는 앱 기본값으로 두고 나중에 설정에서 고칠 수 있습니다.<br />지금 만들지 않아도 견적은 앱 기본값으로 바로 만들 수 있습니다.
        </p>
      </fieldset>
      <StickySubmit onClick={() => { void create(); }} disabled={busy} label={label} />
    </>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button" onClick={onClick} aria-pressed={active}
      className={`flex-1 h-11 rounded-xl text-xs font-semibold pressable ${active ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}
    >
      {children}
    </button>
  );
}

function Card({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="bg-card rounded-2xl border border-border/60 px-4 pt-4 pb-1">
      <h2 className="font-semibold text-foreground text-sm">{title}{note && <span className="font-normal text-xs text-muted-foreground"> · {note}</span>}</h2>
      <div className="divide-y divide-border/40">{children}</div>
    </section>
  );
}

function Row({ label, hint, was, children }: { label: string; hint?: string; was?: string; children: React.ReactNode }) {
  return (
    <div className="py-3 flex items-center gap-3">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-foreground">{label}</p>
        {hint && <p className="text-[11px] text-muted-foreground mt-0.5">{hint}</p>}
        <Was text={was} />
      </div>
      <div className="w-40 shrink-0">{children}</div>
    </div>
  );
}

function Was({ text }: { text?: string }) {
  return text === undefined ? null : <p className="text-[11px] font-medium text-amber-700 tabular-nums">앱 기본값 {text}</p>;
}

function Money({ id, label, value, unit, min = 0, onChange }: { id: string; label: string; value: number; unit: string; min?: number; onChange: (n: number) => void }) {
  return (
    <div className="relative">
      <BufferedNumberInput
        id={id} aria-label={label} value={value} integer grouping min={min}
        onValueChange={(n) => { if (n !== undefined) onChange(n); }}
        className="h-12 text-right pr-9 text-base md:text-base font-semibold tabular-nums rounded-xl scroll-mt-40"
      />
      <Unit>{unit}</Unit>
    </div>
  );
}

function Unit({ children }: { children: React.ReactNode }) {
  return <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground font-medium pointer-events-none">{children}</span>;
}

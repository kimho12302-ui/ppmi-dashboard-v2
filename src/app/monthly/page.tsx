"use client";

import { Suspense, useCallback, useMemo, useState, useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { PageShell } from "@/components/page-shell";
import { Card, CardContent } from "@/components/ui/card";
import { useFetch, useFilterParams } from "@/hooks/use-dashboard-data";
import { AD_CHANNEL_COLORS, BRAND_LABELS } from "@/lib/types";
import { useMargin } from "@/hooks/use-margin";
import { LEGACY_PROFIT_LABEL, MARGIN_ITEMS, marginNotes, type MarginSum } from "@/lib/margin";
import { MarginCloseCard } from "@/components/margin-close-card";
import { useConfig } from "@/hooks/use-config";
import { formatCurrency, formatNumber, formatPercent, cn } from "@/lib/utils";
import { kstDate } from "@/lib/date";
import { BlPnlView, PNL_DEFAULT_PICK, isPnlPick, type PnlPick } from "@/components/bl-pnl-view";
import { md } from "@/lib/sales-through-label";
import {
  LineChart, Line, ReferenceLine,
  XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, ComposedChart, Bar,
} from "recharts";
import { WaterfallChart } from "@/components/charts/waterfall-chart";
import { xAxisProps, yAxisProps, gridProps, legendProps, tooltipProps, barProps, activeDotProps, useEnterAnim, tickOf, BAR_RADIUS, useSeriesToggle, legendToggleProps, totalTooltipProps } from "@/components/charts/chart-style";
import { topVisibleKey } from "@/lib/chart-math";
import { FinePrint } from "@/components/ui/fine-print";

interface MonthlySummary {
  month: string;
  revenue: number;
  orders: number;
  adSpend: number;
  cogs: number;
  shippingCost: number;
  profit: number;
  profitRate: number;
  roas: number;
  mer: number;
  cv: number;
  aov: number;
  adRatio: number;
  cac: number;
  channelCosts: Record<string, number>;
  /** 잡비(이익·MER 에만 반영). 옛 응답에는 없을 수 있다 */
  miscCost?: number;
  /** 비율(ROAS·MER·광고비중·CAC)의 분모 = 판매 원장 마지막 날까지의 매체비(QA 3회차). 끝난 달은 adSpend 와 같다 */
  adSpendToSales?: number;
  /** 비율을 판매 원장 마지막 날에서 잘랐으면 그 날(「~M/D」 표시). 안 잘랐으면 null */
  ratioThrough?: string | null;
  /** 판매 원장 마지막 날 조회가 실패한 진행 중인 달: 비율을 어디까지로 나눌지 몰라 "-" */
  ratioUnknown?: boolean;
  revGrowth?: number;
  orderGrowth?: number;
}

interface YTD {
  revenue: number;
  orders: number;
  adSpend: number;
  cogs: number;
  shippingCost: number;
  profit: number;
  profitRate: number;
  roas: number;
  aov: number;
}

interface MonthlyData {
  summary: MonthlySummary[];
  ytd: YTD;
  year: string;
  /** 진행 중인 달. salesDays = 그 달에 판매 원장이 들어온 날 수(오늘 제외). null = 판매 원장 마지막 날 조회 실패. */
  inProgress?: { month: string; salesDays: number | null; salesThrough: string | null } | null;
  /** 판매 원장 마지막 날 조회가 실패했을 때의 사유. 있으면 「(N일)」 대신 표시를 생략한다. */
  salesThroughError?: string | null;
  /** 원가 매칭률(0~1, 행 단위, Overview 와 같은 방식). 판매 행이 없으면 null */
  cogsMatchRate?: number | null;
}

// 미니 선 그래프 색: 무채색(시각화 아카이브 원칙). 매출→이익 워터폴 색은 globals.css --wf-* (2026-11-10).
const C_LINE = "#475569";
/** 그 달 비율(ROAS·MER)을 낼 수 있는지: 판매 원장 조회가 실패한 진행 중인 달이거나 판매 집계일까지 광고비가 0 이면 "-" */
const ratioOk = (m: { ratioUnknown?: boolean; adSpendToSales?: number; adSpend: number }) =>
  !m.ratioUnknown && (m.adSpendToSales ?? m.adSpend) > 0;
/** 비율 미니 그래프 두 칸. 축 하나에 단위 하나 */
const RATIO_CHARTS = [
  { key: "profitRate", title: "이익률", axis: (v: number) => `${v.toFixed(0)}%`, tip: (v: number) => `${v.toFixed(1)}%` },
  { key: "roas", title: "ROAS (매출 ÷ 광고비)", axis: (v: number) => `${v.toFixed(1)}x`, tip: (v: number) => `${v.toFixed(2)}x` },
] as const;

export default function MonthlyPage() {
  return (
    <Suspense fallback={<div className="p-8 text-muted-foreground">로딩 중...</div>}>
      <MonthlyInner />
    </Suspense>
  );
}

// 보기 두 개 (2026-10-28): 요약 | 밸런스랩 제품별 손익. 손익은 원래 /brand/balancelab/pnl 이었는데
// 사이드바가 길어져 이 페이지 안으로 옮겼다. 보기·연도·제품은 URL 에 남겨 새로고침·공유해도 그대로 열린다.
//   /monthly                              요약, 올해
//   /monthly?view=pnl&product=food&year=2025  손익, 음식물, 2025년
// 기본값(view=summary, product=nutrition, year=올해)은 URL 에서 뺀다.
type MonthlyView = "summary" | "pnl";
const VIEWS: { key: MonthlyView; label: string }[] = [
  { key: "summary", label: "요약" },
  { key: "pnl", label: "밸런스랩 제품별 손익" },
];

const segBtn = (active: boolean) => cn(
  "px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap",
  active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
);

function MonthlyInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { brand } = useFilterParams();
  const { brandMap } = useConfig();
  const currentYear = Number(kstDate().slice(0, 4));
  const years = [currentYear - 1, currentYear];

  const view: MonthlyView = searchParams.get("view") === "pnl" ? "pnl" : "summary";
  const yearParam = Number(searchParams.get("year"));
  const year = years.includes(yearParam) ? yearParam : currentYear;
  const productParam = searchParams.get("product");
  const pick: PnlPick = isPnlPick(productParam) ? productParam : PNL_DEFAULT_PICK;

  /** 보기·연도·제품을 URL 에 쓴다. 기간·브랜드 같은 다른 쿼리는 그대로 둔다. replace 라 뒤로가기가 쌓이지 않는다 */
  const setQuery = useCallback((patch: { view?: MonthlyView; year?: number; product?: PnlPick }) => {
    const params = new URLSearchParams(searchParams.toString());
    const put = (key: string, value: string, def: string) => {
      if (value === def) params.delete(key); else params.set(key, value);
    };
    const nextView = patch.view ?? view;
    put("view", nextView, "summary");
    if (patch.year !== undefined) put("year", String(patch.year), String(currentYear));
    if (nextView === "pnl") {
      if (patch.product !== undefined) put("product", patch.product, PNL_DEFAULT_PICK);
    } else {
      params.delete("product");
    }
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [searchParams, router, pathname, view, currentYear]);

  const [brandFilter, setBrandFilter] = useState(brand);
  // 글로벌 브랜드 필터 변경 시 동기화 (마운트 시 brand가 늦게 로드돼 '전체'로 리셋되던 버그)
  useEffect(() => { setBrandFilter(brand || "all"); }, [brand]);

  // Brand list (hard-coded since we know brands)
  const brands = ["all", "nutty", "ironpet", "saip", "balancelab"];

  return (
    <PageShell
      title="월별 요약"
      description={view === "pnl"
        ? "밸런스랩 제품별 손익 · 시트 「★브랜드별 매출」 밸런스랩 제품 블록을 판매 원장·광고비 원장으로 자동 계산"
        : "월별 성과 요약 · 원가/이익 분석"}
      hideFilters
    >
      {/* Controls */}
      <div className="flex flex-wrap items-center gap-4">
        {/* 보기 전환 */}
        <div data-tour="monthly-view-tabs" className="flex items-center gap-0.5 rounded-lg bg-muted p-1" role="tablist" aria-label="보기">
          {VIEWS.map((v) => (
            <button key={v.key} role="tab" aria-selected={view === v.key} onClick={() => setQuery({ view: v.key })} className={segBtn(view === v.key)}>
              {v.label}
            </button>
          ))}
        </div>

        {/* Year selector: 두 보기가 같은 연도를 쓴다 */}
        <div data-tour="monthly-year" className="flex items-center gap-0.5 rounded-lg bg-muted p-1">
          {years.map((y) => (
            <button key={y} onClick={() => setQuery({ year: y })} className={segBtn(year === y)}>
              {y}년
            </button>
          ))}
        </div>

        {/* Brand filter: 손익 보기는 밸런스랩 전용이라 숨긴다 */}
        {view === "summary" && (
          <div data-tour="monthly-brand" className="flex items-center gap-0.5 rounded-lg bg-muted p-1">
            {brands.map((b) => (
              <button key={b} onClick={() => setBrandFilter(b)} className={segBtn(brandFilter === b)}>
                {b === "all" ? "전체" : (brandMap[b]?.label || BRAND_LABELS[b] || b)}
              </button>
            ))}
          </div>
        )}
      </div>

      {view === "pnl"
        ? <BlPnlView year={String(year)} pick={pick} onPickChange={(p) => setQuery({ product: p })} />
        : <SummaryView year={year} brandFilter={brandFilter} />}
    </PageShell>
  );
}

/** 표의 이익·이익률 두 칸. 자료가 없으면 「-」, 며칠 빠졌으면 「일부」와 빠진 날(마우스를 올리면) */
function ProfitCells({ sum, labelOf }: { sum: MarginSum | null; labelOf: (b: string) => string }) {
  if (!sum || sum.profit === null) return <><td className="py-2 pr-3 text-right text-muted-foreground">-</td><td className="py-2 text-right text-muted-foreground">-</td></>;
  const color = sum.profit >= 0 ? "text-emerald-600" : "text-red-500";
  return (
    <>
      <td className={cn("py-2 pr-3 text-right font-medium whitespace-nowrap", color)} title={marginNotes(sum, labelOf).join(" · ") || undefined}>
        {formatCurrency(sum.profit)}
        {sum.missing.length > 0 && <span className="ml-1 text-[10px] font-normal text-muted-foreground">일부</span>}
      </td>
      <td className={cn("py-2 text-right", color)}>{sum.rate === null ? "-" : formatPercent(sum.rate)}</td>
    </>
  );
}

/** 요약 보기. 이 보기가 떠 있을 때만 월별 요약 API 를 부른다 */
function SummaryView({ year, brandFilter }: { year: number; brandFilter: string }) {
  const { data, loading } = useFetch<MonthlyData>(
    `/api/monthly-summary?year=${year}&brand=${brandFilter}`
  );

  // 이익은 일별 매출 보고 마진과 같은 기준(2026-12-31, /api/margin). 자료가 없는 달은 0 이 아니라 「-」
  const margin = useMargin(brandFilter, `${year}-01-01`, `${year}-12-31`);
  const legacy = margin.state === "legacy";
  const marginByMonth = useMemo(() => new Map((margin.data?.months ?? []).map((m) => [m.month, m.sum])), [margin.data]);
  const marginOf = (month: string): MarginSum | null => {
    const s = marginByMonth.get(month);
    return s && s.profit !== null ? s : null;
  };

  const enterAnim = useEnterAnim();
  const [wfMonth, setWfMonth] = useState<string | null>(null);
  const summary = useMemo(() => data?.summary || [], [data]);
  const rawSummary = summary;
  const ytd = data?.ytd;
  const reversed = [...summary].reverse(); // desc for table
  const inProgress = data?.inProgress ?? null;

  // 채널별 광고비 ((M)Dash Board 재현)
  const CH_LABEL: Record<string, string> = { meta: "메타", naver_search: "네이버검색", naver_shopping: "네이버쇼핑", google_pmax: "구글P-Max", google_search: "구글검색", google_ads: "구글", coupang_ads: "쿠팡", gfa: "GFA", gdn: "GDN", influencer: "인플루언서" };
  // 매체 색은 types.ts 정본(AD_CHANNEL_COLORS)을 쓴다(같은 매체 = 모든 화면 같은 색, 2026-11-09).
  // 정본에 없는 옛 원장 키(google_ads·gdn·influencer)만 여기서 따로 칠한다.
  const CH_COLOR: Record<string, string> = { google_ads: "#fbbf24", gdn: "#a78bfa", influencer: "#ec4899", ...AD_CHANNEL_COLORS };
  const channelKeys = Array.from(new Set(summary.flatMap((m) => Object.keys(m.channelCosts || {})))).filter(Boolean);
  // 범례로 매체 골라 보기. 툴팁 합계 = 보이는 매체 광고비 합
  const channelToggle = useSeriesToggle(channelKeys);
  const channelTop = topVisibleKey(channelKeys, channelToggle.hidden);
  // 차트 축: 데이터가 있는 첫 달~마지막 달 사이의 빈 달도 빠지지 않게 채운다(2026-10-28).
  // 금액은 0, 비율(이익률·ROAS)은 0 이 아니라 빈칸(null). 첫 데이터 달 이전은 수집 전이라 넣지 않는다.
  // 표는 서버가 계산한 전월비가 있어 행을 끼워 넣지 않는다.
  const chartSummary = useMemo(() => {
    // 비율을 낼 수 없는 달(판매 집계일까지 광고비 0, 또는 판매 원장 조회 실패)은 ROAS 를 0 이 아니라 빈칸으로.
    // 이익률은 이익 자료가 있는 달만. 없는 달은 선을 끊는다.
    const summary = rawSummary.map((m) => ({
      ...m,
      ...(ratioOk(m) ? {} : { roas: null as unknown as number }),
      ...(legacy ? {} : { profitRate: (marginByMonth.get(m.month)?.rate ?? null) as unknown as number }),
    }));
    if (summary.length < 2) return summary as (Omit<MonthlySummary, "profitRate" | "roas"> & { profitRate: number | null; roas: number | null })[];
    const byMonth = new Map(summary.map((m) => [m.month, m]));
    const out: (Omit<MonthlySummary, "profitRate" | "roas"> & { profitRate: number | null; roas: number | null })[] = [];
    let [y, mo] = summary[0].month.split("-").map(Number);
    const last = summary[summary.length - 1].month;
    for (let i = 0; i < 240; i++) {
      const key = `${y}-${String(mo).padStart(2, "0")}`;
      if (key > last) break;
      out.push(byMonth.get(key) || {
        month: key, revenue: 0, orders: 0, adSpend: 0, cogs: 0, shippingCost: 0, profit: 0,
        profitRate: null, roas: null, mer: 0, cv: 0, aov: 0, adRatio: 0, cac: 0, channelCosts: {},
      });
      mo += 1; if (mo > 12) { mo = 1; y += 1; }
    }
    return out;
  }, [rawSummary, legacy, marginByMonth]);
  const channelData = chartSummary.map((m) => ({ month: m.month, ...m.channelCosts }));
  // 워터폴 달 고르기: 매출이 있는 달만, 기본은 마지막으로 끝난 달(진행 중인 달은 판매 일부·광고비 전부라 이익이 왜곡된다)
  const wfMonths = rawSummary.filter((m) => m.revenue > 0 && (legacy || marginOf(m.month)));
  const wfDefault = [...wfMonths].reverse().find((m) => m.month !== inProgress?.month) ?? wfMonths[wfMonths.length - 1];
  const wfRow = wfMonths.find((m) => m.month === wfMonth) ?? wfDefault ?? null;
  const wfSum = wfRow ? marginOf(wfRow.month) : null;

  // 이익 각주 (2026-11-04). 이익은 매출에서 광고비·잡비·원가·배송비를 뺀 값인데
  //  (1) 원가표에 없는 제품은 원가 0 으로 들어가 이익이 커 보이고(Overview 와 같은 매칭률 기준)
  //  (2) 배송비 원장이 비어 있으면 배송비가 전 달 0 으로 들어간다. 둘 다 숫자 옆에서 알려야 한다.
  const cogsMatchRate = data?.cogsMatchRate ?? null;
  const labelOf = (b: string) => BRAND_LABELS[b] || b;
  const total = margin.data?.total ?? null;
  const totalNotes = margin.state === "error" ? ["이익 자료를 읽지 못했습니다"] : total ? marginNotes(total, labelOf) : [];
  const ytdProfit = legacy ? ytd?.profit ?? null : total?.profit ?? null;
  const ytdRate = legacy ? ytd?.profitRate ?? null : total?.rate ?? null;
  const signColor = (v: number | null) => (v === null ? "text-muted-foreground" : v >= 0 ? "text-emerald-600" : "text-red-500");
  const profitNotes: string[] = [];
  // 늘 보이는 한 줄용 짧은 말(2026-12-03 「설명이 너무 많다」). 전문(profitNotes)은 「자세히」 안
  const profitShort: string[] = [];
  if (cogsMatchRate != null) {
    const pct = Math.round(cogsMatchRate * 100);
    profitNotes.push(cogsMatchRate < 0.95
      ? `원가 매칭 ${pct}%: 원가표에 없는 제품 판매분은 원가 0으로 계산돼 금액이 실제보다 크게 표시됩니다`
      : `원가 매칭 ${pct}%`);
    profitShort.push(cogsMatchRate < 0.95 ? `원가 매칭 ${pct}%라 실제보다 크게 보임` : `원가 매칭 ${pct}%`);
  }
  if (summary.length > 0 && summary.every((m) => !m.shippingCost)) {
    profitNotes.push("배송비 원장이 비어 있어 배송비가 전 달 0으로 계산됩니다");
    profitShort.push("배송비 원장 비어 있음");
  }

  if (loading) {
    return <div className="h-64 bg-muted rounded-lg animate-pulse" />;
  }

  return (
    <>
      {/* YTD Summary */}
      {ytd && (
        <div className="space-y-1.5">
          <div data-tour="monthly-ytd" className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">YTD 매출</p>
                <p className="text-xl font-bold">{formatCurrency(ytd.revenue)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">YTD 광고비</p>
                <p className="text-xl font-bold">{formatCurrency(ytd.adSpend)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">YTD 원가</p>
                <p className="text-xl font-bold">{formatCurrency(ytd.cogs)}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">{legacy ? LEGACY_PROFIT_LABEL : total?.missing.length ? `이익 (자료 있는 ${total.days}일)` : "YTD 이익"}</p>
                <p className={cn("text-xl font-bold", signColor(ytdProfit))}>
                  {ytdProfit === null ? "-" : formatCurrency(ytdProfit)}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-xs text-muted-foreground">{legacy ? "매출 대비" : "이익률 (부가세 뺀 매출 대비)"}</p>
                <p className={cn("text-xl font-bold", signColor(ytdRate))}>
                  {ytdRate === null ? "-" : formatPercent(ytdRate)}
                </p>
              </CardContent>
            </Card>
          </div>
          {/* 이익 각주: YTD 카드와 아래 표의 월별 이익·이익률에 같이 걸린다 */}
          {margin.state !== "loading" && (
            <FinePrint id="monthly-profit-note" tour="monthly-profit-note"
              summary={legacy ? `${LEGACY_PROFIT_LABEL}: ${profitShort.join(" · ")}` : totalNotes[0] ? `이익: ${totalNotes.join(" · ")}` : "이익은 일별 매출 보고 마진과 같은 기준입니다"}>
              {!legacy && <p>이익은 일별 매출 보고 마진과 같은 기준입니다. 부가세 뺀 매출에서 원가·판매 수수료·적립·물류비·광고비를 빼고 고객이 낸 배송비를 더합니다. 자료가 없는 달은 「-」입니다.</p>}
              {legacy && <p>{LEGACY_PROFIT_LABEL}: 매출 − 광고비 − 원가 − 잡비 − 배송비 원장. 수수료와 부가세를 빼지 않아 실제 이익보다 큽니다. {profitNotes.join(" · ")}</p>}
            </FinePrint>
          )}
        </div>
      )}

      {/* 워터폴(2026-11-10). 이익 자료가 있는 달만 고를 수 있다(2026-12-31). 이익 표가 아직 없을 때만 옛 계산을 옛 이름으로 그린다 */}
      <Card data-tour="monthly-chart-cost">
        <CardContent className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-2 mb-1">
            <div>
              <h3 className="font-semibold text-sm">{legacy ? `매출에서 ${LEGACY_PROFIT_LABEL}까지` : "매출에서 이익까지"} · {wfRow ? `${Number(wfRow.month.slice(0, 4))}년 ${Number(wfRow.month.slice(5))}월` : "-"}</h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                {legacy ? "수수료·물류비 자료가 아직 없어 광고비와 원가까지만 뺍니다." : "부가세를 뺀 매출에서 비용을 차례로 빼면 이익이 남습니다."} 막대 위 숫자는 만 원입니다.
              </p>
            </div>
            <label data-tour="monthly-waterfall-month" className="flex items-center gap-1.5 text-xs text-muted-foreground">
              달
              <select value={wfRow?.month ?? ""} onChange={(e) => setWfMonth(e.target.value)}
                className="text-xs px-2 py-1 rounded-md bg-muted border-none text-foreground">
                {wfMonths.map((m) => (
                  <option key={m.month} value={m.month}>{m.month}{m.month === inProgress?.month ? " (진행 중)" : ""}</option>
                ))}
              </select>
            </label>
          </div>
          {wfRow && wfRow.month === inProgress?.month && (
            <p className="text-xs text-amber-700 dark:text-amber-500 mb-1">
              진행 중인 달이라 흐리게 그립니다. {wfSum ? "이익 자료가 들어온 날까지만 더한 값입니다." : `${inProgress.salesDays != null ? `판매는 ${inProgress.salesDays}일치만 들어왔고` : "판매가 며칠치 들어왔는지 조회하지 못했고"} 광고비는 오늘까지 쓴 돈 전부라 실제보다 작게 보입니다.`} 완료된 달과 견주지 마세요.
            </p>
          )}
          {margin.state === "loading" ? <div className="h-60 bg-muted rounded-lg animate-pulse" />
            : !wfRow ? <p className="text-sm text-muted-foreground py-8 text-center">{margin.state === "error" ? "이익 자료를 읽지 못했습니다." : "이 해에 이익 자료가 있는 달이 없습니다."}</p>
            : wfSum ? (
              <div className="overflow-x-auto"><div className="min-w-[640px]">
                <WaterfallChart faded={wfRow.month === inProgress?.month} steps={[
                  { key: "net", label: "매출", amount: wfSum.net, kind: "start", note: "부가세를 뺀 매출. 원가를 모르는 매출은 넣지 않습니다" },
                  ...MARGIN_ITEMS.flatMap((i) => {
                    const v = wfSum.items[i.key];
                    return v === null ? [] : [{ key: i.key, label: i.label, amount: i.sign === 1 ? -v : v, kind: "minus" as const }];
                  }),
                  { key: "profit", label: "이익", amount: wfSum.profit ?? 0, kind: "result", note: marginNotes(wfSum, labelOf).join(" · ") || undefined },
                ]} />
              </div></div>
            ) : (
              <WaterfallChart faded={wfRow.month === inProgress?.month} steps={[
                { key: "revenue", label: "매출", amount: wfRow.revenue, kind: "start", note: "판매 원장 자체매출(부가세 포함, 공구 별도 판매처 행 제외)" },
                { key: "cogs", label: "원가", amount: wfRow.cogs, kind: "minus", note: "원가표에 맞춘 제품 원가 합. 원가표에 없는 제품은 0 으로 들어갑니다" },
                { key: "ad", label: "광고비", amount: wfRow.adSpend, kind: "minus", note: "그 달 매체 광고비 합(진행 중인 달은 오늘까지)" },
                ...(wfRow.shippingCost ? [{ key: "ship", label: "배송비", amount: wfRow.shippingCost, kind: "minus" as const, note: "배송비 원장 합" }] : []),
                ...(wfRow.miscCost ? [{ key: "misc", label: "잡비", amount: wfRow.miscCost, kind: "minus" as const, note: "잡비 원장(misc_costs) 합" }] : []),
                { key: "profit", label: "남은 금액", amount: wfRow.profit, kind: "result", note: profitNotes.join(" · ") || undefined },
              ]} />
            )}
          <FinePrint id="monthly-waterfall" className="mt-2" summary="처음엔 마지막으로 끝난 달을 보여 줍니다">
            <p>
              처음엔 마지막으로 끝난 달을 보여 줍니다. 달별 비교는 아래 표와 이익률·ROAS 그래프로 합니다.
              {wfSum && <> 따로 계산하지 않는 항목은 막대를 그리지 않습니다. 검사 상품의 수수료는 원가에 들어 있습니다.</>}
              {wfSum && marginNotes(wfSum, labelOf).length > 0 && <> {marginNotes(wfSum, labelOf).join(" · ")}.</>}
            </p>
          </FinePrint>
        </CardContent>
      </Card>

      {margin.state === "ready" && (
        <MarginCloseCard year={year} brand={brandFilter}
          endedMonths={(margin.data?.months ?? []).filter((m) => m.sum.profit !== null && m.month < kstDate().slice(0, 7)).map((m) => m.month)} />
      )}

      {/* 이익률·ROAS: 단위가 달라 이중축이던 것을 단일축 미니 그래프 두 칸으로(2026-11-04) */}
      <div data-tour="monthly-chart-rate" className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {RATIO_CHARTS.map((g) => (
          <Card key={g.key}>
            <CardContent className="p-4">
              <h3 className="font-semibold text-sm mb-2">
                {g.key === "profitRate" && legacy ? `${LEGACY_PROFIT_LABEL} 비율` : g.title}
                {inProgress && <span className="ml-1 text-xs font-normal text-muted-foreground">(점선 원: 진행 중인 달)</span>}
              </h3>
              <ResponsiveContainer width="100%" height={140}>
                <LineChart data={chartSummary} margin={{ top: 4, right: 8, bottom: 0, left: -8 }}>
                  <CartesianGrid {...gridProps} />
                  <XAxis {...xAxisProps} tick={tickOf(9)} dataKey="month" tickFormatter={(v: string) => v.slice(2)} />
                  <YAxis {...yAxisProps} tick={tickOf(9)} tickFormatter={g.axis} width={44} />
                  {g.key === "profitRate" && <ReferenceLine y={0} stroke="var(--muted-foreground)" strokeDasharray="4 4" />}
                  <Tooltip {...tooltipProps({ kind: "line", tickFormatter: (v: never) => String(v).slice(2) })} formatter={(val) => [g.tip(Number(val)), g.title]} />
                  <Line
                    type="monotone" dataKey={g.key} stroke={C_LINE} strokeWidth={2} isAnimationActive={false}
                    dot={(props: { cx?: number; cy?: number; index?: number; payload?: { month: string } }) => {
                      const { cx, cy, index, payload } = props;
                      if (cx == null || cy == null) return <g key={`d-${index}`} />;
                      const live = payload?.month === inProgress?.month;
                      // 점은 속이 흰 작은 원. 진행 중인 달은 점선 원으로 흐리게(며칠치만 든 값이라 다른 달과 같은 무게로 보이면 안 된다)
                      return <circle key={`d-${index}`} cx={cx} cy={cy} r={live ? 3.2 : 2.6} fill="var(--card)" stroke={C_LINE}
                        strokeWidth={1.4} strokeDasharray={live ? "1.6 1.4" : undefined} strokeOpacity={live ? 0.75 : 1} />;
                    }}
                    {...activeDotProps}
                  />
                </LineChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* 매체별 광고비 (월별 스택) */}
      {channelKeys.length > 0 && (
        <Card data-tour="monthly-chart-channel">
          <CardContent className="p-4">
            <h3 className="font-semibold text-sm mb-3">채널별 광고비 추이</h3>
            <ResponsiveContainer width="100%" height={240}>
              <ComposedChart data={channelData}>
                <CartesianGrid {...gridProps} />
                <XAxis {...xAxisProps} dataKey="month" />
                <YAxis {...yAxisProps} tickFormatter={(v) => `${(v / 10000).toFixed(0)}만`} />
                <Tooltip
                  {...tooltipProps({ kind: "bar" })}
                  formatter={(val, name) => [formatCurrency(Number(val)), CH_LABEL[name as string] || name]}
                  {...totalTooltipProps({ sumKeys: channelKeys, hiddenKeys: channelToggle.hidden, formatTotal: formatCurrency })}
                />
                <Legend {...legendProps} {...legendToggleProps(channelToggle)} formatter={(v) => CH_LABEL[v] || v} />
                {channelKeys.map((ch) => (
                  <Bar {...barProps} {...enterAnim} key={ch} dataKey={ch} name={ch} stackId="ch" fill={CH_COLOR[ch] || "#9ca3af"} hide={channelToggle.isHidden(ch)}
                    radius={ch === channelTop ? BAR_RADIUS : undefined} />
                ))}
              </ComposedChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {/* Table */}
      <Card data-tour="monthly-table">
        <CardContent className="p-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left border-b text-muted-foreground">
                <th className="pb-2 pr-3">월</th>
                <th className="pb-2 pr-3 text-right">매출</th>
                <th className="pb-2 pr-3 text-right">전월비</th>
                <th className="pb-2 pr-3 text-right">주문</th>
                <th className="pb-2 pr-3 text-right">AOV</th>
                <th className="pb-2 pr-3 text-right">광고비</th>
                <th className="pb-2 pr-3 text-right">광고비중</th>
                <th className="pb-2 pr-3 text-right">CAC</th>
                <th className="pb-2 pr-3 text-right">원가</th>
                <th className="pb-2 pr-3 text-right">ROAS</th>
                <th className="pb-2 pr-3 text-right">MER</th>
                <th className="pb-2 pr-3 text-right">{legacy ? LEGACY_PROFIT_LABEL : "이익"}</th>
                <th className="pb-2 text-right">{legacy ? "매출 대비" : "이익률"}</th>
              </tr>
            </thead>
            <tbody>
              {reversed.map((r) => (
                <tr key={r.month} className="border-b border-border/50 hover:bg-muted/50">
                  {/* 진행 중인 달은 며칠치만 들어 있어 전월비를 비운다(서버도 revGrowth 를 주지 않는다). */}
                  <td className="py-2 pr-3 font-medium whitespace-nowrap">
                    {r.month}
                    {inProgress?.month === r.month && inProgress.salesDays != null && (
                      <span className="ml-1 text-[11px] font-normal text-muted-foreground" title="판매 원장이 들어온 날 수(오늘 제외). 달이 끝나지 않아 전월비를 내지 않습니다">
                        ({inProgress.salesDays}일)
                      </span>
                    )}
                  </td>
                  <td className="py-2 pr-3 text-right">{formatCurrency(r.revenue)}</td>
                  <td className="py-2 pr-3 text-right">
                    {r.revGrowth !== undefined && inProgress?.month !== r.month ? (
                      <span className={cn("text-xs", r.revGrowth >= 0 ? "text-emerald-500" : "text-red-500")}>
                        {r.revGrowth >= 0 ? "▲" : "▼"}{Math.abs(r.revGrowth).toFixed(0)}%
                      </span>
                    ) : <span className="text-xs text-muted-foreground">-</span>}
                  </td>
                  <td className="py-2 pr-3 text-right">{formatNumber(r.orders)}</td>
                  <td className="py-2 pr-3 text-right">{formatCurrency(r.aov)}</td>
                  <td className="py-2 pr-3 text-right">{formatCurrency(r.adSpend)}</td>
                  <td className={cn("py-2 pr-3 text-right", r.adRatio > 35 ? "text-red-500" : r.adRatio > 25 ? "text-yellow-600" : "text-foreground")}>
                    {r.ratioUnknown ? "-" : `${r.adRatio.toFixed(1)}%`}
                  </td>
                  <td className="py-2 pr-3 text-right">{!r.ratioUnknown && r.cac > 0 ? formatCurrency(Math.round(r.cac)) : "-"}</td>
                  <td className="py-2 pr-3 text-right">{formatCurrency(r.cogs)}</td>
                  {/* 진행 중인 달 등 판매가 덜 들어온 달의 비율은 판매 원장 마지막 날까지의 광고비로 나눈다(「~M/D」, QA 3회차) */}
                  <td className={cn("py-2 pr-3 text-right whitespace-nowrap", !ratioOk(r) ? "text-muted-foreground" : r.roas >= 3 ? "text-emerald-600" : r.roas >= 1 ? "text-yellow-600" : "text-red-500")}
                    title={r.ratioThrough ? `판매 집계일 ${md(r.ratioThrough)}까지의 매출 ÷ 같은 날까지의 광고비. 광고비 칸은 그 달 전체 금액입니다` : undefined}>
                    {ratioOk(r) ? `${r.roas.toFixed(2)}x` : "-"}
                    {r.ratioThrough && <span className="ml-1 text-[10px] text-muted-foreground">~{md(r.ratioThrough)}</span>}
                  </td>
                  <td className="py-2 pr-3 text-right text-muted-foreground">{ratioOk(r) ? `${(r.mer || 0).toFixed(2)}x` : "-"}</td>
                  {legacy
                    ? <><td className="py-2 pr-3 text-right">{formatCurrency(r.profit)}</td><td className="py-2 text-right">{formatPercent(r.profitRate)}</td></>
                    : <ProfitCells sum={marginOf(r.month)} labelOf={labelOf} />}
                </tr>
              ))}
              {reversed.length === 0 && (
                <tr>
                  <td colSpan={13} className="py-8 text-center text-muted-foreground">데이터 없음</td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </>
  );
}

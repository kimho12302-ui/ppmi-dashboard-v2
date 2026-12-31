"use client";

import { ProfitKpi } from "@/components/profit-kpi";
import { useMargin } from "@/hooks/use-margin";
import { Suspense, useMemo, useState } from "react";
import { PageShell } from "@/components/page-shell";
import { KpiCard } from "@/components/ui/kpi-card";
import { Card, CardContent } from "@/components/ui/card";
import { DateRangeSelector } from "@/components/ui/date-range-selector";
import { useFilterParams, useFetch } from "@/hooks/use-dashboard-data";
import { salesThroughLabel } from "@/lib/sales-through-label";
import { formatCurrency, formatNumber, formatPercent, cn } from "@/lib/utils";
import { BRAND_LABELS, AD_CHANNEL_COLORS, CHANNEL_COLORS, FALLBACK_COLOR } from "@/lib/types";
import { useConfig } from "@/hooks/use-config";
import { bucketize, bucketAxis, bucketLabel, isAfterLastData, lastDataDate, GRAN_LABELS, type Gran } from "@/lib/bucket";
import { StoreDetailChartView } from "@/components/store-detail-chart";
import { SectionHeading } from "@/components/ui/section";
import { ProductAdTable } from "@/components/product-ad-table";
import { ProductTrendChart } from "@/components/product-trend-chart";
import { ROAS_UNJUDGEABLE_LABEL } from "@/lib/conversion-tracking";
import { BlRetestSection } from "@/components/bl-retest-section";
import { BrandRepurchaseSection } from "@/components/brand-repurchase-section";
import { AttributionGap, type Attribution } from "@/components/attribution-gap";
import { ComposedChart, Bar, Line, XAxis, YAxis, Tooltip, Legend, ResponsiveContainer, CartesianGrid } from "recharts";
import {
  xAxisProps, yAxisProps, gridProps, legendProps, tooltipProps, barProps, activeDotProps, useEnterAnim, BAR_RADIUS,
  useSeriesToggle, legendToggleProps, totalTooltipProps,
} from "@/components/charts/chart-style";
import { topVisibleKey } from "@/lib/chart-math";
import { ToggleButtons } from "@/components/ui/toggle-buttons";

// 브랜드 종합 페이지 (2026-08): 사이드바 브랜드 클릭 시 진입.
// 개요와 달리 브랜드 탭(전체/펫/밸런스랩)을 두지 않는다 — 브랜드는 경로로 고정, 기간만 선택.

const VALID_BRANDS = ["pet", "nutty", "ironpet", "saip", "balancelab"];
const AD_CH_KOR: Record<string, string> = {
  meta: "메타", naver_search: "네이버 검색", naver_shopping: "네이버 쇼핑",
  google_pmax: "구글 P-Max", google_search: "구글 검색", gfa: "GFA", coupang_ads: "쿠팡 광고",
};

interface DashboardResp {
  kpi: { revenue: number; revenuePrev: number; adSpend: number; adSpendPrev: number; roas: number; roasPrev: number; roasThrough?: string | null; adSpendToSales?: number; orders: number; ordersPrev: number; profit: number; profitPrev: number; aov: number };
  trend: { date: string; revenue: number; adSpend: number }[];
  channels: { channel: string; spend: number; roas: number | null; excludedBrands?: string[]; reasons?: string[] }[];
  attribution?: Attribution;
}
interface ChannelGroupsResp {
  // roasToSales·adRatio = 판매 원장 마지막 날까지의 광고비 기준(/api/channel-groups, QA2 H2). adSpend = 기간 전체.
  groups: { key: string; label: string; revenue: number; adSpend: number; adSpendToSales?: number; roas: number; roasToSales?: number; adRatio: number; revDelta: number | null }[];
  compareThrough?: string | null;
  /** 날짜 × 판매처별 매출·광고비. 판매처 개별 추이 차트가 쓴다. */
  series?: ({ date: string } & Record<string, { revenue: number; adSpend: number } | string>)[];
}
interface BrandDetailResp {
  lineupBreakdown: { lineup: string; revenue: number; quantity: number; orders: number }[];
  topProducts: { product: string; revenue: number; quantity: number }[];
  stackSeries?: { date: string; byChannel: Record<string, number>; byProduct: Record<string, number>; byLineup: Record<string, number> }[];
  stackKeys?: { channels: string[]; products: string[]; lineups: string[] };
  gongguSales?: { seller: string; revenue: number; orders: number }[];
  gongguSalesTotal?: number;
  selfSalesTotal?: number;
  selfGongguTrend?: { date: string; self: number; gonggu: number }[];
}

// 누적 막대 계열 색 (범례 순서대로). 판매처·라인업·제품 공통 사용.
// Analytics Dashboard 팔레트와 같은 계열. 채도가 한 단계로 맞아야 누적 막대에서
// 특정 계열만 튀어 보이지 않는다.
const STACK_COLORS = ["#3b82f6", "#22c55e", "#f59e0b", "#8b5cf6", "#06b6d4", "#ec4899", "#94a3b8"];
type StackDim = "channel" | "lineup" | "product" | "gonggu";
const STACK_DIMS: { key: StackDim; label: string }[] = [
  { key: "channel", label: "판매처별" },
  { key: "lineup", label: "라인업별" },
  { key: "product", label: "제품별" },
];
// 밸런스랩은 매출의 대부분이 공구라 자체/공구 구성을 따로 볼 수 있어야 한다.
const GONGGU_DIM: { key: StackDim; label: string } = { key: "gonggu", label: "자체/공구" };

export default function BrandPage({ params }: { params: { brand: string } }) {
  return (
    <Suspense fallback={<div className="p-8 text-muted-foreground">로딩 중...</div>}>
      <BrandInner brand={params.brand} />
    </Suspense>
  );
}

function BarRow({ label, value, max, sub, color = "#2563eb" }: { label: string; value: number; max: number; sub?: string; color?: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="text-sm w-28 flex-shrink-0 truncate" title={label}>{label}</span>
      <div className="flex-1 h-4 bg-muted rounded-full overflow-hidden">
        <div className="h-full rounded-full" style={{ width: `${max > 0 ? (value / max) * 100 : 0}%`, backgroundColor: color }} />
      </div>
      <span className="text-sm font-medium w-28 text-right flex-shrink-0">{formatCurrency(value)}</span>
      {sub !== undefined && <span className="text-xs text-muted-foreground w-20 text-right flex-shrink-0">{sub}</span>}
    </div>
  );
}

/** 아직 못 받은 자료를 「없음」이나 0 으로 보이지 않게 한다 */
const emptyText = (error: string | null | undefined) => (error ? `불러오지 못했습니다 (${error}). 새로고침해 주세요` : "로딩 중...");

function BrandInner({ brand }: { brand: string }) {
  const { preset, from, to, isCustom, setPreset, setCustomRange } = useFilterParams();
  const margin = useMargin(brand, from, to);
  const label = BRAND_LABELS[brand] || brand;
  const [gran, setGran] = useState<Gran>("day");
  const [dim, setDim] = useState<StackDim>("channel");
  const { channelMap } = useConfig();
  const enterAnim = useEnterAnim();

  const { data: dash, error: dashError } = useFetch<DashboardResp>(`/api/dashboard?brand=${brand}&from=${from}&to=${to}`);
  const { data: cg } = useFetch<ChannelGroupsResp>(`/api/channel-groups?brand=${brand}&from=${from}&to=${to}`);
  // 판매처 표의 ROAS·광고비중이 어디까지의 광고비 기준인지(기간 끝까지 다 들어왔으면 표시 안 함)
  const storeCut = cg?.compareThrough ?? null;
  const storeCutLabel = storeCut && storeCut < to ? ` (${Number(storeCut.slice(5, 7))}/${Number(storeCut.slice(8, 10))}까지)` : "";
  const { data: detail, error: detailError } = useFetch<BrandDetailResp>(`/api/brand-detail?brand=${brand}&from=${from}&to=${to}`);

  const kpi = dash?.kpi;
  const pct = (cur?: number, prev?: number) => (prev && prev > 0 ? (((cur || 0) - prev) / prev) * 100 : undefined);
  const adChannels = (dash?.channels || []).filter(c => c.spend > 0).sort((a, b) => b.spend - a.spend);
  const maxAd = Math.max(0, ...adChannels.map(c => c.spend));
  const lineups = detail?.lineupBreakdown || [];
  const maxLineup = Math.max(0, ...lineups.map(l => l.revenue));

  // ── 누적 막대: 선택한 차원(판매처/라인업/제품) × 선택한 단위(일/주/월) ──
  const CH_KOR: Record<string, string> = { smartstore: "스마트스토어", cafe24: "자사몰(카페24)", coupang: "쿠팡", other: "기타", pp: "피피", ably: "에이블리", petfriends: "펫프렌즈" };
  // 밸런스랩만 자체/공구 차원 추가
  const hasGonggu = (detail?.gongguSalesTotal || 0) > 0;
  const dims = useMemo(() => (hasGonggu ? [...STACK_DIMS, GONGGU_DIM] : STACK_DIMS), [hasGonggu]);

  const stackKeys = useMemo(() => {
    if (dim === "gonggu") return ["자체", "공구"];
    const k = detail?.stackKeys;
    if (!k) return [] as string[];
    return dim === "channel" ? k.channels : dim === "lineup" ? k.lineups : k.products;
  }, [detail, dim]);

  // 매출 원본 행. 판매가 하나도 없으면 차트 대신 "기간 내 판매 없음"을 보인다.
  const stackRows = useMemo(
    () => (dim === "gonggu" ? detail?.selfGongguTrend || [] : detail?.stackSeries || []),
    [detail, dim]
  );

  // 매출 버킷. 축은 기간 전체(값 없는 날도 0)로 만든다. 키(YYYY-MM-DD)로 다룬다.
  // 라벨("10/2")로 묶으면 해가 바뀌는 기간에서 다른 해의 같은 날이 겹친다.
  const stackByKey = useMemo(() => {
    const m = new Map<string, Record<string, number>>();
    if (!stackRows.length) return m;
    const range = { from, to, fields: stackKeys };
    const buckets = dim === "gonggu"
      ? bucketize(detail?.selfGongguTrend || [], gran, (r) => ({ 자체: r.self || 0, 공구: r.gonggu || 0 }), range)
      : bucketize(detail?.stackSeries || [], gran, (r) => {
          const field = dim === "channel" ? "byChannel" : dim === "lineup" ? "byLineup" : "byProduct";
          return (r as unknown as Record<string, Record<string, number>>)[field] || {};
        }, range);
    for (const b of buckets) m.set(b.key, b.values);
    return m;
  }, [detail, dim, gran, from, to, stackKeys, stackRows]);

  // 매출 구성 차트에 겹쳐 그릴 광고비. 같은 버킷 단위로 접는다.
  // (별도 "일별 매출·광고비" 차트가 이 차트와 사실상 같은 그림이라 광고비 선만 여기로 합쳤다)
  const adByKey = useMemo(() => {
    const m = new Map<string, number>();
    for (const b of bucketize(dash?.trend || [], gran, (r) => ({ ad: r.adSpend || 0 }), { from, to, fields: ["ad"] })) {
      m.set(b.key, b.values.ad || 0);
    }
    return m;
  }, [dash, gran, from, to]);

  // 축 = 선택 기간 전체(오늘까지). 예전에는 매출이 있는 날만 축에 올라가서
  // 매출 0 인 날은 광고비 선까지 같이 사라졌다(2026-10-28 수정).
  // 마지막 판매 데이터 이후 버킷은 판매 0 이 아니라 동기화 지연이라 막대를 비운다(null).
  const chartData = useMemo(() => {
    if (!stackRows.length) return [];
    const lastSale = lastDataDate(stackRows);
    const keys = Array.from(new Set([...bucketAxis(from, to, gran), ...stackByKey.keys()])).sort();
    return keys.map((k) => {
      const pending = isAfterLastData(k, gran, lastSale);
      const vals = stackByKey.get(k) || {};
      const row: Record<string, string | number | null> = { label: bucketLabel(k, gran) };
      for (const sk of stackKeys) row[sk] = pending ? null : vals[sk] || 0;
      row.__ad = adByKey.get(k) || 0;
      return row;
    });
  }, [stackRows, stackByKey, adByKey, stackKeys, from, to, gran]);

  const dimLabel = [...STACK_DIMS, GONGGU_DIM].find(d => d.key === dim)?.label || "";
  const keyLabel = (k: string) => (dim === "channel" ? CH_KOR[k] || k : k);
  // 판매처 차원은 설정 「채널 관리」 정본 색(매출 구성 그래프와 같은 규칙, 2026-11-10). 라인업·제품·자체/공구는 설정 색이 없어 팔레트.
  const stackColor = (k: string, i: number) =>
    (dim === "channel" ? channelMap[k]?.color || CHANNEL_COLORS[k] : undefined) || STACK_COLORS[i % STACK_COLORS.length];
  // 범례로 골라 보기: 매출 칸들 + 광고비 선. 「기타」는 라인업·제품 양쪽에 있어 차원을 바꾸면 숨김을 비운다(scope = dim).
  // 툴팁 합계는 매출 칸만 더한다(광고비는 매출이 아니라 「매출 합계」에 넣지 않는다).
  const toggleKeys = useMemo(() => [...stackKeys, "__ad"], [stackKeys]);
  const stackToggle = useSeriesToggle(toggleKeys, dim);
  const stackTop = topVisibleKey(stackKeys, stackToggle.hidden);

  if (!VALID_BRANDS.includes(brand)) {
    return <PageShell title="브랜드 없음" description=""><p className="text-muted-foreground">알 수 없는 브랜드: {brand}</p></PageShell>;
  }

  return (
    <PageShell title={label} description={`${label} 종합 성과: 판매처·라인업·제품·광고비`} hideFilters>
      {/* 기간 선택만 — 브랜드는 경로 고정, 전역 필터(전체/펫/밸런스랩 탭) 숨김 (혼동 방지) */}
      <div data-tour="brand-period" className="flex items-center justify-between flex-wrap gap-2">
        <span className="text-sm text-muted-foreground">{from} ~ {to}</span>
        <DateRangeSelector preset={preset} onChange={setPreset} onCustomRange={setCustomRange} from={from} to={to} isCustom={isCustom} />
      </div>

      {/* KPI. 공구가 있는 브랜드(밸런스랩)는 매출의 대부분이 공구라 자체매출만 보면
          브랜드 규모가 크게 과소 표시된다 → '총매출(공구 포함)'을 맨 앞에 병기한다.
          단 ROAS·이익은 광고/원가와 대응하는 자체매출 기준을 유지한다(공구는 광고와 무관). */}
      <div data-tour="brand-kpi" className={cn("grid grid-cols-2 gap-4", hasGonggu ? "sm:grid-cols-4" : "sm:grid-cols-3")}>
        {hasGonggu && (
          <KpiCard
            size="hero"
            className="col-span-2 sm:col-span-1"
            title="총매출 (공구 포함)"
            value={formatCurrency((detail?.selfSalesTotal || 0) + (detail?.gongguSalesTotal || 0))}
          />
        )}
        <KpiCard size="hero" className={hasGonggu ? "" : "col-span-2 sm:col-span-1"} title={hasGonggu ? "자체매출" : "매출"} value={kpi ? formatCurrency(kpi.revenue || 0) : "-"} change={pct(kpi?.revenue, kpi?.revenuePrev)} />
        <KpiCard size="hero" title="광고비" value={kpi ? formatCurrency(kpi.adSpend || 0) : "-"} change={pct(kpi?.adSpend, kpi?.adSpendPrev)} />
        {/* ROAS 는 판매 원장 마지막 날까지의 매출 ÷ 그날까지의 광고비(서버 /api/dashboard, QA 3회차). 광고비 카드 금액은 기간 전체 */}
        <KpiCard size="hero" title="ROAS" subtitle={salesThroughLabel(kpi?.roasThrough, to) ?? undefined}
          value={kpi && (kpi.adSpendToSales ?? kpi.adSpend) > 0 && kpi.roasThrough !== null ? `${(kpi.roas || 0).toFixed(2)}x` : "-"}
          change={kpi && kpi.roasThrough !== null ? pct(kpi.roas, kpi.roasPrev) : undefined} />
      </div>
      {/* 보조 지표는 폭을 묶는다. 전폭으로 늘리면 hero 와 무게가 같아져 계층이 무너진다. */}
      <div data-tour="brand-kpi-sub" className="grid grid-cols-2 gap-2.5 sm:max-w-lg">
        <KpiCard size="compact" title="주문 수" value={kpi ? formatNumber(kpi.orders || 0) : "-"} change={pct(kpi?.orders, kpi?.ordersPrev)} />
        <ProfitKpi margin={margin} legacyProfit={kpi?.profit ?? 0} />
      </div>
      {hasGonggu && (
        <p data-tour="brand-gonggu-note" className="text-xs text-muted-foreground -mt-2">
          총매출 = 자체 {formatCurrency(detail?.selfSalesTotal || 0)} + 공구 {formatCurrency(detail?.gongguSalesTotal || 0)}
          {" · "}ROAS는 광고와 대응하는 <b>자체매출</b> 기준입니다 (공구는 광고와 무관).
        </p>
      )}

      {/* 매출 구성 누적 막대 — 판매처/라인업/제품 × 일/주/월 */}
      <Card data-tour="brand-mix">
        <CardContent className="p-4">
          <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
            <h3 className="font-semibold text-sm">
              매출 구성 · {dimLabel}
              <span className="text-xs text-muted-foreground font-normal ml-2">
                {dim === "gonggu" ? "자체매출 + 공구 (전체)" : "자체매출 기준 (공구 제외)"}
              </span>
            </h3>
            <div className="flex items-center gap-2">
              <ToggleButtons options={dims} value={dim} onChange={setDim} />
              <ToggleButtons options={GRAN_LABELS} value={gran} onChange={setGran} />
            </div>
          </div>
          {chartData.length > 0 && stackKeys.length > 0 ? (
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData}>
                  <CartesianGrid {...gridProps} />
                  <XAxis {...xAxisProps} dataKey="label" />
                  <YAxis {...yAxisProps} tickFormatter={(v) => `${Math.round(v / 10000)}만`} />
                  <Tooltip
                    {...tooltipProps({ kind: "bar" })}
                    formatter={(v, name) => [v == null ? "-" : formatCurrency(Number(v)), name === "__ad" ? "광고비" : keyLabel(String(name))]}
                    labelFormatter={(l) => `${l}`}
                    itemSorter={(i) => -(Number(i.value) || 0)}
                    {...totalTooltipProps({ sumKeys: stackKeys, hiddenKeys: stackToggle.hidden, formatTotal: formatCurrency, totalLabel: "매출 합계" })} />
                  <Legend {...legendProps} {...legendToggleProps(stackToggle)} formatter={(v) => (v === "__ad" ? "광고비" : keyLabel(String(v)))} />
                  {stackKeys.map((k, i) => (
                    <Bar {...barProps} {...enterAnim} key={k} dataKey={k} stackId="rev" fill={stackColor(k, i)} hide={stackToggle.isHidden(k)}
                      radius={k === stackTop ? BAR_RADIUS : undefined} />
                  ))}
                  {/* 광고비는 누적 막대 위에 선으로. 매출 구성과 투입을 한 그림에서 본다. */}
                  <Line {...enterAnim} {...activeDotProps} dataKey="__ad" stroke="#ef4444" strokeWidth={2} dot={false} name="__ad" hide={stackToggle.isHidden("__ad")} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          ) : <p className="text-sm text-muted-foreground py-10 text-center">{detail ? "기간 내 판매 없음" : emptyText(detailError)}</p>}
        </CardContent>
      </Card>

      {/* 판매처 개별 추이 — 개요와 같은 컴포넌트를 쓴다 */}
      {/* 판매처 상세는 위에서 받은 channel-groups 를 그대로 쓴다(같은 API 두 번 호출 제거, 2026-11-09) */}
      {/* 가이드 투어 표식. 데이터가 없어 차트가 안 그려지면 빈 div 는 숨긴다(간격 유지) */}
      <div data-tour="brand-store-detail" className="empty:hidden">
        <StoreDetailChartView data={cg} from={from} to={to} />
      </div>

      {/* 판매처(채널)별 성과 */}
      <Card data-tour="brand-store-table">
        <CardContent className="p-4">
          <h3 className="font-semibold text-sm mb-3">판매처별 성과 <span className="text-xs text-muted-foreground font-normal">매출 vs 그 판매처를 끌어온 광고비</span></h3>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs text-muted-foreground border-b">
                  <th className="text-left py-2 font-medium">판매처</th>
                  <th className="text-right py-2 font-medium">매출</th>
                  <th className="text-right py-2 font-medium">광고비</th>
                  <th className="text-right py-2 font-medium" title="판매가 들어온 날까지의 매출 ÷ 같은 날까지의 광고비">ROAS{storeCutLabel}</th>
                  <th className="text-right py-2 font-medium">광고비중{storeCutLabel}</th>
                </tr>
              </thead>
              <tbody>
                {(cg?.groups || []).filter(g => g.revenue > 0 || g.adSpend > 0).map(g => (
                  <tr key={g.key} className="border-b last:border-0">
                    <td className="py-2">{g.label}</td>
                    <td className="py-2 text-right font-medium">{formatCurrency(g.revenue)}</td>
                    <td className="py-2 text-right">{formatCurrency(g.adSpend)}</td>
                    <td className="py-2 text-right">{(g.adSpendToSales ?? g.adSpend) > 0 ? `${(g.roasToSales ?? g.roas).toFixed(2)}x` : "-"}</td>
                    <td className="py-2 text-right">{g.revenue > 0 ? formatPercent(g.adRatio) : "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <SectionHeading eyebrow="Attribution" title="광고 신고 vs 실제" note="채널 ROAS 를 더하면 실매출을 넘습니다" />
      <div data-tour="brand-attribution" className="empty:hidden">
        <AttributionGap data={dash?.attribution} />
      </div>

      <SectionHeading eyebrow="Channels" title="매체와 라인업" />
      <div data-tour="brand-media-lineup" className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* 매체별 광고비 */}
        <Card>
          <CardContent className="p-4">
            <h3 className="font-semibold text-sm mb-3">매체별 광고비 <span className="text-xs text-muted-foreground font-normal">ROAS는 플랫폼 신고 기준</span></h3>
            {adChannels.length > 0 ? (
              <div className="space-y-2">
                {adChannels.map(c => (
                  <BarRow key={c.channel} label={AD_CH_KOR[c.channel] || c.channel} value={c.spend} max={maxAd}
                    sub={c.roas === null ? ROAS_UNJUDGEABLE_LABEL : c.roas > 0 ? `${c.roas.toFixed(1)}x` : "-"} color={AD_CHANNEL_COLORS[c.channel] || FALLBACK_COLOR} />
                ))}
                {Array.from(new Set(adChannels.flatMap((c) => c.reasons || []))).map((why) => (
                  <p key={why} className="stamp text-muted-foreground">판단 불가: {why}</p>
                ))}
              </div>
            ) : <p className="text-sm text-muted-foreground py-6 text-center">{dash ? "광고 집행 없음" : emptyText(dashError)}</p>}
          </CardContent>
        </Card>

        {/* 라인업별 성과 */}
        <Card>
          <CardContent className="p-4">
            <h3 className="font-semibold text-sm mb-3">라인업별 매출</h3>
            {lineups.length > 0 ? (
              <div className="space-y-2">
                {lineups.slice(0, 10).map(l => (
                  <BarRow key={l.lineup} label={l.lineup} value={l.revenue} max={maxLineup} sub={`${formatNumber(l.quantity)}개`} />
                ))}
              </div>
            ) : <p className="text-sm text-muted-foreground py-6 text-center">{detail ? "데이터 없음" : emptyText(detailError)}</p>}
          </CardContent>
        </Card>
      </div>

      {brand === "balancelab" && <BlRetestSection />}
      {(brand === "saip" || brand === "ironpet") && <BrandRepurchaseSection key={brand} brand={brand} />}

      <SectionHeading eyebrow="Products" title="제품" note="왼쪽은 판매 원장(매출), 아래는 광고 원장(광고비·ROAS)" />
      {/* 제품별 광고 성과 — 광고 원장(ad_product_performance) 기준 */}
      <div data-tour="brand-product-trend">
        <ProductTrendChart brand={brand} from={from} to={to} />
      </div>
      <div data-tour="brand-product-ads">
        <ProductAdTable from={from} to={to} brand={brand} />
      </div>

      {/* 제품별 성과 — 판매 원장(product_sales) 기준 */}
      <Card data-tour="brand-top-products">
        <CardContent className="p-4">
          <h3 className="font-semibold text-sm mb-3">제품별 성과 (TOP 15)</h3>
          {(detail?.topProducts || []).length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs text-muted-foreground border-b">
                    <th className="text-left py-2 font-medium">제품</th>
                    <th className="text-right py-2 font-medium">매출</th>
                    <th className="text-right py-2 font-medium">판매량</th>
                  </tr>
                </thead>
                <tbody>
                  {(detail?.topProducts || []).slice(0, 15).map(p => (
                    <tr key={p.product} className="border-b last:border-0">
                      <td className="py-2 truncate max-w-[300px]" title={p.product}>{p.product}</td>
                      <td className="py-2 text-right font-medium">{formatCurrency(p.revenue)}</td>
                      <td className="py-2 text-right">{formatNumber(p.quantity)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm text-muted-foreground py-6 text-center">{detail ? "데이터 없음" : emptyText(detailError)}</p>}
        </CardContent>
      </Card>

      {/* 밸런스랩: 공구 셀러별 (자체매출과 분리) */}
      {brand === "balancelab" && (detail?.gongguSales || []).length > 0 && (
        <Card data-tour="brand-gonggu-sellers">
          <CardContent className="p-4">
            <h3 className="font-semibold text-sm mb-3">
              공구 셀러별 매출 <span className="text-xs text-muted-foreground font-normal">
                자체 {formatCurrency(detail?.selfSalesTotal || 0)} · 공구 {formatCurrency(detail?.gongguSalesTotal || 0)} (헤드라인 매출은 자체 기준)
              </span>
            </h3>
            <div className="space-y-2">
              {(detail?.gongguSales || []).slice(0, 10).map(s => (
                <BarRow key={s.seller} label={s.seller} value={s.revenue}
                  max={Math.max(0, ...(detail?.gongguSales || []).map(x => x.revenue))} sub={`${formatNumber(s.orders)}건`} color="#7c3aed" />
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </PageShell>
  );
}

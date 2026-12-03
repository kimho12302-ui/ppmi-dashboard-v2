"use client";

// 「제품별」 행 상세의 그래프 하나 (2026-12-02 김호 「쿠팡 옵션별에 넣은 재고 그래프처럼 제품별 그래프 해줘」).
//   본보기 = 쿠팡 옵션별 「하루 판매와 아침 재고」(coupang-option-chart.tsx). 같은 문법으로 위킵 SKU 를 그린다.
//   막대 = 그날 시작(아침) 재고. 위킵 행이 없는 날은 전날 마감을 이어 그린 값이라 옅게(이어 그린 0 은 바닥 회색 줄).
//   바닥 빨간 줄 = 위킵 기록 시작 재고 0 인 날만. 검은 선 = 그날 위킵 출고. ▲ + 파란 띠 = 그날 위킵 입고.
//   주황 점선 = 오늘부터 위킵 쪽 재고에서 하루 출고만큼 줄어드는 예상. 제목 아래 글자 = 표 「소진」 칸과 같은 예상 소진일.
//   하루 출고는 표·카드와 같은 발주서 기준(saip_order.py daily_rate, 서버 computeInventory 의 row.speed, 2026-12-02 김호).
//   보라 ◆ + 점선 = 발주(기록 없는 상품은 입고) 때 예상: 그날 아침 재고에서 그날 기준 하루 출고로 줄어드는 선, 아래 작은 표에 예상 vs 실제
//   (2026-12-03 김호 「재고 발주 시에 예상 소진량과 실 소진량을 비교해서 볼 수 있으면 좋겠음. 그래프에서」, src/lib/inventory-order-compare.ts).
// 계산은 src/lib/inventory-product-chart.ts, 원천은 GET /api/inventory?sku=…&days=….
import { useMemo } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceArea, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { addDays, COUPANG_WINDOW_DAYS, MIN_STOCK_DAYS, RATE_DAYS, RATE_DAYS_WIDE, RATE_SERIES_DAYS, RUNWAY_AXIS_DAYS, type DayPoint } from "@/lib/inventory";
import { buildProductChart, forecastSpan, runsOf, stockoutInfo, wekeepSideStock, type ProductChartPoint } from "@/lib/inventory-product-chart";
import { compareView, planLines, type OrderCompare } from "@/lib/inventory-order-compare";
import { activeDotProps, barProps, BAR_RADIUS, gridProps, lineDot, TIP_CARD, tooltipProps, xAxisProps, yAxisProps } from "@/components/charts/chart-style";
import { fmt1, fmtInt, md, type InventoryRowX } from "./inventory-ui";
import { ARRIVAL_COLOR, ArrivalMark, EST_OPACITY, FLAG_COLOR, LineSwatch, niceTicks, PLAN_COLOR, PlanMark, SOLD_COLOR, STOCK_COLOR, Swatch } from "./stock-chart-parts";
import { OrderCompareTable } from "./order-compare-table";
import { FinePrint } from "@/components/ui/fine-print";

export const DETAIL_DAYS = [
  { key: "30", label: "30일" }, { key: "90", label: "90일" }, { key: "180", label: "180일" }, { key: "all", label: "1월부터" },
] as const;
export type DetailDaysKey = (typeof DETAIL_DAYS)[number]["key"];

export interface DetailResponse { series?: DayPoint[]; from?: string; to?: string; setupNeeded?: boolean; error?: string; compare?: OrderCompare }

/** 그래프 한 점 + 발주(입고) 때 예상 점선 두 줄(이어지는 구간이 한 선으로 붙지 않게 번갈아 씀) */
type ChartPoint = ProductChartPoint & { plan0: number | null; plan1: number | null };

const FORECAST_COLOR = "#ea580c";
/** 이어 그린 날의 재고 0 바닥 줄(품절 기록이 아니라 회색) */
const CARRIED_ZERO_COLOR = "var(--muted-foreground)";

interface Props {
  row: InventoryRowX;
  asOf: string | null;
  data: DetailResponse | null;
  failed: boolean;
  days: DetailDaysKey;
  onDays: (d: DetailDaysKey) => void;
}

export function ProductStockChart({ row, asOf, data, failed, days, onDays }: Props) {
  const series = data?.series;
  // 오늘 = 위킵 재고 날짜(스냅샷)
  const today = asOf ?? (data?.to ? addDays(data.to, 1) : null);
  const info = stockoutInfo(row, COUPANG_WINDOW_DAYS);
  const wStock = wekeepSideStock(row);
  // 점선 = 위킵 쪽 재고 ÷ 표와 같은 하루 출고(판단 불가면 0 이라 점선 없음)
  const perDay = row.speed.unknown ? 0 : row.speed.perDay;
  const view = useMemo(() => compareView(row, data?.compare), [row, data?.compare]);
  const planRows = useMemo(() => (view.kind === "show" ? view.rows : []), [view]);
  const points = useMemo<ChartPoint[]>(() => {
    const base = buildProductChart(series ?? [], { asOf: today, stock: wStock, perDay, maxDays: forecastSpan(series?.length ?? 0, RUNWAY_AXIS_DAYS) });
    const plan = planLines(planRows);
    return base.map((p) => ({ ...p, plan0: plan.get(p.date)?.plan0 ?? null, plan1: plan.get(p.date)?.plan1 ?? null }));
  }, [series, today, wStock, perDay, planRows]);
  const ticks = useMemo(() => niceTicks(Math.max(0, ...points.map((p) => Math.max(p.stock ?? 0, p.shipout ?? 0, p.forecast ?? 0, p.arrivalY ?? 0, p.plan0 ?? 0, p.plan1 ?? 0)))), [points]);
  const top = ticks[ticks.length - 1];
  const flagH = top * 0.025;
  const dates = useMemo(() => new Set(points.map((p) => p.date)), [points]);
  const past = points.filter((p) => p.stock !== null).length;
  const hasForecast = points.some((p) => p.forecast !== null);

  return (
    <div className="rounded-lg border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-2 px-3 pt-3">
        <div className="min-w-0">
          <p className="text-sm font-semibold">
            하루 출고와 아침 재고 <span className="font-normal text-muted-foreground">({md(data?.from)} ~ {md(data?.to)}, 개 단위)</span>
          </p>
          <StockoutLine info={info} today={today} />
          <Legend forecast={hasForecast} plan={view.kind === "show" && planRows.length > 0 ? (view.basis === "order" ? "발주" : "입고") : null} />
        </div>
        <div className="flex gap-1 rounded-md bg-muted p-0.5" role="group" aria-label="그래프 기간">
          {DETAIL_DAYS.map((d) => (
            <button key={d.key} type="button" onClick={() => onDays(d.key)} aria-pressed={days === d.key}
              className={`px-2 py-0.5 rounded text-xs ${days === d.key ? "bg-card shadow-sm text-foreground" : "text-muted-foreground"}`}>{d.label}</button>
          ))}
        </div>
      </div>
      {failed && <p className="p-4 text-sm" style={{ color: "var(--sig-danger)" }}>날짜별 재고를 읽지 못했습니다. 못 읽은 것은 0 이 아닙니다.</p>}
      {data?.setupNeeded && <p className="p-4 text-sm text-muted-foreground">위킵 날짜별 표가 아직 없습니다(SQL 실행 전).</p>}
      {!data && !failed && <div className="m-3 h-56 rounded bg-muted/40 animate-pulse" />}
      {series && (
        <div className="px-1 pb-2">
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={points} margin={{ top: 18, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid {...gridProps} />
                <XAxis dataKey="date" {...xAxisProps} tickFormatter={md} minTickGap={20} />
                <YAxis {...yAxisProps} width={44} allowDecimals={false} domain={[0, top]} ticks={ticks} tickFormatter={(v: number) => fmtInt(v)} />
                <Tooltip {...tooltipProps({ kind: "bar", tickFormatter: md })} content={<Tip />} />
                {points.filter((p) => p.shipin > 0).map((p) => (
                  <ReferenceArea key={`a-${p.date}`} x1={p.date} x2={p.date} fill={ARRIVAL_COLOR} fillOpacity={0.1} stroke="none" ifOverflow="visible" />
                ))}
                <Bar dataKey="stock" fill={STOCK_COLOR} radius={BAR_RADIUS} isAnimationActive={false} {...barProps}>
                  {points.map((p) => <Cell key={p.date} fillOpacity={p.kind === "carried" ? EST_OPACITY : 1} />)}
                </Bar>
                {runsOf(points, (p) => p.kind === "carried" && p.stock === 0).map((r) => (
                  <ReferenceArea key={`c-${r.x1}`} x1={r.x1} x2={r.x2} y1={0} y2={flagH} fill={CARRIED_ZERO_COLOR} fillOpacity={0.35} stroke="none" />
                ))}
                {runsOf(points, (p) => p.kind === "zero").map((r) => (
                  <ReferenceArea key={`z-${r.x1}`} x1={r.x1} x2={r.x2} y1={0} y2={flagH} fill={FLAG_COLOR} fillOpacity={1} stroke="none" />
                ))}
                {points.filter((p) => p.arrivalY !== null).map((p) => (
                  <ReferenceDot key={`d-${p.date}`} x={p.date} y={p.arrivalY ?? 0} r={0} ifOverflow="visible"
                    shape={(s: { cx?: number; cy?: number }) => <ArrivalMark cx={s.cx} cy={s.cy} text={`+${fmtInt(p.shipin)}`} />} />
                ))}
                {today && dates.has(today) && (
                  <ReferenceLine x={today} stroke="var(--muted-foreground)" strokeDasharray="3 3"
                    label={{ value: "오늘", fontSize: 10, fill: "var(--muted-foreground)", position: "top" }} />
                )}
                {info.kind === "date" && info.date && info.date !== today && dates.has(info.date) && (
                  <ReferenceLine x={info.date} stroke={FORECAST_COLOR} strokeOpacity={0.7}
                    label={<ForecastLabel />} />
                )}
                <Line type="linear" dataKey="shipout" stroke={SOLD_COLOR} strokeWidth={1.8} dot={lineDot(past)} connectNulls={false}
                  isAnimationActive={false} {...activeDotProps} />
                <Line type="linear" dataKey="forecast" stroke={FORECAST_COLOR} strokeWidth={1.8} strokeDasharray="5 4" dot={false}
                  connectNulls={false} isAnimationActive={false} {...activeDotProps} />
                {(["plan0", "plan1"] as const).map((k) => (
                  <Line key={k} type="linear" dataKey={k} stroke={PLAN_COLOR} strokeWidth={2} strokeDasharray="4 3" dot={false}
                    connectNulls={false} isAnimationActive={false} activeDot={false} />
                ))}
                {planRows.filter((r) => dates.has(r.date)).map((r) => (
                  <ReferenceDot key={`p-${r.date}`} x={r.date} y={r.startStock} r={0} ifOverflow="visible" shape={(s: { cx?: number; cy?: number }) => <PlanMark cx={s.cx} cy={s.cy} />} />
                ))}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
          <OrderCompareTable view={view} />
          <Notes row={row} />
        </div>
      )}
    </div>
  );
}

/** 「예상 소진」 세로선 글자. 「오늘」(그림 위쪽 바깥)과 겹치지 않게 그림 안쪽으로 한 줄 내려 선 왼쪽에 둔다(375 폭) */
function ForecastLabel({ viewBox }: { viewBox?: { x?: number; y?: number } }) {
  if (viewBox?.x == null || viewBox?.y == null) return null;
  return (
    <text x={viewBox.x - 3} y={viewBox.y + 22} textAnchor="end" fontSize={10} fill={FORECAST_COLOR} pointerEvents="none">예상 소진</text>
  );
}

const PENDING_NOTE = "오는 중인 발주분은 반영 안 됨(발주서는 더하지만 그 정보가 DB 에 없음)";

/** 「예상 소진 12-10 · 위킵 재고 53개 ÷ 하루 6.3개(재고 있던 날 21일 평균, 발주서와 같은 기준) = 남은 8.4일」. 날짜는 표 「소진」 칸 */
function StockoutLine({ info, today }: { info: ReturnType<typeof stockoutInfo>; today: string | null }) {
  const tail = <span className="block text-[11px] text-muted-foreground">{PENDING_NOTE}</span>;
  if (info.kind === "empty") return <p className="text-xs font-semibold" style={{ color: FLAG_COLOR }}>지금 재고 0</p>;
  if (info.kind === "unknown") {
    return <p className="text-xs text-muted-foreground">예상 소진: 판단 불가 · 최근 {RATE_DAYS_WIDE}일 중 재고 있던 날이 {MIN_STOCK_DAYS}일 미만(발주서와 같은 기준){tail}</p>;
  }
  if (info.kind === "nosale") {
    return <p className="text-xs text-muted-foreground">예상 소진: 없음 · {info.wide ? `최근 ${RATE_SERIES_DAYS}일` : `재고 있던 ${info.days}일 동안`} 위킵 출고 0{tail}</p>;
  }
  const when = info.date === null ? "-" : info.date === today ? `오늘(${md(info.date)})` : md(info.date);
  const wk = info.side === "wekeep";
  const widened = info.window !== null && info.window !== RATE_DAYS ? `, ${RATE_DAYS}일로 모자라 ${info.window}일에서` : "";
  const other = info.other
    ? info.other.side === "wekeep"
      ? info.other.runway !== null ? ` · 위킵 쪽은 남은 ${fmt1(info.other.runway)}일` : info.other.unknown ? " · 위킵 쪽은 판단 불가" : " · 위킵 쪽은 출고 0"
      : info.other.runway !== null ? ` · 쿠팡 쪽은 남은 ${fmt1(info.other.runway)}일` : ""
    : "";
  return (
    <p className="text-xs num">
      <b style={{ color: FORECAST_COLOR }}>예상 소진 {when}</b>
      <span className="text-muted-foreground">
        {wk
          ? <> · 위킵 재고 {fmtInt(info.stock)}개 ÷ 하루 {fmt1(info.perDay)}개(재고 있던 날 {info.days}일 평균{widened}, 발주서와 같은 기준) = 남은 {fmt1(info.runway)}일</>
          : <> · 쿠팡 쪽 판매 가능 {fmtInt(info.stock)}개 ÷ 쿠팡 하루 판매 {fmt1(info.perDay)}개({info.basis}) = 남은 {fmt1(info.runway)}일</>}
        {other}
      </span>
      {tail}
    </p>
  );
}

function Legend({ forecast, plan }: { forecast: boolean; plan: string | null }) {
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
      <span><LineSwatch color={SOLD_COLOR} />하루 출고</span>
      <span><Swatch style={{ background: STOCK_COLOR }} />아침 재고(기록)</span>
      <span><Swatch style={{ background: STOCK_COLOR, opacity: EST_OPACITY }} />기록 없음(전날 마감 이어 그림, 0 이면 회색 줄)</span>
      <span><Swatch style={{ background: FLAG_COLOR, height: 3 }} />재고 0(기록)</span>
      <span style={{ color: ARRIVAL_COLOR }}>▲ 입고 +수량</span>
      {forecast && <span><LineSwatch color={FORECAST_COLOR} dashed />예상(위킵 쪽, 오늘부터)</span>}
      {plan && <span style={{ color: PLAN_COLOR }}>◆ {plan}일 · <LineSwatch color={PLAN_COLOR} dashed />{plan} 때 예상(그날 기준 하루 출고)</span>}
    </p>
  );
}

interface TipProps { active?: boolean; payload?: { payload: ChartPoint }[] }
function Tip({ active, payload }: TipProps) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  if (p.stock === null) {
    return (
      <div className={`${TIP_CARD} num`}>
        <p className="font-semibold text-muted-foreground">{p.date}</p>
        {p.forecast !== null
          ? <p style={{ color: FORECAST_COLOR }}>예상 재고 {fmtInt(p.forecast)}개 (위킵 쪽, 지금 하루 출고 그대로면)</p>
          : <p>위킵 날짜별 아직 없음</p>}
      </div>
    );
  }
  const stock = p.kind === "carried"
    ? `기록 없음: 전날 마감 ${fmtInt(p.stock)}개를 이어 그림 (위킵은 재고도 움직임도 없는 날 행을 안 줌)`
    : p.kind === "zero" ? ((p.shipout ?? 0) > 0 ? "아침 재고 0개(위킵 기록) · 그날 들어온 것에서 출고" : "아침 재고 0개 · 품절(위킵 기록)") : `아침 재고 ${fmtInt(p.stock)}개`;
  const other = [p.returned ? `반품 +${p.returned}` : "", p.faulty ? `하자 입고 +${p.faulty}` : "", p.damage ? `파손 입고 +${p.damage}` : ""].filter(Boolean).join(" · ");
  return (
    <div className={`${TIP_CARD} num`}>
      <p className="font-semibold text-muted-foreground">{p.date}</p>
      <p>출고 {fmtInt(p.shipout ?? 0)}개</p>
      <p>{stock}</p>
      {p.shipin > 0 && <p style={{ color: ARRIVAL_COLOR }}>입고 +{fmtInt(p.shipin)}개 (보통 다음 날 아침 재고부터 반영)</p>}
      {other && <p className="text-muted-foreground">{other}</p>}
      {p.forecast !== null && <p style={{ color: FORECAST_COLOR }}>예상 재고 {fmtInt(p.forecast)}개</p>}
      <PlanTip p={p} />
    </div>
  );
}

function Notes({ row }: { row: InventoryRowX }) {
  const extra = [row.transit ? `이동 ${fmtInt(row.transit)}` : "", row.internal ? `내부 ${fmtInt(row.internal)}` : ""].filter(Boolean);
  return (
    <FinePrint id="inventory-stock-chart" className="px-3 pt-1" summary="막대 = 아침 재고, 검은 선 = 하루 출고, ▲ = 입고">
    <p>
      막대는 위킵이 날마다 주는 「그날 시작 재고」(아침 재고)입니다. 위킵은 재고도 움직임도 없는 날 행을 안 줘서, 그런 날은 전날 마감 재고를 이어 옅게 그리고
      그 값이 0 이면 바닥에 회색 줄을 둡니다. 빨간 줄은 위킵 기록의 시작 재고가 0 인 날뿐입니다(이어 그린 0 은 품절로 세지 않음).
      검은 선은 그날 위킵 출고, ▲ 는 그날 위킵 입고(보통 다음 날 아침 재고부터 반영)이고, 반품·하자·파손 입고는 툴팁과 아래 표에 있습니다.
      {" "}하루 출고·예상 소진·주황 점선은 표·카드와 같은 발주서 기준입니다. 하루 = 최근 {RATE_DAYS}일 중 팔 수 있는 재고가 있던 날(시작 재고에서 「못 파는 양」 {fmtInt(row.speed.unsellable ?? 0)}개를 뺀 값이 0 보다 크거나 그날 출고가 있음)의 출고 평균이고,
      그런 날이 {MIN_STOCK_DAYS}일 미만이면 {RATE_DAYS_WIDE}일로 넓힙니다.
      「못 파는 양」은 {row.brand === "nutty" ? "하자 + 유보입니다(너티는 총재고에 쿠팡 재고가 들어 있어서)" : "발주서 식 그대로 (총재고 − 위킵 가용)과 (하자 + 유보) 중 큰 쪽입니다"}.
      점선은 위킵 쪽 재고({extra.length ? `가용 ${fmtInt(row.available)} + ${extra.join(" + ")}` : "위킵 가용"})에서 줄이며, 고른 기간 길이(최소 30일, 최대 {RUNWAY_AXIS_DAYS}일)까지만 그립니다.
      {extra.length ? " 발주서는 위킵 가용만 씁니다." : ""}
      {row.coupang !== null ? " 쿠팡 재고는 이 그래프에 없습니다(위 「쿠팡 로켓그로스 옵션별」 표와 「쿠팡 옵션별」 보기)." : ""}
    </p>
    </FinePrint>
  );
}

/** 툴팁의 「발주 때 예상 재고」(두 구간이 만나는 날은 둘 다) */
function PlanTip({ p }: { p: ChartPoint }) {
  const vals = [p.plan0, p.plan1].filter((v): v is number => v !== null);
  if (!vals.length) return null;
  return <p style={{ color: PLAN_COLOR }}>◆ 때 예상 재고 {vals.map((v) => `${fmtInt(v)}개`).join(" / ")} (입고는 안 더함)</p>;
}

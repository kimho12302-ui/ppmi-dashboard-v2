"use client";

// 「쿠팡 옵션별」 표에서 행을 누르면 열리는 그래프 하나 (2026-11-30 김호 「쿠팡 SKU 판매·재고 그래프를 재고 화면에」).
//   재고 = 막대(아침 기록, 옅은 막대 = 계산한 추정), 하루 판매 = 선. 한 눈금·같은 단위(옵션 = 개, 제품 전체 = 봉).
//   바닥 빨간 줄 = 진짜 재고 0 또는 판매중지, 파란 띠·▲+수량 = 직전 기록 이후 도착한 입고.
// 계산은 src/lib/coupang-rg-history.ts, 원천은 GET /api/inventory?rg_option=….
import { useEffect, useMemo, useState } from "react";
import { Bar, Cell, ComposedChart, Line, ReferenceArea, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis, CartesianGrid } from "recharts";
import type { RgOptionChart, RgSeriesPoint } from "@/lib/coupang-rg-history";
import { gridProps, lineDot, tooltipProps, xAxisProps, yAxisProps, activeDotProps, barProps, TIP_CARD, BAR_RADIUS } from "@/components/charts/chart-style";
import { fmtInt, md } from "./inventory-ui";

const STOCK_COLOR = "rgb(100 116 139 / 0.8)";
const SOLD_COLOR = "var(--foreground)";
const ARRIVAL_COLOR = "#2563eb";
const FLAG_COLOR = "var(--sig-danger)";
/** 추정 막대 투명도(기록 막대보다 옅게) */
const EST_OPACITY = 0.35;

type Unit = "option" | "product";
interface ChartResponse extends Partial<RgOptionChart> { error?: string; setupNeeded?: boolean }
interface Point extends RgSeriesPoint { shown: number | null }

/** y축 눈금: 막대·선 중 큰 값 × 1.18(입고 ▲ 글자 자리)까지 1·2·2.5·5 × 10ⁿ 간격 4칸 안팎 */
function niceTicks(max: number): number[] {
  const raw = Math.max(10, max * 1.18);
  const mag = 10 ** Math.floor(Math.log10(raw / 4));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => raw / x <= 5) ?? 10 * mag;
  const top = Math.ceil(raw / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}

export function CoupangOptionChart({ vendorItemId, packQty }: { vendorItemId: string; packQty: number | null }) {
  const [data, setData] = useState<ChartResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [unit, setUnit] = useState<Unit>("option");

  useEffect(() => {
    let alive = true;
    setData(null);
    setFailed(false);
    fetch(`/api/inventory?rg_option=${encodeURIComponent(vendorItemId)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: ChartResponse) => { if (alive) setData(j); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [vendorItemId]);

  const series = unit === "product" ? data?.product?.series : data?.option;
  const u = unit === "product" ? "봉" : "개";
  const points = useMemo<Point[]>(() => (series ?? []).map((p) => ({ ...p, shown: p.sold === null ? null : Math.max(0, p.sold) })), [series]);
  const ticks = useMemo(() => niceTicks(Math.max(0, ...points.map((p) => Math.max(p.stock ?? 0, p.shown ?? 0)))), [points]);
  const top = ticks[ticks.length - 1];
  const flagH = top * 0.025;

  if (failed) return <p className="p-3 text-sm" style={{ color: "var(--sig-danger)" }}>쿠팡 옵션 그래프를 읽지 못했습니다. 못 읽은 것은 0 이 아닙니다.</p>;
  if (!data) return <div className="m-3 h-56 rounded bg-muted/40 animate-pulse" />;
  if (data.setupNeeded) return <p className="p-3 text-sm text-muted-foreground">쿠팡 로켓그로스 표가 아직 없습니다(SQL 실행 전).</p>;
  if (data.error || !data.option) return <p className="p-3 text-sm" style={{ color: "var(--sig-danger)" }}>{data.error ?? "그래프 원천이 비어 있습니다."}</p>;

  return (
    <div className="space-y-2 p-3 sm:p-4 bg-muted/20 border-t" data-tour="inventory-coupang-option-chart">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold">
            하루 판매와 아침 재고 <span className="font-normal text-muted-foreground">({md(data.from)} ~ {md(data.to)}, {u} 단위)</span>
          </p>
          <Legend />
        </div>
        {data.product && (
          <div className="flex gap-1 rounded-md bg-muted p-0.5" role="group" aria-label="그래프 단위">
            {([["option", "이 옵션 (개)"], ["product", `${data.product.component} 전체 (봉)`]] as const).map(([k, label]) => (
              <button key={k} type="button" onClick={() => setUnit(k)} aria-pressed={unit === k}
                className={`px-2 py-0.5 rounded text-xs ${unit === k ? "bg-card shadow-sm text-foreground" : "text-muted-foreground"}`}>{label}</button>
            ))}
          </div>
        )}
      </div>
      <div className="h-64">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid {...gridProps} />
            <XAxis dataKey="date" {...xAxisProps} tickFormatter={md} minTickGap={20} />
            <YAxis {...yAxisProps} width={40} allowDecimals={false} domain={[0, top]} ticks={ticks} tickFormatter={(v: number) => fmtInt(v)} />
            <Tooltip {...tooltipProps({ kind: "bar", tickFormatter: md })} content={<Tip unit={u} through={data.sales_through ?? null} />} />
            {points.filter((p) => p.arrived > 0).map((p) => (
              <ReferenceArea key={`a-${p.date}`} x1={p.date} x2={p.date} fill={ARRIVAL_COLOR} fillOpacity={0.1} stroke="none" ifOverflow="visible" />
            ))}
            <Bar dataKey="stock" fill={STOCK_COLOR} radius={BAR_RADIUS} isAnimationActive={false} {...barProps}>
              {points.map((p) => <Cell key={p.date} fillOpacity={p.est ? EST_OPACITY : 1} />)}
            </Bar>
            {points.filter((p) => p.zero || p.susp).map((p) => (
              <ReferenceArea key={`f-${p.date}`} x1={p.date} x2={p.date} y1={0} y2={flagH} fill={FLAG_COLOR} fillOpacity={1} stroke="none" />
            ))}
            {points.filter((p) => p.arrived > 0).map((p) => (
              <ReferenceDot key={`d-${p.date}`} x={p.date} y={p.stock ?? 0} r={0} ifOverflow="visible"
                shape={(s: { cx?: number; cy?: number }) => <ArrivalMark cx={s.cx} cy={s.cy} text={`+${fmtInt(p.arrived)}`} />} />
            ))}
            <Line type="linear" dataKey="shown" stroke={SOLD_COLOR} strokeWidth={1.8} dot={lineDot(points.length)} connectNulls={false}
              isAnimationActive={false} {...activeDotProps} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <Notes data={data} unit={unit} packQty={packQty} />
    </div>
  );
}

function ArrivalMark({ cx, cy, text }: { cx?: number; cy?: number; text: string }) {
  if (cx == null || cy == null) return <g />;
  const y = cy - 5;
  return (
    <g pointerEvents="none">
      <path d={`M${cx - 5},${y} L${cx + 5},${y} L${cx},${y - 7} Z`} fill={ARRIVAL_COLOR} />
      <text x={cx} y={y - 10} textAnchor="middle" fontSize={11} fontWeight={600} fill={ARRIVAL_COLOR}>{text}</text>
    </g>
  );
}

function Legend() {
  const sw = (style: React.CSSProperties) => <span className="inline-block w-3 h-2.5 rounded-sm align-middle mr-1" style={style} />;
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
      <span><span className="inline-block w-3 align-middle mr-1 border-t-2" style={{ borderColor: SOLD_COLOR }} />하루 판매</span>
      <span>{sw({ background: STOCK_COLOR })}아침 재고(기록)</span>
      <span>{sw({ background: STOCK_COLOR, opacity: EST_OPACITY })}추정(기록 없는 날·판매중지)</span>
      <span>{sw({ background: FLAG_COLOR, height: 3 })}재고 0 또는 판매중지</span>
      <span style={{ color: ARRIVAL_COLOR }}>▲ 입고 +수량</span>
    </p>
  );
}

interface TipProps { active?: boolean; payload?: { payload: Point }[]; unit: string; through: string | null }
function Tip({ active, payload, unit, through }: TipProps) {
  const p = payload?.[0]?.payload;
  if (!active || !p) return null;
  const stock = p.stock === null ? "재고 기록 없음"
    : p.susp && p.est ? `판매중지(쿠팡이 주문 가능 0으로 표시) · 재고 추정 ${fmtInt(p.stock)}${unit}`
      : p.susp ? `판매중지 · 재고 ${fmtInt(p.stock)}${unit}`
      : p.est ? `재고 추정 ${fmtInt(p.stock)}${unit} (기록 없는 날: 전날 재고 − 전날 판매)`
        : `재고 ${fmtInt(p.stock)}${unit}${p.zero ? " · 품절" : ""}`;
  return (
    <div className={`${TIP_CARD} num`}>
      <p className="font-semibold text-muted-foreground">{p.date}</p>
      <p>{p.sold === null ? `판매 미집계(판매 원장 ${md(through)}까지)` : `판매 ${fmtInt(p.sold)}${unit}`}</p>
      <p>{stock}</p>
      {p.arrived > 0 && <p style={{ color: ARRIVAL_COLOR }}>입고 +{fmtInt(p.arrived)}{unit} (직전 기록 이후 도착)</p>}
    </div>
  );
}

function Notes({ data, unit, packQty }: { data: ChartResponse; unit: Unit; packQty: number | null }) {
  const unmatched = (data.unmatched ?? []).filter((x) => x.qty > 0);
  return (
    <p className="text-[11px] text-muted-foreground leading-relaxed">
      판매는 판매 원장(쿠팡 채널) 하루 수량이라 판매자배송도 섞이고, 최근 며칠은 늦게 차서 {md(data.sales_through)} 뒤는 비워 둡니다.
      {unit === "product"
        ? ` 봉 = 옵션 수 × 묶음 수, 같은 품목 옵션 ${data.product?.options ?? 0}개를 더한 값입니다.`
        : packQty && packQty > 1 ? ` 이 옵션 1개 = ${packQty}봉.` : ""}
      {" "}재고는 WING 로켓그로스 아침 「주문 가능」 기록이고, 기록 없는 날과 판매중지 날(쿠팡이 0 으로 줌)은 전날 재고 − 전날 판매로 추정해 옅게 그립니다.
      입고 ▲ 는 진행 중이던 입고가 끝으로 바뀐 첫 아침 기록 날이라, 실제 도착은 그 전 기록과 이 날 사이입니다(요청 수량 기준).
      {data.ambiguous ? " 같은 묶음의 판매 중 옵션이 둘 이상이라 판매를 30일 판매가 큰 이 옵션에 몰았습니다." : ""}
      {unmatched.length ? ` 옵션에 못 붙인 판매 상품 ${unmatched.length}개(${unmatched.map((x) => `${x.product} ${fmtInt(x.qty)}`).join(", ")}).` : ""}
    </p>
  );
}

"use client";

// 재고 화면 「하루 판매(출고)와 아침 재고」 그래프 두 개가 같이 쓰는 조각 (2026-12-02).
//   쿠팡 옵션별 행 그래프(coupang-option-chart.tsx) = 본보기, 제품별 행 상세 그래프(inventory-detail.tsx) = 같은 문법.
//   색·막대 투명도·y축 눈금·입고 ▲ 모양·범례 견본을 여기 한 벌로 둔다. 축·툴팁 겉모양은 components/charts/chart-style.

/** 재고 막대(기록) */
export const STOCK_COLOR = "rgb(100 116 139 / 0.8)";
/** 하루 판매·출고 선 */
export const SOLD_COLOR = "var(--foreground)";
/** 입고 ▲·배경 띠 */
export const ARRIVAL_COLOR = "#2563eb";
/** 바닥 빨간 줄(재고 0·판매중지) */
export const FLAG_COLOR = "var(--sig-danger)";
/** 발주(입고) 때 예상 점선과 ◆(제품별 상세 그래프, 2026-12-03). 오늘부터 예상(주황)과 다른 색 */
export const PLAN_COLOR = "#8b5cf6";
/** 추정·이어 그린 막대 투명도(기록 막대보다 옅게) */
export const EST_OPACITY = 0.35;

/** y축 눈금: 막대·선 중 큰 값 × 1.18(입고 ▲ 글자 자리)까지 1·2·2.5·5 × 10ⁿ 간격 4칸 안팎 */
export function niceTicks(max: number): number[] {
  const raw = Math.max(10, max * 1.18);
  const mag = 10 ** Math.floor(Math.log10(raw / 4));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((x) => raw / x <= 5) ?? 10 * mag;
  const top = Math.ceil(raw / step) * step;
  return Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
}

/** 입고 ▲ + 「+수량」 글자. ReferenceDot shape 로 넣는다 */
export function ArrivalMark({ cx, cy, text }: { cx?: number; cy?: number; text: string }) {
  if (cx == null || cy == null) return <g />;
  const y = cy - 5;
  return (
    <g pointerEvents="none">
      <path d={`M${cx - 5},${y} L${cx + 5},${y} L${cx},${y - 7} Z`} fill={ARRIVAL_COLOR} />
      <text x={cx} y={y - 10} textAnchor="middle" fontSize={11} fontWeight={600} fill={ARRIVAL_COLOR}>{text}</text>
    </g>
  );
}

/** 범례 견본: 네모(막대) */
export function Swatch({ style }: { style: React.CSSProperties }) {
  return <span className="inline-block w-3 h-2.5 rounded-sm align-middle mr-1" style={style} />;
}
/** 범례 견본: 선 */
export function LineSwatch({ color, dashed = false }: { color: string; dashed?: boolean }) {
  return <span className={`inline-block w-3 align-middle mr-1 border-t-2${dashed ? " border-dashed" : ""}`} style={{ borderColor: color }} />;
}

/** 발주일(입고일) ◆. ReferenceDot shape 로 넣는다(점선 출발 재고 높이) */
export function PlanMark({ cx, cy }: { cx?: number; cy?: number }) {
  if (cx == null || cy == null) return <g />;
  return <path d={`M${cx},${cy - 6} L${cx + 5},${cy} L${cx},${cy + 6} L${cx - 5},${cy} Z`} fill={PLAN_COLOR} stroke="var(--card)" strokeWidth={1} pointerEvents="none" />;
}

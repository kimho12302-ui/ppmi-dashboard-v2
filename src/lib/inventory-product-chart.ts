// 「제품별」 행 상세 그래프 계산 (2026-12-02 김호 「쿠팡 옵션별에 넣은 재고 그래프처럼 제품별 그래프 해줘」).
//
// 그림은 쿠팡 옵션 그래프(coupang-option-chart.tsx)와 같은 문법이다.
//   막대 = 그날 시작(아침) 재고, 검은 선 = 그날 위킵 출고, ▲ + 배경 띠 = 그날 위킵 입고, 바닥 빨간 줄 = 기록된 재고 0.
//   오늘부터 뒤 = 위킵 가용 재고에서 하루 판매만큼 줄어드는 예상(주황 점선). 선 모양은 inventory.ts forecastLine 그대로.
//
// 기록과 추정 구분 (김호 규칙, 2026-11-30)
//   - 위킵은 재고도 움직임도 없는 날 행을 안 준다. 그런 날의 막대는 전날 마감을 이어 그린 값이라 「기록 없음(이어 그림)」으로 옅게.
//   - 「품절(재고 0)」 표시는 위킵이 그날 행을 주고 그 행의 시작 재고가 0 일 때만. 이어 그린 0 은 품절로 칠하지 않는다.
//
// 예상 소진 = 표 「소진」 칸과 같은 값(row.stockout_date). 하루 출고는 표·카드와 같은 발주서 기준(inventory.ts orderSpeed,
//   saip_order.py daily_rate 를 옮긴 것, 2026-12-02 김호 「표도 같은 기준으로 맞춰서」). 점선은 위킵 쪽 재고(가용 + 이동 + 내부)를
//   그 하루 출고로 줄인 선이고, 너티처럼 쿠팡 쪽이 더 짧아 판정된 상품은 글자에 어느 쪽 기준인지 적는다.
//   발주서는 아직 안 들어온 발주분(오는 중)도 더하지만 그 정보는 DB 에 없어 여기서는 빠진다.

import { addDays, dateRange, forecastLine, type DayPoint, type InventoryRow } from "./inventory";

// 하루 출고 계산은 inventory.ts 한 벌(표·카드·그래프 공용). 여기서는 그대로 다시 내보낸다
export { MIN_STOCK_DAYS, RATE_DAYS, RATE_DAYS_WIDE, orderDailyRate, unsellableOf, type OrderRate } from "./inventory";

/** 막대 하나의 상태 */
export type StockKind = "record" | "carried" | "zero";

/** record = 위킵 행이 있고 시작 재고 > 0 · zero = 위킵 행이 있고 시작 재고 0(품절 기록) · carried = 행 없는 날(전날 마감을 이어 그림) */
export function stockKind(p: Pick<DayPoint, "hasRow" | "start">): StockKind {
  if (!p.hasRow) return "carried";
  return p.start <= 0 ? "zero" : "record";
}

export interface ProductChartPoint {
  date: string;
  /** 그날 시작 재고(막대). 오늘부터 뒤(예상 구간)는 null */
  stock: number | null;
  kind: StockKind | null;
  /** 그날 위킵 출고(선). 예상 구간은 null */
  shipout: number | null;
  shipin: number;
  returned: number;
  faulty: number;
  damage: number;
  /** 예상 재고(주황 점선). 오늘부터만 */
  forecast: number | null;
  /** 입고 ▲ 를 놓을 높이 = 그날과 다음 날 시작 재고 중 큰 쪽(마지막 날은 시작 + 입고).
   *  위킵은 보통 입고를 다음 날 시작 재고에 반영하지만, 그날 시작 재고에 이미 들어 있는 날도 있다(2026-09-05 껌 +2,736) */
  arrivalY: number | null;
}

export interface ForecastInput {
  /** 위킵 재고 날짜(스냅샷). 예상은 이 날부터 */
  asOf: string | null;
  /** 위킵 쪽 지금 재고(가용 + 이동 + 내부) */
  stock: number;
  /** 위킵 하루 출고(최근 N일 직접 계산) */
  perDay: number;
  /** 예상 구간 최대 일수(축이 미래로 너무 길어지지 않게) */
  maxDays: number;
}

/** 기간 날짜 전부 + 오늘부터 예상 구간. 예상이 없으면 기간 끝까지만 */
export function buildProductChart(series: readonly DayPoint[], f: ForecastInput): ProductChartPoint[] {
  const past: ProductChartPoint[] = series.map((p, i) => {
    const next = series[i + 1];
    return {
      date: p.date, stock: p.start, kind: stockKind(p), shipout: p.shipout,
      shipin: p.shipin, returned: p.returned, faulty: p.faulty, damage: p.damage,
      forecast: null, arrivalY: p.shipin > 0 ? (next ? Math.max(p.start, next.start) : p.start + p.shipin) : null,
    };
  });
  const line = f.asOf ? forecastLine(f.asOf, f.stock, f.perDay, f.maxDays) : [];
  if (!line.length) return past;
  const byDate = new Map(past.map((p) => [p.date, p]));
  const blank = (date: string): ProductChartPoint => ({
    date, stock: null, kind: null, shipout: null, shipin: 0, returned: 0, faulty: 0, damage: 0, forecast: null, arrivalY: null,
  });
  const out = [...past];
  // 기간 끝(어제)과 예상 시작(오늘) 사이에 빈 날이 있으면 채워 날짜 축에 빠진 날이 없게
  const last = past.at(-1)?.date;
  if (last && addDays(last, 1) < line[0].date) {
    for (const d of dateRange(addDays(last, 1), addDays(line[0].date, -1))) out.push(blank(d));
  }
  for (const q of line) {
    const hit = byDate.get(q.date);
    if (hit) out[out.indexOf(hit)] = { ...hit, forecast: q.value };
    else out.push({ ...blank(q.date), forecast: q.value });
  }
  return out;
}

/** 예상 구간 길이: 고른 기간 길이만큼(최소 30일), 120일 넘지 않게 */
export function forecastSpan(periodDays: number, axisMax: number): number {
  return Math.min(axisMax, Math.max(30, periodDays));
}

export type StockoutSide = "wekeep" | "coupang";
export type StockoutInfo =
  | { kind: "empty" }
  | { kind: "unknown" }
  /** wide = 180일 동안 출고 0(재고 있던 날 셈이 아니라) */
  | { kind: "nosale"; days: number; wide: boolean }
  | {
    kind: "date";
    /** 표 「소진」 칸과 같은 값 */
    date: string | null;
    side: StockoutSide;
    stock: number;
    perDay: number;
    runway: number;
    /** 위킵 쪽이면 재고 있던 날 수와 본 기간(56·120), 쿠팡 쪽이면 속도 근거 글자 */
    days: number;
    window: number | null;
    basis: string | null;
    /** 다른 쪽 사정(있으면): 남은 날 또는 위킵 쪽 판단 불가 */
    other: { side: StockoutSide; runway: number | null; unknown?: boolean } | null;
  };

type StockoutRow = Pick<InventoryRow,
  "total_stock" | "available" | "transit" | "internal" | "coupang" | "coupang_rg" | "coupang_per_day" | "coupang_speed_basis"
  | "speed" | "runway" | "runway_wekeep" | "runway_coupang" | "stockout_date" | "status">;

/** 위킵 쪽 지금 재고 = 가용 + 이동 + 내부(판정과 같은 합) */
export const wekeepSideStock = (r: Pick<InventoryRow, "available" | "transit" | "internal">) => r.available + (r.transit ?? 0) + (r.internal ?? 0);

/**
 * 그래프 위 「예상 소진」 한 줄의 재료. 판정(computeInventory)이 고른 쪽을 그대로 따른다:
 * 쿠팡 쪽 남은 날이 위킵 쪽보다 짧거나 같으면 쿠팡 쪽(판정 이유와 같은 비교), 아니면 위킵 쪽. 새 계산은 없다.
 */
export function stockoutInfo(r: StockoutRow, coupangWindowDays: number): StockoutInfo {
  if (r.total_stock <= 0) return { kind: "empty" };
  if (r.runway === null) return r.status === "unknown" ? { kind: "unknown" } : { kind: "nosale", days: r.speed.days, wide: !!r.speed.unknown };
  const coupangFirst = r.runway_coupang !== null && (r.runway_wekeep === null || r.runway_coupang <= r.runway_wekeep);
  if (coupangFirst && r.runway_coupang !== null) {
    const basis = r.coupang_speed_basis === "wing30" ? "로켓그로스 30일 판매 ÷ 재고 있던 날" : `판매 원장 쿠팡 ${coupangWindowDays}일`;
    return {
      kind: "date", date: r.stockout_date, side: "coupang",
      stock: r.coupang_rg ? r.coupang_rg.orderable_active : (r.coupang ?? 0),
      perDay: r.coupang_per_day ?? 0, runway: r.runway_coupang, days: 0, window: null, basis,
      other: { side: "wekeep", runway: r.runway_wekeep, unknown: r.runway_wekeep === null && !!r.speed.unknown && (r.speed.series_total ?? 0) > 0 },
    };
  }
  return {
    kind: "date", date: r.stockout_date, side: "wekeep",
    stock: wekeepSideStock(r), perDay: r.speed.perDay, runway: r.runway_wekeep ?? r.runway,
    days: r.speed.days, window: r.speed.window ?? null, basis: null,
    other: r.runway_coupang !== null ? { side: "coupang", runway: r.runway_coupang } : null,
  };
}

/** 이어진 날짜 구간으로 묶기(바닥 줄을 날마다 하나씩 그리지 않게). pts 는 날짜 순 */
export function runsOf<T extends { date: string }>(pts: readonly T[], pick: (p: T) => boolean): { x1: string; x2: string }[] {
  const out: { x1: string; x2: string }[] = [];
  let open: { x1: string; x2: string } | null = null;
  for (const p of pts) {
    if (pick(p)) {
      if (open) open = { x1: open.x1, x2: p.date };
      else open = { x1: p.date, x2: p.date };
    } else if (open) { out.push(open); open = null; }
  }
  if (open) out.push(open);
  return out;
}

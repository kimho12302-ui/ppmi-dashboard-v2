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
// 예상 소진 = 발주서와 같은 기준 하나 (2026-12-02 김호 결정).
//   볼트 settings/collectors/bin/saip_order.py 의 daily_rate() 를 그대로 옮긴 것(orderDailyRate). 스크립트를 고치면 여기도 같이 고친다.
//   최근 56일 중 「팔 수 있는 재고가 있던 날」(그날 시작 재고 − 지금 못 파는 양 > 0 이거나 그날 출고 > 0)의 출고 평균,
//   그런 날이 10일 미만이면 120일로 넓히고, 그래도 모자라면 판단 불가. 재고 = 위킵 가용(발주서 stock 과 같음).
//   발주서는 아직 안 들어온 발주분(오는 중)도 더하지만 그 정보는 DB 에 없어 여기서는 빠진다.
//   표의 「소진」 칸·상태 판정(computeInventory, 최근 N일 출고 ÷ N)은 이 기준과 다르며 이번에 바꾸지 않았다.

import { addDays, dateRange, forecastLine, type DayPoint, type InventoryRow } from "./inventory";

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

// ── 발주서 기준 하루 판매 (saip_order.py 와 같은 숫자) ──
export const RATE_DAYS = 56;
export const RATE_DAYS_WIDE = 120;
export const MIN_STOCK_DAYS = 10;

/**
 * 지금 못 파는 양. 사입 등 = max(0, 총재고 − 가용, 하자 + 유보): 발주서 호출부(saip_order.py farmina·gonative)의 식 그대로.
 * 너티 = 하자 + 유보만(2026-12-02 결정): 재고 화면 총재고에 쿠팡 재고가 들어 있어 총재고 − 가용을 쓰면 쿠팡에서 팔리는 재고가
 * 「못 파는 양」이 된다(껌 379 vs 실제 10). 발주서는 사입만 돌려 이 문제가 없다.
 * 날짜 기록의 하자 입고는 그날 생긴 양이라 남은 불량을 몰라서 지금 값을 날마다 뺀다.
 */
export function unsellableOf(r: Pick<InventoryRow, "brand" | "total_stock" | "available" | "faulty" | "reserve">): number {
  const held = (r.faulty || 0) + (r.reserve || 0);
  if (r.brand === "nutty") return Math.max(0, held);
  return Math.max(0, (r.total_stock || 0) - (r.available || 0), held);
}

export interface OrderRate {
  /** 하루 판매. null = 판단 불가(재고 있던 날이 120일 안에 10일 미만) */
  rate: number | null;
  /** 평균에 쓴 「재고 있던 날」 수 */
  days: number;
  /** 본 기간(56 또는 120). 판단 불가면 null */
  window: number | null;
}

/**
 * saip_order.py daily_rate(s, day, unsellable) 와 같다. series 는 /api/inventory?sku=…&days=180 의 날짜별(빈 날 포함),
 * day 는 오늘(이 날은 빼고 하루 전부터 거꾸로 센다).
 */
export function orderDailyRate(series: readonly Pick<DayPoint, "date" | "start" | "shipout">[], day: string, unsellable = 0): OrderRate {
  const byDate = new Map(series.map((x) => [x.date, x]));
  for (const back of [RATE_DAYS, RATE_DAYS_WIDE]) {
    const outs: number[] = [];
    for (let i = 1; i <= back; i += 1) {
      const x = byDate.get(addDays(day, -i));
      if (x && (x.start - unsellable > 0 || x.shipout > 0)) outs.push(x.shipout);
    }
    if (outs.length >= MIN_STOCK_DAYS) return { rate: outs.reduce((a, b) => a + b, 0) / outs.length, days: outs.length, window: back };
  }
  return { rate: null, days: 0, window: null };
}

export type StockoutInfo =
  | { kind: "empty" }
  | { kind: "unknown" }
  | { kind: "nosale"; days: number }
  | { kind: "date"; date: string; stock: number; perDay: number; runway: number; days: number; window: number };

/**
 * 그래프 위 「예상 소진」 한 줄. 재고 = 위킵 가용(발주서 stock), 하루 = orderDailyRate.
 * 날짜는 표 「소진」 칸과 같은 방식(오늘 + 남은 날 내림).
 */
export function stockoutInfo(available: number, r: OrderRate, asOf: string): StockoutInfo {
  if (available <= 0) return { kind: "empty" };
  if (r.rate === null || r.window === null) return { kind: "unknown" };
  if (r.rate <= 0) return { kind: "nosale", days: r.days };
  const runway = available / r.rate;
  return { kind: "date", date: addDays(asOf, Math.floor(runway)), stock: available, perDay: r.rate, runway, days: r.days, window: r.window };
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

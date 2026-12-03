// 재고 상세 그래프의 「발주 때 예상한 소진 vs 실제 소진」 (2026-12-03 김호 「재고 발주 시에 예상 소진량과 실 소진량을 비교해서 볼 수 있으면 좋겠음. 그래프에서」).
//
// 출발점(이벤트) 두 가지
//   - 발주 기준: 사입 발주서(파미나·고네이티브) 줄. 원천 = DB raw_saip_order_lines(볼트 saip_order.py push-orders 가 올림).
//     같은 날 여러 줄(공급사·줄)은 한 이벤트로 수량을 더한다. 출발 재고 = 그 발주일 아침 재고(막대 값).
//   - 입고 기준: 발주 기록이 없는 상품(너티·닥터레이 등, 표는 있는데 이 SKU 줄이 없는 사입 상품도). 위킵 입고일이 출발점.
//     며칠 나눠 들어온 입고(사이 ARRIVAL_GAP_DAYS 이하)는 첫날 한 건으로 묶는다. 출발 재고 = 입고가 반영된 수준
//     (그 묶음 기간과 다음 날 아침 재고 중 큰 값. 그래프 ▲ 높이 arrivalY 와 같은 생각: 위킵은 보통 입고를 다음 날 아침 재고에 반영)
//
// 예상 하루 = 따로 저장하지 않고 그 이벤트 날을 「오늘」로 두고 발주서와 같은 식(inventory.ts orderSpeed = saip_order.py daily_rate)을
//   다시 계산한다. orderSpeed 는 그날 앞 180일(+ 7일 이어 그림)만 읽으므로 그날 이후 기록은 섞이지 않는다.
//   「못 파는 양」은 그때 값을 모른다. 지금 값을 쓴다(발주서도 날짜 기록에는 지금 값을 날마다 뺀다).
// 실제 하루 = 이벤트 다음 날 ~ 다음 이벤트 전날(마지막 이벤트는 기간 끝, 「진행 중」)에서 같은 규칙으로 「팔 수 있는 재고가 있던 날」만 평균.
//   10일 최소 기준은 걸지 않고 일수를 같이 보인다(짧은 구간도 그대로 보여 주고 사람이 판단).
// 점선 = 출발 재고에서 예상 하루씩 줄어든 선, 다음 이벤트 날(없으면 기간 끝)까지, 0 에서 멈춤. 사이에 들어온 입고는 더하지 않는다
//   (실제 막대만 늘어난다). 이어지는 두 구간이 한 선으로 붙지 않게 plan0 · plan1 을 번갈아 쓴다.

import { addDays, dateRange, orderSpeed, BATCH_ARRIVAL_GAP_DAYS, type DailyRow, type DayPoint } from "./inventory";

/** 입고 묶기: 앞 입고일과 이 일수 이하로 떨어진 입고는 같은 건으로 본다(나눠 들어온 한 발주) */
export const ARRIVAL_GAP_DAYS = BATCH_ARRIVAL_GAP_DAYS;
/** 차이 %가 이만큼 넘으면 색을 칠한다 */
export const DIFF_MARK_PCT = 10;
/** 발주서(saip_order.py)가 다루는 공급사. 발주 기록 표가 없을 때 「발주 기록 표 없음」을 띄울 상품 */
export const ORDER_SUPPLIERS = ["파미나", "벳라이프", "고네이티브"] as const;

/** DB raw_saip_order_lines 한 줄(필요한 칸만) */
export interface OrderLineRow {
  supplier: string;
  order_date: string;
  line_key: string;
  sku_no: string | null;
  qty: number;
  source_file: string | null;
  version?: string | null;
  read_at: string;
}

export type CompareBasis = "order" | "arrival";
export type OrdersStatus = "ok" | "missing" | "error";

export interface CompareEvent {
  date: string;
  kind: CompareBasis;
  /** 발주 수량(발주 기준) 또는 입고 수량 합(입고 기준) */
  qty: number;
  /** 입고 기준에서 묶은 마지막 입고일(발주 기준은 date 와 같음) */
  through: string;
  /** 발주 기준: 공급사 · 원본 파일 */
  suppliers: string[];
  files: string[];
}

export interface CompareRow extends CompareEvent {
  /** 점선 출발 재고 */
  startStock: number;
  /** 출발일 막대가 기록이 아니라 이어 그린 값(위킵 행 없는 날) */
  startCarried: boolean;
  /** 그때 예상 하루. null = 판단 불가(그 앞 120일 중 재고 있던 날 10일 미만) */
  expected: number | null;
  expectedDays: number;
  expectedWindow: number | null;
  /** 실제 하루. null = 구간에 재고 있던 날이 없음 */
  actual: number | null;
  actualDays: number;
  actualTotal: number;
  /** 실제 구간(이벤트 다음 날 ~ 다음 이벤트 전날 또는 기간 끝). from > to 면 구간 없음 */
  actualFrom: string;
  actualTo: string;
  /** 다음 이벤트가 없어 기간 끝까지(진행 중) */
  ongoing: boolean;
  /** 점선이 끝나는 날(다음 이벤트 날 또는 기간 끝) */
  planTo: string;
  /** (실제 − 예상) ÷ 예상 × 100. 예상이 없거나 0 이거나 실제가 없으면 null. + 면 예상보다 더 팔림 */
  diffPct: number | null;
}

export interface OrderCompare {
  orders_status: OrdersStatus;
  basis: CompareBasis;
  rows: CompareRow[];
}

const tsOf = (s: string) => Date.parse(s);

/**
 * 공급사마다 가장 최근 묶음(read_at)의 줄만. 볼트가 매번 전체를 보내므로 옛 묶음에만 있는 줄은 회신 판에서 빠졌거나
 * 병합으로 발주일이 바뀐 줄이다(anon 에 delete 가 없어 표에 남아 있다).
 * latest = 공급사 → 그 공급사 전체에서 가장 최근 read_at(이 SKU 줄만 보고 정하면 빠진 SKU 를 못 거른다)
 */
export function latestBatchLines(lines: readonly OrderLineRow[], latest: Readonly<Record<string, string>>): OrderLineRow[] {
  return lines.filter((l) => {
    const top = latest[l.supplier];
    return top !== undefined && tsOf(l.read_at) === tsOf(top);
  });
}

/** 발주 줄 → 날짜별 이벤트(같은 날 여러 줄은 수량 합). 기간 [from, to] 안만 */
export function orderEvents(lines: readonly OrderLineRow[], from: string, to: string): CompareEvent[] {
  const byDate = new Map<string, CompareEvent>();
  for (const l of lines) {
    if (l.order_date < from || l.order_date > to || !(l.qty > 0)) continue;
    const e = byDate.get(l.order_date) ?? { date: l.order_date, kind: "order" as const, qty: 0, through: l.order_date, suppliers: [], files: [] };
    byDate.set(l.order_date, {
      ...e, qty: e.qty + l.qty,
      suppliers: e.suppliers.includes(l.supplier) ? e.suppliers : [...e.suppliers, l.supplier],
      files: !l.source_file || e.files.includes(l.source_file) ? e.files : [...e.files, l.source_file],
    });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** 위킵 입고일 → 이벤트. 사이가 gap 일 이하인 입고는 첫날 한 건(수량 합) */
export function arrivalEvents(series: readonly Pick<DayPoint, "date" | "shipin">[], gap = ARRIVAL_GAP_DAYS): CompareEvent[] {
  const out: CompareEvent[] = [];
  for (const p of series) {
    if (!(p.shipin > 0)) continue;
    const last = out.at(-1);
    if (last && p.date <= addDays(last.through, gap)) out[out.length - 1] = { ...last, qty: last.qty + p.shipin, through: p.date };
    else out.push({ date: p.date, kind: "arrival", qty: p.shipin, through: p.date, suppliers: [], files: [] });
  }
  return out;
}

/** 팔 수 있는 재고가 있던 날(발주서 규칙: 시작 재고 − 못 파는 양 > 0 이거나 그날 출고 > 0)만의 출고 평균. from > to 면 구간 없음 */
export function actualRate(series: readonly Pick<DayPoint, "date" | "start" | "shipout">[], from: string, to: string, unsellable = 0):
  { rate: number | null; days: number; total: number } {
  let days = 0;
  let total = 0;
  for (const p of series) {
    if (p.date < from || p.date > to) continue;
    if (p.start - unsellable > 0 || p.shipout > 0) { days += 1; total += p.shipout; }
  }
  return { rate: days > 0 ? total / days : null, days, total };
}

/** 출발 재고: 발주 = 그날 아침 재고, 입고 = 묶음 기간 ~ 다음 날 아침 재고 중 큰 값(마지막 날이면 시작 + 입고) */
function startOf(series: readonly DayPoint[], e: CompareEvent): { stock: number; carried: boolean } {
  const i = series.findIndex((p) => p.date === e.date);
  if (i < 0) return { stock: 0, carried: true };
  if (e.kind === "order") return { stock: series[i].start, carried: !series[i].hasRow };
  let best = series[i].start;
  let j = i;
  while (j + 1 < series.length && series[j + 1].date <= addDays(e.through, 1)) { j += 1; best = Math.max(best, series[j].start); }
  if (series[j].date <= e.through) best = Math.max(best, series[j].start + series[j].shipin);
  return { stock: best, carried: !series[i].hasRow };
}

export interface CompareInput {
  /** 이 SKU 의 위킵 날짜별 원천(합친 것). 첫 이벤트 앞 187일부터 있어야 예상 하루가 발주서와 같다 */
  rows: readonly DailyRow[];
  /** 화면 기간 날짜별(fillDailySeries 결과, 그래프와 같은 것) */
  series: readonly DayPoint[];
  events: readonly CompareEvent[];
  /** 기간 끝(어제) */
  to: string;
  /** 지금 못 파는 양(행 row.speed.unsellable) */
  unsellable: number;
}

/** 이벤트마다 예상 하루 · 실제 하루 · 차이 · 점선 범위 */
export function buildCompareRows(input: CompareInput): CompareRow[] {
  const { rows, series, events, to, unsellable } = input;
  const inSeries = new Set(series.map((p) => p.date));
  const evs = events.filter((e) => inSeries.has(e.date)).sort((a, b) => (a.date < b.date ? -1 : 1));
  return evs.map((e, i) => {
    const next = evs[i + 1];
    const exp = orderSpeed(rows, e.date, unsellable);
    const expected = exp.unknown ? null : exp.perDay;
    const actualFrom = addDays(e.date, 1);
    const actualTo = next ? addDays(next.date, -1) : to;
    const act = actualRate(series, actualFrom, actualTo, unsellable);
    const start = startOf(series, e);
    return {
      ...e, startStock: start.stock, startCarried: start.carried,
      expected, expectedDays: exp.days, expectedWindow: exp.unknown ? null : (exp.window ?? null),
      actual: act.rate, actualDays: act.days, actualTotal: act.total, actualFrom, actualTo,
      ongoing: !next, planTo: next ? next.date : to,
      diffPct: diffPct(expected, act.rate),
    };
  });
}

export function diffPct(expected: number | null, actual: number | null): number | null {
  if (expected === null || actual === null || !(expected > 0)) return null;
  return ((actual - expected) / expected) * 100;
}

/** 점선 값: 날짜 → { plan0 | plan1 }. 예상이 없으면(판단 불가) 그 구간은 선 없음. 0 에 닿으면 그날까지만 */
export function planLines(rows: readonly CompareRow[]): Map<string, { plan0?: number; plan1?: number }> {
  const out = new Map<string, { plan0?: number; plan1?: number }>();
  rows.forEach((r, i) => {
    if (r.expected === null) return;
    const key = i % 2 === 0 ? "plan0" : "plan1";
    const dates = r.planTo >= r.date ? dateRange(r.date, r.planTo) : [];
    for (let k = 0; k < dates.length; k += 1) {
      const v = Math.max(0, Math.round((r.startStock - r.expected * k) * 10) / 10);
      out.set(dates[k], { ...out.get(dates[k]), [key]: v });
      if (v === 0) break;
    }
  });
  return out;
}

/** 발주 기록 표가 없을 때 「발주 기록 표 없음」을 띄울 상품(발주서가 다루는 사입 공급사) */
export function isOrderTarget(r: { brand: string; supplier: string | null }): boolean {
  return r.brand === "saip" && !!r.supplier && ORDER_SUPPLIERS.some((s) => r.supplier!.includes(s));
}

/** 서버 계산 한 벌: 발주 줄이 있으면 발주 기준, 없으면 입고 기준 */
export function buildOrderCompare(input: { rows: readonly DailyRow[]; series: readonly DayPoint[]; from: string; to: string; unsellable: number;
  status: OrdersStatus; lines: readonly OrderLineRow[] }): OrderCompare {
  const orders = input.status === "ok" ? orderEvents(input.lines, input.from, input.to) : [];
  const hasLines = input.status === "ok" && input.lines.some((l) => l.qty > 0);
  const basis: CompareBasis = hasLines ? "order" : "arrival";
  const events = basis === "order" ? orders : arrivalEvents(input.series);
  return { orders_status: input.status, basis, rows: buildCompareRows({ rows: input.rows, series: input.series, events, to: input.to, unsellable: input.unsellable }) };
}

export type CompareView =
  | { kind: "hidden" }
  /** 회색 한 줄만(비교 없음, 지금 그래프 그대로) */
  | { kind: "note"; text: string }
  | { kind: "show"; basis: CompareBasis; label: string; rows: CompareRow[]; note: string | null };

/**
 * 화면에 무엇을 보일지. 발주서 대상 상품(사입 파미나·벳라이프·고네이티브)은 표가 없거나 못 읽으면 비교 없이 회색 한 줄.
 * 그 밖의 상품은 표 유무와 상관없이 입고 기준(서버가 이미 입고 기준으로 계산해 보냄).
 */
export function compareView(row: { brand: string; supplier: string | null }, cmp: OrderCompare | null | undefined): CompareView {
  if (!cmp) return { kind: "hidden" };
  const target = isOrderTarget(row);
  if (target && cmp.orders_status === "missing") return { kind: "note", text: "발주 기록 표 없음(SQL 실행 전). 표가 생기면 발주 때 예상과 실제 소진을 비교해 보여 줍니다." };
  if (target && cmp.orders_status === "error") return { kind: "note", text: "발주 기록을 읽지 못했습니다. 못 읽은 것은 발주가 없던 것이 아닙니다." };
  if (cmp.basis === "order") return { kind: "show", basis: "order", label: "발주 기준", rows: cmp.rows, note: null };
  return {
    kind: "show", basis: "arrival", label: "입고 기준", rows: cmp.rows,
    note: target ? "발주 기록에 이 상품 줄이 없어 입고일을 출발점으로 봅니다." : "발주 기록이 없는 상품이라 입고일을 출발점으로 봅니다.",
  };
}

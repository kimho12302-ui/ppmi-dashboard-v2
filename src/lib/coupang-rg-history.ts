// 쿠팡 로켓그로스 옵션 상세 그래프 계산 (2026-11-30 김호 「쿠팡 SKU 판매·재고 그래프를 재고 화면에」).
//
// 「쿠팡 옵션별」 표에서 행을 누르면 그래프 하나가 열린다: 재고 = 막대(아침 기록), 하루 판매 = 선, 같은 눈금·같은 단위.
//   옵션 단위는 개(옵션 수), 제품 단위는 봉(옵션 수 × 묶음 수). 동작은 김호와 고친 아티팩트(cpchart index.html)를 그대로 옮긴 것.
//
// 규칙
//   - 판매: 판매 원장(product_sales, 너티·쿠팡)을 판매 구성표(product_components)로 (품목, 묶음 수)에 풀고,
//     짝짓기 표(coupang_rg_sku_map)에서 같은 (품목, 묶음 수)인 옵션에 붙인다. 판매자배송도 섞여 있다.
//     이름에 숫자가 없는 판매 상품(「냠 단호박」)은 같은 단가가 어느 묶음으로 가장 많이 팔렸는지로 묶음 수를 다시 정한다
//     (「냠 단호박」 16,900원 줄은 사실상 2세트. 가격을 박지 않고 기간 안 판매에서 뽑는다).
//   - 기록 없는 날(주말·수집 빠진 날)의 재고 = 전날 아침 재고 − 전날 판매, 0 아래로 안 내림. 옅은 막대(est). 다음 실제 기록에서 다시 맞춘다.
//   - 판매중지인 날은 쿠팡이 주문 가능을 0 으로 준다. 이 0 을 재고로 그리지 않고 위 추정을 쓴다(susp, 바닥 빨간 줄).
//   - 진짜 재고 0(판매중지 아님)은 진한 막대 0 + 바닥 빨간 줄(zero).
//   - 입고: 입고 건이 「진행 중」(inProgress > 0)에서 「끝」(inProgress 0, stowed ≥ requested)으로 바뀐 첫 아침 기록 날에 + 요청 수량.
//     첫 기록일부터 이미 끝나 있던 입고는 도착일을 몰라 안 그린다.
//   - 판매 원장 마지막 날 뒤의 판매는 0 이 아니라 모름(null). 선을 끊는다.
//
// 이 파일은 값 import 가 없다(node --test 가 형만 지우고 바로 부른다). 형은 import type 만.

import type { RgInboundRow } from "./inventory";

/** RG 원천 한 줄(날짜 × 옵션) 중 그래프에 쓰는 칸 */
export interface RgHistoryRow {
  date: string;
  vendor_item_id: number | string;
  sale_suspended: boolean;
  orderable: number;
  inbounds?: readonly RgInboundRow[] | null;
  sales_30d?: number | null;
}

/** 옵션 하나의 구성(짝짓기 표에서): 품목 이름과 옵션 한 개에 든 낱개 수. 1+1 이면 둘 */
export interface RgOptionParts {
  vendor_item_id: string;
  parts: { component: string; qty: number }[];
  /** 최신 기록의 30일 판매. 같은 (품목, 묶음) 옵션이 여럿이면 판매를 여기 큰 쪽에 붙인다 */
  sales_30d: number | null;
}

/** 판매 원장 한 줄 */
export interface RgSaleRow { date: string; product: string; quantity: number | string | null; revenue: number | string | null }

/** 판매 상품 → 품목 조각(판매 구성표). ComponentIndex.get 을 그대로 넘긴다 */
export type PartsOf = (product: string) => readonly { component: string; qty: number }[] | undefined;

/** 그래프 한 칸(하루) */
export interface RgSeriesPoint {
  date: string;
  /** 하루 판매. 판매 원장 마지막 날 뒤는 null(모름) */
  sold: number | null;
  /** 아침 재고. 기록·추정 둘 다 없으면 null */
  stock: number | null;
  /** 기록이 아니라 계산한 값(기록 없는 날 또는 판매중지 날) */
  est: boolean;
  /** 판매중지(쿠팡이 주문 가능 0 으로 표시). 제품 단위에서는 판매 중이던 옵션 중 하나라도 */
  susp: boolean;
  /** 판매중지 아닌 진짜 재고 0 기록 */
  zero: boolean;
  /** 직전 기록 이후 도착한 입고 수량(요청 수량 기준) */
  arrived: number;
}

/** 띄어쓰기·대소문자만 다른 품목 이름을 같게 본다(판매 구성표와 짝짓기 표의 품목 이름 대조) */
export const componentKey = (name: string | null | undefined) => String(name ?? "").replace(/\s+/g, "").toLowerCase();

const partsKey = (parts: readonly { component: string; qty: number }[]) =>
  parts.map((p) => `${componentKey(p.component)}×${p.qty}`).sort().join("+");

export function addDaysYmd(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** from ~ to 날짜 전부(빠진 날 없음) */
export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDaysYmd(d, 1)) out.push(d);
  return out;
}

const num = (v: unknown) => Number(v) || 0;
const hasDigit = (s: string) => /[0-9]/.test(s);

/**
 * 판매 행마다 품목 조각을 정한다. 이름에 숫자가 없는 한 품목 판매 상품은, 같은 품목·같은 단가에서 판매 수량이 가장 많은 묶음 수로 바꾼다.
 * 판매 구성표에 없는 행은 null(빠진 판매로 따로 센다)
 */
export function resolveSaleParts(rows: readonly RgSaleRow[], partsOf: PartsOf): ({ component: string; qty: number }[] | null)[] {
  const base = rows.map((r) => {
    const parts = partsOf(r.product);
    if (!parts || !parts.length) return null;
    // 띄어쓰기만 다른 판매 상품 두 줄(「스트레스 제로 껌」·「스트레스제로껌」)이 판매 구성표 색인에서 한 이름으로 겹치면
    // 같은 조각이 두 번 나온다. 같은 (품목, 수량) 조각은 한 번만 센다
    const seen = new Set<string>();
    return parts.flatMap((p) => {
      const k = `${componentKey(p.component)}×${Number(p.qty)}`;
      if (seen.has(k)) return [];
      seen.add(k);
      return [{ component: p.component, qty: Number(p.qty) }];
    });
  });
  // 같은 품목·단가에서 묶음 수별 판매 수량
  const votes = new Map<string, Map<number, number>>();
  const priceKey = (i: number) => {
    const q = num(rows[i].quantity);
    const parts = base[i];
    if (!parts || parts.length !== 1 || !(q > 0)) return null;
    return `${componentKey(parts[0].component)}|${Math.round(num(rows[i].revenue) / q)}`;
  };
  rows.forEach((r, i) => {
    const k = priceKey(i);
    if (!k) return;
    const m = votes.get(k) ?? new Map<number, number>();
    m.set(base[i]![0].qty, (m.get(base[i]![0].qty) ?? 0) + num(r.quantity));
    votes.set(k, m);
  });
  return rows.map((r, i) => {
    const parts = base[i];
    const k = priceKey(i);
    if (!parts || !k || hasDigit(r.product)) return parts;
    const m = votes.get(k)!;
    let best = parts[0].qty;
    let bestQty = m.get(best) ?? 0;
    for (const [pack, q] of m) if (q > bestQty) { best = pack; bestQty = q; }
    return best === parts[0].qty ? parts : [{ component: parts[0].component, qty: best }];
  });
}

export interface RgSalesSplit {
  /** 옵션 → 날짜 → 옵션 판매 수(개) */
  byOption: Map<string, Map<string, number>>;
  /** 품목(componentKey) → 날짜 → 낱개(봉). 옵션에 못 붙인 판매도 들어 있다 */
  byComponent: Map<string, Map<string, number>>;
  /** 옵션에 못 붙인 판매 상품. components = 판매 구성표로 푼 품목(componentKey), 표에 없으면 빈 배열 */
  unmatched: { product: string; qty: number; components: string[] }[];
  /** 같은 (품목, 묶음)에 판매 중인 옵션이 둘 이상이라 한쪽(30일 판매 큰 쪽)에 몰아 붙인 옵션 */
  ambiguous: string[];
}

/** 판매 원장 → 옵션별·품목별 하루 판매 */
export function splitRgSales(rows: readonly RgSaleRow[], partsOf: PartsOf, options: readonly RgOptionParts[]): RgSalesSplit {
  const byKey = new Map<string, RgOptionParts[]>();
  for (const o of options) {
    if (!o.parts.length) continue;
    const k = partsKey(o.parts);
    byKey.set(k, [...(byKey.get(k) ?? []), o]);
  }
  const ambiguous = new Set<string>();
  const pick = (k: string): string | null => {
    const c = byKey.get(k);
    if (!c?.length) return null;
    const ranked = [...c].sort((a, b) => num(b.sales_30d) - num(a.sales_30d) || a.vendor_item_id.localeCompare(b.vendor_item_id));
    if (ranked.filter((o) => num(o.sales_30d) > 0).length > 1) ambiguous.add(ranked[0].vendor_item_id);
    return ranked[0].vendor_item_id;
  };
  const add = (m: Map<string, Map<string, number>>, key: string, date: string, v: number) => {
    const d = m.get(key) ?? new Map<string, number>();
    d.set(date, (d.get(date) ?? 0) + v);
    m.set(key, d);
  };
  const byOption = new Map<string, Map<string, number>>();
  const byComponent = new Map<string, Map<string, number>>();
  const unmatched = new Map<string, { product: string; qty: number; components: string[] }>();
  const miss = (product: string, q: number, parts: readonly { component: string }[]) => {
    const u = unmatched.get(product) ?? { product, qty: 0, components: [...new Set(parts.map((p) => componentKey(p.component)))] };
    unmatched.set(product, { ...u, qty: u.qty + q });
  };
  const resolved = resolveSaleParts(rows, partsOf);
  rows.forEach((r, i) => {
    const q = num(r.quantity);
    const parts = resolved[i];
    if (!parts) { miss(r.product, q, []); return; }
    for (const p of parts) add(byComponent, componentKey(p.component), r.date, q * p.qty);
    const vid = pick(partsKey(parts));
    if (vid) add(byOption, vid, r.date, q);
    else miss(r.product, q, parts);
  });
  return { byOption, byComponent, unmatched: [...unmatched.values()], ambiguous: [...ambiguous] };
}

const isDone = (x: RgInboundRow) => num(x.inProgress) === 0 && num(x.stowed) >= num(x.requested);

/**
 * 옵션 하나의 입고 도착(날짜 → 요청 수량). 기록은 날짜 순. firstDate = 원천 전체 첫 기록일.
 * 「진행 중」으로 본 뒤 「끝」이 된 입고, 또는 첫 기록일 뒤에 처음 나타나 이미 끝나 있던 입고만(첫 기록일부터 끝나 있던 것은 도착일을 모름)
 */
export function rgArrivals(records: readonly Pick<RgHistoryRow, "date" | "inbounds">[], firstDate: string): Map<string, number> {
  const firstDone = new Map<string, { date: string; qty: number }>();
  const lastPending = new Map<string, string>();
  for (const r of [...records].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const x of Array.isArray(r.inbounds) ? r.inbounds : []) {
      if (!x || typeof x !== "object" || x.shipmentId === null || x.shipmentId === undefined) continue;
      const id = String(x.shipmentId);
      if (isDone(x)) { if (!firstDone.has(id)) firstDone.set(id, { date: r.date, qty: num(x.requested) }); }
      else lastPending.set(id, r.date);
    }
  }
  const out = new Map<string, number>();
  for (const [id, d] of firstDone) {
    const pend = lastPending.get(id);
    if ((pend !== undefined && pend < d.date) || d.date > firstDate) out.set(d.date, (out.get(d.date) ?? 0) + d.qty);
  }
  return out;
}

/**
 * 옵션 하나의 날짜별 판매·재고(개). 기록 없는 날과 판매중지 0 은 전날 재고 − 전날 판매(0 아래로 안 내림).
 * 전날 판매를 모르면(판매 원장 마지막 날 뒤) 전날 재고를 그대로 잇는다
 */
export function optionSeries(days: readonly string[], records: readonly RgHistoryRow[], sold: ReadonlyMap<string, number> | undefined,
  salesThrough: string | null, arrivals: ReadonlyMap<string, number>): RgSeriesPoint[] {
  const byDate = new Map(records.map((r) => [r.date, r]));
  // 그래프 첫날 앞의 마지막 기록부터 추정을 잇는다
  const before = records.filter((r) => r.date < days[0]).sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  let prev: { stock: number | null; sold: number | null } | null = before ? { stock: before.sale_suspended && num(before.orderable) === 0 ? null : num(before.orderable), sold: null } : null;
  const out: RgSeriesPoint[] = [];
  for (const date of days) {
    const r = byDate.get(date);
    const s = salesThrough !== null && date <= salesThrough ? sold?.get(date) ?? 0 : null;
    const susp = !!r?.sale_suspended;
    const real = r && !(susp && num(r.orderable) === 0) ? num(r.orderable) : null;
    let stock: number | null = real;
    let est = false;
    if (stock === null && prev && prev.stock !== null) {
      stock = Math.max(0, prev.stock - Math.max(0, prev.sold ?? 0));
      est = true;
    }
    out.push({ date, sold: s, stock, est, susp, zero: real === 0 && !susp, arrived: arrivals.get(date) ?? 0 });
    prev = { stock, sold: s };
  }
  return out;
}

/**
 * 제품(품목) 하나의 날짜별 판매·재고(봉). 재고 = 옵션 재고 × 그 품목 낱개 수의 합(기록 또는 추정이 있는 옵션만),
 * 판매 = 품목으로 푼 판매 원장 전체(옵션에 못 붙인 판매 포함). susp 는 30일 판매가 있던 옵션의 판매중지만 센다
 * (오래 안 판 판매중지 등록이 매일 빨간 줄을 긋지 않게)
 */
export function productSeries(days: readonly string[], options: readonly { qty: number; live: boolean; series: readonly RgSeriesPoint[] }[],
  sold: ReadonlyMap<string, number> | undefined, salesThrough: string | null): RgSeriesPoint[] {
  return days.map((date, i) => {
    let stock: number | null = null;
    let est = false;
    let susp = false;
    let arrived = 0;
    for (const o of options) {
      const p = o.series[i];
      if (!p) continue;
      arrived += p.arrived * o.qty;
      if (o.live && p.susp) susp = true;
      if (p.stock === null) continue;
      stock = (stock ?? 0) + p.stock * o.qty;
      if (p.est) est = true;
    }
    const s = salesThrough !== null && date <= salesThrough ? sold?.get(date) ?? 0 : null;
    return { date, sold: s, stock, est, susp, zero: stock === 0 && !est && !susp, arrived };
  });
}

// ── 옵션 하나의 그래프 응답 ──

export interface RgChartInput {
  rows: readonly (RgHistoryRow & { product_name?: string | null; option_name?: string | null })[];
  map: readonly { vendor_item_id: number | string; qty: number; component?: string | null }[];
  sales: readonly RgSaleRow[];
  sales_through: string | null;
  partsOf: PartsOf;
}

export interface RgOptionChart {
  vendor_item_id: string;
  name: string;
  from: string;
  to: string;
  /** 판매 원장 마지막 날(이 뒤 판매는 모름) */
  sales_through: string | null;
  /** 옵션 단위(개) */
  option: RgSeriesPoint[];
  /** 제품 단위(봉): 같은 품목 옵션 전부 × 묶음 수. 1+1 처럼 품목이 둘인 옵션이면 null */
  product: { component: string; qty: number; options: number; series: RgSeriesPoint[] } | null;
  /** 같은 (품목, 묶음)에 판매 중인 옵션이 여럿이라 판매를 30일 판매 큰 쪽에 몰았는가 */
  ambiguous: boolean;
  /** 이 품목인데 맞는 옵션이 없어 옵션에 못 붙인 판매 상품(제품 단위 판매에는 들어 있음) */
  unmatched: { product: string; qty: number }[];
}

/** 옵션 하나의 상세 그래프. 원천에 그 옵션이 없으면 null */
export function buildRgOptionChart(input: RgChartInput, vendorItemId: string, from: string, to: string): RgOptionChart | null {
  const vid = String(vendorItemId);
  const byOpt = new Map<string, RgHistoryRow[]>();
  const names = new Map<string, string>();
  const sorted = [...input.rows].sort((a, b) => a.date.localeCompare(b.date));
  for (const r of sorted) {
    const id = String(r.vendor_item_id);
    byOpt.set(id, [...(byOpt.get(id) ?? []), r]);
    names.set(id, `${r.product_name ?? ""} / ${r.option_name ?? ""}`);
  }
  if (!byOpt.has(vid)) return null;
  const firstDate = sorted[0]?.date ?? from;
  const partsBy = new Map<string, { component: string; qty: number }[]>();
  for (const m of input.map) {
    const q = Number(m.qty);
    if (!(q > 0) || !m.component) continue;
    const id = String(m.vendor_item_id);
    partsBy.set(id, [...(partsBy.get(id) ?? []), { component: m.component, qty: q }]);
  }
  const options: RgOptionParts[] = [...byOpt].map(([id, rs]) => ({
    vendor_item_id: id, parts: partsBy.get(id) ?? [], sales_30d: rs.at(-1)?.sales_30d ?? null,
  }));
  const split = splitRgSales(input.sales, input.partsOf, options);
  const days = dateRange(from, to);
  const seriesOf = (id: string) => optionSeries(days, byOpt.get(id) ?? [], split.byOption.get(id), input.sales_through, rgArrivals(byOpt.get(id) ?? [], firstDate));
  const own = partsBy.get(vid) ?? [];
  let product: RgOptionChart["product"] = null;
  if (own.length === 1) {
    const ck = componentKey(own[0].component);
    const members = options.flatMap((o) => {
      const p = o.parts.find((x) => componentKey(x.component) === ck);
      return p ? [{ qty: p.qty, live: Number(o.sales_30d) > 0, series: seriesOf(o.vendor_item_id) }] : [];
    });
    product = { component: own[0].component, qty: own[0].qty, options: members.length, series: productSeries(days, members, split.byComponent.get(ck), input.sales_through) };
  }
  return {
    vendor_item_id: vid, name: names.get(vid) ?? vid, from, to, sales_through: input.sales_through,
    option: seriesOf(vid), product, ambiguous: split.ambiguous.includes(vid),
    unmatched: split.unmatched.filter((u) => own.some((p) => u.components.includes(componentKey(p.component)))).map((u) => ({ product: u.product, qty: u.qty })),
  };
}

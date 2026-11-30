// 자동 판매입력 카드의 「날짜별 매출 보고」 계산 (2026-11-30).
// 보관된 summary(볼트 sales_report.py summarize 와 같은 모양)를 그래프·표로 바꾼다. 화면은 그리기만 한다.
// node --test 가 이 파일을 그대로 불러 시험한다(scripts/tests/sales-entry-report.test.mjs). "@/..." 별칭 import 를 쓰지 않는다.

export interface ReportLine { name: string; qty: number; sum: number }
export interface ReportGroup { mall: string; qty: number; sum: number; lines: ReportLine[] }
export interface ReportSummary { total: number; groups: ReportGroup[] }

/** 배송비 줄 이름 머리(sales_report.py: 「배송비 (브랜드 금액)」) */
export const SHIPPING_PREFIX = "배송비 (";
export const isShippingLine = (name: string) => name.trim().startsWith(SHIPPING_PREFIX);

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** API 응답의 summary 를 믿지 않고 읽는다. 모양이 다르면 null(옛 보관분 = 「표 정보 없음」) */
export function parseSummary(v: unknown): ReportSummary | null {
  if (!isObj(v) || !isNum(v.total) || !Array.isArray(v.groups)) return null;
  const groups: ReportGroup[] = [];
  for (const g of v.groups) {
    if (!isObj(g) || typeof g.mall !== "string" || !isNum(g.qty) || !isNum(g.sum) || !Array.isArray(g.lines)) return null;
    const lines: ReportLine[] = [];
    for (const l of g.lines) {
      if (!isObj(l) || typeof l.name !== "string" || !isNum(l.qty) || !isNum(l.sum)) return null;
      lines.push({ name: l.name, qty: l.qty, sum: l.sum });
    }
    groups.push({ mall: g.mall, qty: g.qty, sum: g.sum, lines });
  }
  return { total: v.total, groups };
}

/** 표 맨 끝 총합계. 줄을 다시 세지 않는다: 금액은 summary.total, 수량은 판매몰 소계 합 */
export function reportTotals(s: ReportSummary): { qty: number; sum: number } {
  return { qty: s.groups.reduce((a, g) => a + g.qty, 0), sum: s.total };
}

export interface ProductPoint {
  /** 품목 전체 이름(그래프 축 키. 줄인 이름을 키로 쓰면 「…3개입」·「…4개입」이 겹친다) */
  name: string;
  revenue: number;
  qty: number;
  /** 이 품목이 팔린 판매몰(처음 나온 순서) */
  malls: string[];
}

/** 같은 품목 이름은 판매몰과 상관없이 합치고, 배송비 줄은 뺀다. 매출 큰 순, 같으면 이름 순. 0·마이너스도 남긴다(맨 뒤) */
export function productTotals(s: ReportSummary): ProductPoint[] {
  const map = new Map<string, ProductPoint>();
  for (const g of s.groups) {
    for (const l of g.lines) {
      const name = l.name.trim();
      if (!name || isShippingLine(name)) continue;
      const prev = map.get(name);
      if (prev) {
        map.set(name, {
          ...prev, revenue: prev.revenue + l.sum, qty: prev.qty + l.qty,
          malls: prev.malls.includes(g.mall) ? prev.malls : [...prev.malls, g.mall],
        });
      } else {
        map.set(name, { name, revenue: l.sum, qty: l.qty, malls: [g.mall] });
      }
    }
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue || a.name.localeCompare(b.name, "ko"));
}

export type Domain = [number, number];

/**
 * 매출 축·수량 축의 범위. 두 축의 0 이 같은 자리에 오게 마이너스 쪽 비율을 맞춘다
 * (쿠팡 로켓그로스 취소처럼 매출·수량이 같이 마이너스인 품목이 있으면 축마다 0 이 어긋난다).
 * pad 는 오른쪽(양수 끝) 여유 비율. 양쪽에 같은 배율을 곱해 비율은 그대로다.
 */
export function alignedDomains(points: readonly ProductPoint[], pad = 1.05): { revenue: Domain; qty: Domain } {
  const span = (vals: number[]) => ({ lo: Math.min(0, ...vals), hi: Math.max(0, ...vals) });
  const r = span(points.map((p) => p.revenue));
  const q = span(points.map((p) => p.qty));
  const all = [r, q];
  // 양수가 하나도 없는데 마이너스가 있는 축이 있으면 둘 다 0 을 오른쪽 끝에 둔다
  if (all.some((x) => x.hi === 0 && x.lo < 0)) {
    const neg = (x: { lo: number }): Domain => [x.lo < 0 ? x.lo * pad : -1, 0];
    return { revenue: neg(r), qty: neg(q) };
  }
  // 마이너스 길이 / 플러스 길이 중 큰 쪽에 맞춘다
  const ratio = Math.max(0, ...all.filter((x) => x.hi > 0).map((x) => -x.lo / x.hi));
  const fit = (x: { hi: number }): Domain => {
    if (x.hi === 0) return [ratio > 0 ? -ratio : 0, 1];
    const hi = x.hi * pad;
    return [ratio > 0 ? -ratio * hi : 0, hi];
  };
  return { revenue: fit(r), qty: fit(q) };
}

/** 글자 폭 어림 단위(한글·전각 1, 그 밖 0.6) */
export function labelUnits(s: string): number {
  let w = 0;
  for (const ch of s) w += /[ㄱ-힝　-ヿ＀-￯]/.test(ch) ? 1 : 0.6;
  return w;
}

/**
 * 긴 품목 이름을 가운데를 줄여 축에 맞춘다. 품목을 가르는 말(「3개입」·「4개입」, 용량)이 끝에 오므로 뒤를 더 남긴다.
 * maxUnits 는 labelUnits 기준 최대 폭.
 */
export function shortLabel(name: string, maxUnits: number): string {
  if (labelUnits(name) <= maxUnits) return name;
  const chars = [...name];
  const budget = Math.max(2, maxUnits - 1); // 「…」 한 칸
  const headBudget = budget * 0.4;
  let head = "";
  let headW = 0;
  for (const ch of chars) {
    const w = labelUnits(ch);
    if (headW + w > headBudget) break;
    head += ch;
    headW += w;
  }
  let tail = "";
  let tailW = 0;
  for (let i = chars.length - 1; i >= [...head].length; i--) {
    const w = labelUnits(chars[i]);
    if (headW + tailW + w > budget) break;
    tail = chars[i] + tail;
    tailW += w;
  }
  return `${head.trimEnd()}…${tail.trimStart()}`;
}

/** 축 눈금: 0 을 꼭 넣고 1·2·5×10ⁿ 간격으로 범위 안만. 정수 축(integer)은 간격을 1 이상으로 */
export function axisTicks([lo, hi]: Domain, target = 4, integer = false): number[] {
  const range = Math.max(Math.abs(hi), Math.abs(lo));
  if (!(range > 0)) return [0];
  const raw = range / target;
  const mag = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  if (integer) step = Math.max(1, Math.round(step));
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v / step) * step || 0); // -0 이 「-0」으로 찍히지 않게
  return out;
}

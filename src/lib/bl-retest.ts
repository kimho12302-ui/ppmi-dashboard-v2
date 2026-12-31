// 밸런스랩 재검사율과 「검사 뒤 영양제」 계산 (2026-12-31). 순수 함수만 둔다(시험: scripts/tests/bl-retest.test.mjs).
//
// 정의(김호 2026-12-31): 재검사율 = 첫 검사 주문 뒤 180일 안에 다시 검사를 주문한 고객 비율. 목표 30%.
//   영양제 구매는 재구매가 아니라 검사의 결과라 여기 넣지 않고 건수로 따로 센다.
// 원천은 검사 주문 DB(다른 프로젝트)이고, 여기에는 「첫 주문 월 × 판매처 묶음」 사람 수만 들어온다.
import { addDays } from "./chart-math";

export const RETEST_TABLE = "bl_retest_cohort";
export const RETEST_SOURCE = "bl-retest-cohort";
export const RETEST_TARGET_PCT = 30;
/** 이보다 적은 코호트는 비율을 적지 않는다(건수만) */
export const MIN_COHORT = 30;
export const WINDOWS = [30, 90, 180] as const;
export type RetestWindow = (typeof WINDOWS)[number];
export type SellerGroup = "smartstore" | "gonggu";

export interface RetestRow {
  cohort_month: string;
  seller_group: SellerGroup;
  customers: number;
  retest_30: number;
  retest_90: number;
  retest_180: number;
  retest_30_ex14: number;
  retest_90_ex14: number;
  retest_180_ex14: number;
  as_of: string;
}

const COUNT_KEYS = ["customers", "retest_30", "retest_90", "retest_180", "retest_30_ex14", "retest_90_ex14", "retest_180_ex14"] as const;
export const RETEST_COLUMNS = ["cohort_month", "seller_group", ...COUNT_KEYS, "as_of"] as const;
const MAX_ROWS = 200;

export const isYmd = (v: unknown): v is string => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const t = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
};

export type RetestCheck = { ok: true; rows: RetestRow[] } | { ok: false; error: string; details: string[] };

/** 적재 검사. 모르는 칸이 하나라도 있으면 통째로 거절한다(번호·이름 칸이 실수로 실려 오는 것을 여기서 막음). 오류 글에 값은 적지 않는다. */
export function validateRetestRows(input: unknown, today: string): RetestCheck {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: "rows 가 비었습니다", details: [] };
  if (input.length > MAX_ROWS) return { ok: false, error: `rows 가 ${MAX_ROWS}줄을 넘습니다`, details: [] };
  const allowed = new Set<string>(RETEST_COLUMNS);
  const details: string[] = [];
  const seen = new Set<string>();
  const asOf = new Set<string>();
  const rows: RetestRow[] = [];
  input.forEach((raw, i) => {
    const bad = (why: string) => { details.push(`${i + 1}번째 줄: ${why}`); };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("줄 모양이 아님");
    const r = raw as Record<string, unknown>;
    if (Object.keys(r).some((k) => !allowed.has(k))) return bad("받지 않는 칸이 있음");
    if (!isYmd(r.cohort_month) || !r.cohort_month.endsWith("-01")) return bad("cohort_month 는 그 달 1일이어야 함");
    if (r.seller_group !== "smartstore" && r.seller_group !== "gonggu") return bad("seller_group 은 smartstore 또는 gonggu");
    if (!isYmd(r.as_of) || r.as_of > today) return bad("as_of 는 오늘까지의 날짜여야 함");
    if (r.cohort_month > r.as_of) return bad("cohort_month 가 as_of 보다 뒤");
    if (COUNT_KEYS.some((k) => !Number.isInteger(r[k]) || (r[k] as number) < 0)) return bad("사람 수는 0 이상 정수여야 함");
    const n = r as unknown as RetestRow;
    if (!(n.retest_30 <= n.retest_90 && n.retest_90 <= n.retest_180 && n.retest_180 <= n.customers)) return bad("30일 ≤ 90일 ≤ 180일 ≤ 고객 수가 아님");
    if (!(n.retest_30_ex14 <= n.retest_90_ex14 && n.retest_90_ex14 <= n.retest_180_ex14)
      || WINDOWS.some((w) => n[`retest_${w}_ex14`] > n[`retest_${w}`])) return bad("14일 제외 값이 맞지 않음");
    const key = `${n.cohort_month}|${n.seller_group}`;
    if (seen.has(key)) return bad("같은 달·판매처가 두 번 있음");
    seen.add(key);
    asOf.add(n.as_of);
    rows.push(n);
  });
  if (asOf.size > 1) details.push("as_of 가 줄마다 다름");
  // 표 전체를 바꾸는 요청이라, 한쪽 판매처가 통째로 빠지면 잘린 것으로 보고 거절한다
  if (!details.length && new Set(rows.map((r) => r.seller_group)).size < 2) details.push("스마트스토어와 공구 줄이 모두 있어야 함");
  if (details.length) return { ok: false, error: "검사에서 걸린 줄이 있어 아무것도 저장하지 않았습니다", details: details.slice(0, 20) };
  return { ok: true, rows };
}

/** 그 달 마지막 날에 처음 주문한 고객까지 days 일을 다 지켜본 날 */
export function settledOn(cohortMonth: string, days: number): string {
  const [y, m] = cohortMonth.split("-").map(Number);
  const monthEnd = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  return addDays(monthEnd, days);
}
export const isSettled = (cohortMonth: string, days: number, asOf: string): boolean => asOf >= settledOn(cohortMonth, days);

/** 윌슨 95% 구간(%). 고객이 적을 때 실제 비율이 있을 수 있는 범위 */
export function wilson(k: number, n: number): { low: number; high: number } | null {
  if (n <= 0) return null;
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { low: Math.max(0, mid - half) * 100, high: Math.min(1, mid + half) * 100 };
}

export type GroupKey = "all" | SellerGroup;
const inGroup = (rows: readonly RetestRow[], g: GroupKey) => (g === "all" ? rows : rows.filter((r) => r.seller_group === g));
const add = (rows: readonly RetestRow[], k: (typeof COUNT_KEYS)[number]) => rows.reduce((s, r) => s + r[k], 0);

export type Verdict = "reached" | "missed" | "pending";
export interface RetestHeadline {
  customers: number;
  retested: number;
  retestedEx14: number;
  rate: number | null;
  rateEx14: number | null;
  range: { low: number; high: number } | null;
  /** 목표와 견준 판단. 범위가 목표를 걸치면 pending */
  verdict: Verdict | null;
  from: string | null;
  to: string | null;
}

/** 180일 관찰이 끝난 코호트를 모두 더해 한 번 나눈다(월별 비율의 평균이 아니다) */
export function headline(rows: readonly RetestRow[], group: GroupKey): RetestHeadline {
  const done = inGroup(rows, group).filter((r) => isSettled(r.cohort_month, 180, r.as_of));
  const customers = add(done, "customers"), retested = add(done, "retest_180"), retestedEx14 = add(done, "retest_180_ex14");
  const months = done.map((r) => r.cohort_month).sort();
  const range = wilson(retested, customers);
  const verdict: Verdict | null = !range ? null : range.high < RETEST_TARGET_PCT ? "missed" : range.low >= RETEST_TARGET_PCT ? "reached" : "pending";
  return {
    customers, retested, retestedEx14,
    rate: customers > 0 ? (retested / customers) * 100 : null,
    rateEx14: customers > 0 ? (retestedEx14 / customers) * 100 : null,
    range, verdict, from: months[0] ?? null, to: months[months.length - 1] ?? null,
  };
}

export interface CohortCell { count: number; settled: boolean; rate: number | null; small: boolean }
export interface CohortLine { month: string; customers: number; cells: Record<RetestWindow, CohortCell>; settledOn: string; settled: boolean }

/** 첫 주문 월별 표. 최근 달이 위 */
export function cohortLines(rows: readonly RetestRow[], group: GroupKey): CohortLine[] {
  const byMonth = new Map<string, RetestRow[]>();
  for (const r of inGroup(rows, group)) byMonth.set(r.cohort_month, [...(byMonth.get(r.cohort_month) ?? []), r]);
  return Array.from(byMonth).sort(([a], [b]) => (a < b ? 1 : -1)).map(([month, list]) => {
    const customers = add(list, "customers");
    const asOf = list[0].as_of;
    const cell = (w: RetestWindow): CohortCell => {
      const count = add(list, `retest_${w}`);
      const settled = isSettled(month, w, asOf);
      const small = customers < MIN_COHORT;
      return { count, settled, small, rate: settled && !small ? (count / customers) * 100 : null };
    };
    return { month, customers, cells: { 30: cell(30), 90: cell(90), 180: cell(180) }, settledOn: settledOn(month, 180), settled: isSettled(month, 180, asOf) };
  });
}

// ── 검사 뒤 영양제 ──────────────────────────────────────────

/** 스마트스토어 자체 판매 한 줄을 구성표로 푼 것. exam·supplement = 그 줄에 든 검사·영양제 품목 수량 */
export interface SupplementLine { date: string; saleQuantity: number; exam: number; supplement: number }
export interface SupplementCounts { single: number; bundle: number; exam: number }

/** 영양제만 판 수량, 검사와 묶어 판 묶음 수, 검사 수량. 묶음은 같이 산 것이라 「검사 뒤에 산 것」과 합치지 않는다 */
export function countSupplements(lines: readonly SupplementLine[], from: string, to: string): SupplementCounts {
  const out: SupplementCounts = { single: 0, bundle: 0, exam: 0 };
  for (const l of lines) {
    if (l.date < from || l.date > to) continue;
    out.exam += l.exam;
    if (l.supplement !== 0) {
      if (l.exam !== 0) out.bundle += l.saleQuantity;
      else out.single += l.supplement;
    }
  }
  return out;
}

export interface BlRetestResponse {
  rows: RetestRow[];
  /** 표가 없거나 관리자 키가 없어 못 읽을 때 화면에 적는 이유 */
  setup: string | null;
  /** 조회가 실패한 쪽 */
  failed: { cohorts: boolean; supplement: boolean };
  supplement: { through: string; months3: SupplementCounts & { from: string }; year1: SupplementCounts & { from: string } } | null;
}

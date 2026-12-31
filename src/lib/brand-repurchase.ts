// 사입 재구매율·아이언펫 재검사율 계산 (2026-12-31). 순수 함수만 둔다(시험: scripts/tests/brand-repurchase.test.mjs).
//
// 정의(김호 2026-12-31): 사입 = 첫 주문 뒤 90일 안에 사입 상품을 다시 산 고객 비율. 아이언펫 = 첫 검사 뒤 180일 안에 다시 검사한 고객 비율(목표 30%).
// 밸런스랩(bl-retest.ts)과 다른 점: 원천인 판매입력 엑셀에 빠진 구간이 있다. 그래서 N일 관찰이 끝났는지를 날짜로 짐작하지 않고,
//   수집기가 센 eligible_N(첫 주문일부터 N일째까지 기록이 이어진 고객 수)을 분모로 쓴다. 분모가 기간마다 다르다.
import { MIN_COHORT, isSettled, isYmd, settledOn, wilson, type Verdict } from "./bl-retest";

export const REPURCHASE_TABLE = "brand_repurchase_cohort";
export const REPURCHASE_SOURCE = "brand-repurchase-cohort";
export const REPURCHASE_WINDOWS = [30, 60, 90, 180] as const;
export type RepurchaseWindow = (typeof REPURCHASE_WINDOWS)[number];
export type RepurchaseBrand = "saip" | "ironpet";
export type RepurchaseChannel = "smartstore" | "cafe24" | "all";

export interface RepurchaseSpec {
  /** 큰 숫자에 쓰는 기간(일) */
  main: RepurchaseWindow;
  /** 표에 보이는 기간 */
  windows: readonly RepurchaseWindow[];
  /** 적재 때 받는 channel 값 */
  channels: readonly RepurchaseChannel[];
  target: number | null;
}
export const REPURCHASE_SPEC: Record<RepurchaseBrand, RepurchaseSpec> = {
  saip: { main: 90, windows: [30, 60, 90], channels: ["smartstore", "cafe24"], target: null },
  ironpet: { main: 180, windows: [30, 90, 180], channels: ["all"], target: 30 },
};
export const isRepurchaseBrand = (v: unknown): v is RepurchaseBrand => v === "saip" || v === "ironpet";

export type RepurchaseRow = {
  brand: RepurchaseBrand;
  cohort_month: string;
  channel: RepurchaseChannel;
  customers: number;
  as_of: string;
} & Record<`eligible_${RepurchaseWindow}` | `repeat_${RepurchaseWindow}`, number>;

const COUNT_KEYS = ["customers", ...REPURCHASE_WINDOWS.flatMap((w) => [`eligible_${w}`, `repeat_${w}`] as const)] as const;
export const REPURCHASE_COLUMNS = ["brand", "cohort_month", "channel", ...COUNT_KEYS, "as_of"] as const;
/** 관찰이 끝난 고객이 이보다 적으면 큰 숫자에 비율을 적지 않는다(1명이 20%를 넘게 움직임) */
const MIN_HEADLINE = 5;
const MAX_ROWS = 300;

export type RepurchaseCheck = { ok: true; rows: RepurchaseRow[] } | { ok: false; error: string; details: string[] };

/** 적재 검사. 모르는 칸이 하나라도 있으면 통째로 거절한다(번호·이름 칸이 실려 오는 것을 막음). 오류 글에 값은 적지 않는다. */
export function validateRepurchaseRows(input: unknown, today: string): RepurchaseCheck {
  if (!Array.isArray(input) || input.length === 0) return { ok: false, error: "rows 가 비었습니다", details: [] };
  if (input.length > MAX_ROWS) return { ok: false, error: `rows 가 ${MAX_ROWS}줄을 넘습니다`, details: [] };
  const allowed = new Set<string>(REPURCHASE_COLUMNS);
  const details: string[] = [];
  const seen = new Set<string>();
  const rows: RepurchaseRow[] = [];
  input.forEach((raw, i) => {
    const bad = (why: string) => { details.push(`${i + 1}번째 줄: ${why}`); };
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return bad("줄 모양이 아님");
    const r = raw as Record<string, unknown>;
    if (Object.keys(r).some((k) => !allowed.has(k))) return bad("받지 않는 칸이 있음");
    if (!isRepurchaseBrand(r.brand)) return bad("brand 는 saip 또는 ironpet");
    if (!REPURCHASE_SPEC[r.brand].channels.includes(r.channel as RepurchaseChannel)) return bad("이 브랜드에서 받지 않는 channel");
    if (!isYmd(r.cohort_month) || !r.cohort_month.endsWith("-01")) return bad("cohort_month 는 그 달 1일이어야 함");
    if (!isYmd(r.as_of) || r.as_of > today) return bad("as_of 는 오늘까지의 날짜여야 함");
    if (r.cohort_month > r.as_of) return bad("cohort_month 가 as_of 보다 뒤");
    if (COUNT_KEYS.some((k) => !Number.isInteger(r[k]) || (r[k] as number) < 0)) return bad("사람 수는 0 이상 정수여야 함");
    const n = r as unknown as RepurchaseRow;
    // 기간이 길수록 관찰이 끝난 고객은 줄기만 한다. 다시 산 고객은 분모가 줄어 함께 줄 수 있어 서로 견주지 않는다
    if (!(n.eligible_180 <= n.eligible_90 && n.eligible_90 <= n.eligible_60 && n.eligible_60 <= n.eligible_30 && n.eligible_30 <= n.customers)) return bad("180일 ≤ 90일 ≤ 60일 ≤ 30일 관찰 고객 ≤ 고객 수가 아님");
    if (REPURCHASE_WINDOWS.some((w) => n[`repeat_${w}`] > n[`eligible_${w}`])) return bad("다시 산 고객이 관찰이 끝난 고객보다 많음");
    const key = `${n.brand}|${n.cohort_month}|${n.channel}`;
    if (seen.has(key)) return bad("같은 브랜드·달·판매처가 두 번 있음");
    seen.add(key);
    rows.push(n);
  });
  if (new Set(rows.map((r) => r.as_of)).size > 1) details.push("as_of 가 줄마다 다름");
  // 표 전체를 바꾸는 요청이라, 한 브랜드나 사입 스마트스토어가 통째로 빠지면 잘린 것으로 보고 거절한다
  if (!details.length && !(rows.some((r) => r.brand === "ironpet") && rows.some((r) => r.brand === "saip" && r.channel === "smartstore"))) {
    details.push("사입 스마트스토어와 아이언펫 줄이 모두 있어야 함");
  }
  if (details.length) return { ok: false, error: "검사에서 걸린 줄이 있어 아무것도 저장하지 않았습니다", details: details.slice(0, 20) };
  return { ok: true, rows };
}

const sum = (rows: readonly RepurchaseRow[], k: (typeof COUNT_KEYS)[number]) => rows.reduce((s, r) => s + r[k], 0);
const inChannel = (rows: readonly RepurchaseRow[], c: RepurchaseChannel) => (c === "all" ? rows : rows.filter((r) => r.channel === c));

export interface RepurchaseHeadline {
  eligible: number;
  repeat: number;
  rate: number | null;
  range: { low: number; high: number } | null;
  verdict: Verdict | null;
  from: string | null;
  to: string | null;
}

/** 관찰이 끝난 고객을 모두 더해 한 번 나눈다(월별 비율의 평균이 아니다). rows 는 한 브랜드의 줄 */
export function repurchaseHeadline(rows: readonly RepurchaseRow[], channel: RepurchaseChannel, spec: RepurchaseSpec): RepurchaseHeadline {
  const used = inChannel(rows, channel).filter((r) => r[`eligible_${spec.main}`] > 0);
  const eligible = sum(used, `eligible_${spec.main}`), repeat = sum(used, `repeat_${spec.main}`);
  const months = used.map((r) => r.cohort_month).sort();
  const enough = eligible >= MIN_HEADLINE;
  const range = enough ? wilson(repeat, eligible) : null;
  const verdict: Verdict | null = !range || spec.target === null ? null : range.high < spec.target ? "missed" : range.low >= spec.target ? "reached" : "pending";
  return { eligible, repeat, rate: enough ? (repeat / eligible) * 100 : null, range, verdict, from: months[0] ?? null, to: months[months.length - 1] ?? null };
}

/** done = 모두 관찰 끝, watching = 아직 지켜보는 중, gap = 날짜는 지났지만 기록이 빠져 못 본 고객이 있음 */
export type CellState = "done" | "watching" | "gap";
export interface RepurchaseCell { eligible: number; repeat: number; rate: number | null; small: boolean; state: CellState }
export interface RepurchaseLine { month: string; customers: number; cells: Partial<Record<RepurchaseWindow, RepurchaseCell>>; settledOn: string }

/** 첫 주문 월별 표. 최근 달이 위 */
export function repurchaseLines(rows: readonly RepurchaseRow[], channel: RepurchaseChannel, spec: RepurchaseSpec): RepurchaseLine[] {
  const byMonth = new Map<string, RepurchaseRow[]>();
  for (const r of inChannel(rows, channel)) byMonth.set(r.cohort_month, [...(byMonth.get(r.cohort_month) ?? []), r]);
  return Array.from(byMonth).sort(([a], [b]) => (a < b ? 1 : -1)).map(([month, list]) => {
    const customers = sum(list, "customers");
    const cells: RepurchaseLine["cells"] = {};
    for (const w of spec.windows) {
      const eligible = sum(list, `eligible_${w}`), repeat = sum(list, `repeat_${w}`);
      const small = eligible < MIN_COHORT;
      const state: CellState = eligible === customers ? "done" : isSettled(month, w, list[0].as_of) ? "gap" : "watching";
      cells[w] = { eligible, repeat, small, state, rate: small ? null : (repeat / eligible) * 100 };
    }
    return { month, customers, cells, settledOn: settledOn(month, spec.main) };
  });
}

export interface BrandRepurchaseResponse {
  rows: RepurchaseRow[];
  /** 표가 없거나 관리자 키가 없어 못 읽을 때 화면에 적는 이유 */
  setup: string | null;
}

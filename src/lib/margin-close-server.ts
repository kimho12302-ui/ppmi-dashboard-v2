// 월 확정 마진 읽기·쓰기 (2026-12-31). 표는 pnl_ledger·pnl_close(관리자 키만). 정의는 src/lib/margin-close.ts.
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { expandBrands } from "@/lib/brand-groups";
import { setupWhy } from "@/lib/cohort-store";
import { KEY_MISSING_MESSAGE } from "@/lib/review-cs-core";
import { MARGIN_BRANDS, MARGIN_TABLE, type MarginBrand } from "@/lib/margin";
import { CLOSE_TABLE, LEDGER_TABLE, closeNote, fromLedger, toLedger, type MarginClose, type MarginCloseResponse } from "@/lib/margin-close";

const SETUP = "확정 마진을 담을 표(pnl_ledger·pnl_close)를 찾지 못했습니다";
const scopeOf = (brand: string) => `brand:${brand}`;
const LEDGER_KEY = "period_type,period_start,brand,sub_brand,channel,item,basis,cost_set";
const nextMonth = (month: string) => { const [y, m] = month.split("-").map(Number); return new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10); };

/** 한 달·한 브랜드씩 원장을 먼저 쓰고 마감 줄을 나중에 쓴다. 중간에 멈추면 화면에는 마감 전으로 남는다 */
export async function ingestMarginClose(rows: readonly MarginClose[]): Promise<{ status: number; body: Record<string, unknown> }> {
  const db = getSupabaseAdmin();
  if (!db) return { status: 503, body: { ok: false, error: KEY_MISSING_MESSAGE } };
  const done: string[] = [];
  for (const c of rows) {
    const start = `${c.month}-01`, scope = scopeOf(c.brand), ledger = toLedger(c), now = new Date().toISOString();
    const fail = (error: { code?: string; message: string }) => {
      const why = setupWhy({ setupMessage: SETUP }, error);
      if (!why) console.error("[margin-close 넣기]", error.code, error.message);
      return { status: why ? 503 : 500, body: { ok: false, error: why ?? "저장 실패", done } };
    };
    const { data: daily, error: dailyErr } = await db.from(MARGIN_TABLE).select("profit").eq("brand", c.brand).gte("date", start).lt("date", nextMonth(c.month));
    if (dailyErr) return fail(dailyErr);
    // 다시 마감할 때 쓰는 도중의 값이 「확정」으로 보이지 않게 먼저 연다
    const { error: openErr } = await db.from(CLOSE_TABLE).upsert({ month: c.month, scope, status: "open" }, { onConflict: "month,scope" });
    if (openErr) return fail(openErr);
    const { error: upErr } = await db.from(LEDGER_TABLE).upsert(ledger.map((l) => ({ ...l, computed_at: now })), { onConflict: LEDGER_KEY });
    if (upErr) return fail(upErr);
    // 이번에 null 이 된 항목의 옛 줄을 지운다(남으면 합이 틀어진다)
    const { error: delErr } = await db.from(LEDGER_TABLE).delete()
      .match({ period_type: "month", period_start: start, brand: c.brand, sub_brand: "", channel: "", basis: "actual", cost_set: "default" })
      .not("item", "in", `(${ledger.map((l) => l.item).join(",")})`);
    if (delErr) return fail(delErr);
    const { error: closeErr } = await db.from(CLOSE_TABLE).upsert({
      month: c.month, scope, status: "closed", estimate_total: daily?.length ? daily.reduce((s, r) => s + Number(r.profit), 0) : null,
      actual_total: c.profit, closed_at: now, closed_by: "margin-close", note: closeNote(c),
    }, { onConflict: "month,scope" });
    if (closeErr) return fail(closeErr);
    done.push(`${c.month} ${c.brand}`);
  }
  return { status: 200, body: { ok: true, closed: done } };
}

export async function loadMarginClose(brand: string, year: string): Promise<MarginCloseResponse> {
  const res = (closed: MarginCloseResponse["closed"], setup: string | null): MarginCloseResponse => ({ brand, year, closed, setup });
  const db = getSupabaseAdmin();
  if (!db) return res([], KEY_MISSING_MESSAGE);
  const want = (brand === "all" ? [...MARGIN_BRANDS] : expandBrands(brand)) as string[];
  const [closes, ledger] = await Promise.all([
    db.from(CLOSE_TABLE).select("month,scope,actual_total,closed_at,note").eq("status", "closed").gte("month", `${year}-01`).lte("month", `${year}-12`).in("scope", want.map(scopeOf)),
    db.from(LEDGER_TABLE).select("period_start,brand,item,amount_excl_vat").match({ period_type: "month", basis: "actual", sub_brand: "", channel: "", cost_set: "default" })
      .gte("period_start", `${year}-01-01`).lte("period_start", `${year}-12-01`).in("brand", want),
  ]);
  for (const error of [closes.error, ledger.error]) {
    if (!error) continue;
    const why = setupWhy({ setupMessage: SETUP }, error);
    if (why) return res([], why);
    throw new Error(`확정 마진 조회 실패: ${error.message}`);
  }
  return res((closes.data ?? []).map((c) => {
    const b = String(c.scope).slice("brand:".length) as MarginBrand;
    const mine = (ledger.data ?? []).filter((l) => l.brand === b && String(l.period_start).slice(0, 7) === c.month);
    return { month: c.month, brand: b, actual: fromLedger(mine, Number(c.actual_total)), closedAt: c.closed_at, note: c.note };
  }), null);
}

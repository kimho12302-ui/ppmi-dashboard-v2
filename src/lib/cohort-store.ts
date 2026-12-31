// 재구매·재검사 집계 표 공통 읽기·쓰기 (2026-12-31). 쓰는 표: bl_retest_cohort, brand_repurchase_cohort.
// ★ 관리자 키로만 읽고 쓴다. 고객 단위 값은 받지 않는다(각 validate 함수가 막음).
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isMissingTable } from "@/lib/bl-pnl";
import { KEY_MISSING_MESSAGE, WRONG_KEY_MESSAGE, isPermissionDenied } from "@/lib/review-cs-core";

export interface CohortTable {
  table: string;
  /** sync_heartbeat 에 남기는 이름 */
  source: string;
  /** 기본 키 칸 */
  keys: readonly string[];
  columns: readonly string[];
  setupMessage: string;
}

export function setupWhy(t: Pick<CohortTable, "setupMessage">, error: { code?: string; message: string }): string | null {
  if (isMissingTable(error)) return t.setupMessage;
  if (isPermissionDenied(error)) return WRONG_KEY_MESSAGE;
  return null;
}

/** 한 요청 = 표 전체. 모든 줄에 같은 computed_at 을 달아 넣고, 이번에 안 온 키의 줄만 지운다(지우기가 실패해도 읽는 쪽은 최신 묶음만 본다).
 *  시각으로 지우지 않는다. 요청 둘이 겹치면 서로의 줄을 지워 표가 빌 수 있다. */
export async function ingestCohort<R extends { as_of: string }>(t: CohortTable, rows: readonly R[]): Promise<{ status: number; body: Record<string, unknown> }> {
  const db = getSupabaseAdmin();
  if (!db) return { status: 503, body: { ok: false, error: KEY_MISSING_MESSAGE } };
  const computedAt = new Date().toISOString();
  const { error } = await db.from(t.table).upsert(rows.map((r) => ({ ...r, computed_at: computedAt })), { onConflict: t.keys.join(",") });
  if (error) {
    const why = setupWhy(t, error);
    if (!why) console.error(`[${t.source} 넣기]`, error.code, error.message);
    return { status: why ? 503 : 500, body: { ok: false, error: why ?? "저장 실패" } };
  }
  const keyOf = (r: object) => t.keys.map((k) => String((r as Record<string, unknown>)[k])).join("|");
  const keep = new Set(rows.map(keyOf));
  const { data, error: listErr } = await db.from(t.table).select(t.keys.join(",")).limit(1000);
  if (listErr) console.error(`[${t.source} 옛 줄 찾기]`, listErr.code, listErr.message);
  for (const s of (data ?? []) as unknown as Record<string, string>[]) {
    if (keep.has(keyOf(s))) continue;
    const { error: cleanErr } = await db.from(t.table).delete().match(Object.fromEntries(t.keys.map((k) => [k, s[k]])));
    if (cleanErr) console.error(`[${t.source} 옛 줄 지우기]`, cleanErr.code, cleanErr.message);
  }
  const { error: hbErr } = await db.from("sync_heartbeat").upsert({
    source: t.source, last_run: computedAt, last_success: computedAt, ok: true, rows_written: rows.length, latest_data_date: rows[0].as_of, note: null,
  }, { onConflict: "source" });
  if (hbErr) console.error(`[${t.source} 심박]`, hbErr.code, hbErr.message);
  return { status: 200, body: { ok: true, table: t.table, written: rows.length, as_of: rows[0].as_of } };
}

/** 가장 늦은 적재 묶음의 줄만 */
export async function readCohort<R>(t: CohortTable): Promise<{ rows: R[]; setup: string | null }> {
  const db = getSupabaseAdmin();
  if (!db) return { rows: [], setup: KEY_MISSING_MESSAGE };
  const { data, error } = await db.from(t.table).select([...t.columns, "computed_at"].join(",")).order("computed_at", { ascending: false }).limit(1000);
  if (error) {
    const why = setupWhy(t, error);
    if (why) return { rows: [], setup: why };
    throw new Error(`${t.table} 조회 실패: ${error.message}`);
  }
  const all = (data ?? []) as unknown as (R & { computed_at: string })[];
  if (!all.length) return { rows: [], setup: t.setupMessage };
  return { rows: all.filter((r) => r.computed_at === all[0].computed_at), setup: null };
}

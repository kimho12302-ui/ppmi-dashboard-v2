// 날짜 × 브랜드 이익 표 읽기·쓰기 (2026-12-31). 정의와 합산은 src/lib/margin.ts.
// ★ 재구매 집계(cohort-store)와 달리 한 요청이 표 전체가 아니다. (date, brand) 로 덮어쓰고 이번에 안 온 줄은 그대로 둔다.
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { supabase } from "@/lib/supabase";
import { fetchAll } from "@/lib/db";
import { expandBrands } from "@/lib/brand-groups";
import { fetchSalesThrough } from "@/lib/sales-through";
import { setupWhy } from "@/lib/cohort-store";
import { KEY_MISSING_MESSAGE } from "@/lib/review-cs-core";
import { MARGIN_COLUMNS, MARGIN_SOURCE, MARGIN_TABLE, buildMargin, type Activity, type MarginResponse, type MarginRow } from "@/lib/margin";

const SETUP = "이익 표가 아직 없습니다. docs/sql/2027-01-margin-daily.sql 실행과 첫 적재가 필요합니다";

export async function ingestMargin(rows: readonly MarginRow[]): Promise<{ status: number; body: Record<string, unknown> }> {
  const db = getSupabaseAdmin();
  if (!db) return { status: 503, body: { ok: false, error: KEY_MISSING_MESSAGE } };
  const computedAt = new Date().toISOString();
  const { error } = await db.from(MARGIN_TABLE).upsert(rows.map((r) => ({ ...r, computed_at: computedAt })), { onConflict: "date,brand" });
  if (error) {
    const why = setupWhy({ setupMessage: SETUP }, error);
    if (!why) console.error("[margin-daily 넣기]", error.code, error.message);
    return { status: why ? 503 : 500, body: { ok: false, error: why ?? "저장 실패" } };
  }
  // 심박의 자료 날짜는 표에서 가장 늦은 날. 지난달만 다시 보낸 요청이 날짜를 뒤로 돌리지 않게 한다
  const { data: last } = await db.from(MARGIN_TABLE).select("date").order("date", { ascending: false }).limit(1);
  const latest = (last?.[0]?.date as string | undefined) ?? rows.map((r) => r.date).sort().pop();
  const { error: hbErr } = await db.from("sync_heartbeat").upsert({
    source: MARGIN_SOURCE, last_run: computedAt, last_success: computedAt, ok: true, rows_written: rows.length, latest_data_date: latest, note: null,
  }, { onConflict: "source" });
  if (hbErr) console.error("[margin-daily 심박]", hbErr.code, hbErr.message);
  return { status: 200, body: { ok: true, table: MARGIN_TABLE, written: rows.length, latest } };
}

export async function loadMargin(brand: string, from: string, to: string): Promise<MarginResponse> {
  const empty = (setup: string): MarginResponse => ({ brand, from, to, ...buildMargin([], []), setup });
  const db = getSupabaseAdmin();
  if (!db) return empty(KEY_MISSING_MESSAGE);
  const { data: first, error } = await db.from(MARGIN_TABLE).select("date").limit(1);
  if (error) {
    const why = setupWhy({ setupMessage: SETUP }, error);
    if (why) return empty(why);
    throw new Error(`${MARGIN_TABLE} 조회 실패: ${error.message}`);
  }
  if (!first?.length) return empty(SETUP);

  const only = brand === "all" ? null : expandBrands(brand);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const scope = (q: any) => (only ? q.in("brand", only) : q.neq("brand", "all"));
  const through = await fetchSalesThrough(brand);
  const [rows, sales, ads] = await Promise.all([
    fetchAll<MarginRow>(scope(db.from(MARGIN_TABLE).select(MARGIN_COLUMNS.join(",")).gte("date", from).lte("date", to)).order("date").order("brand"), null),
    fetchAll<Activity & { revenue: number }>(scope(supabase.from("daily_sales").select("date,brand,revenue").gte("date", from).lte("date", to).neq("channel", "total").not("channel", "like", "공구%"))),
    fetchAll<Activity & { channel: string; spend: number }>(scope(supabase.from("daily_ad_spend").select("date,brand,channel,spend").gte("date", from).lte("date", to).not("channel", "like", "ga4_%"))),
  ]);
  // 판매 원장이 아직 안 들어온 날은 「빠진 날」로 세지 않는다(그 안내는 매출 카드가 한다)
  const activity = [...sales.filter((r) => Number(r.revenue) !== 0), ...ads.filter((r) => Number(r.spend) !== 0)]
    .filter((r) => !!through && r.date <= through);
  return { brand, from, to, ...buildMargin(rows, activity), setup: null };
}

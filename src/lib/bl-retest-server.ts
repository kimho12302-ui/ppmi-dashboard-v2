// 밸런스랩 재검사 집계 표 읽기·쓰기와 영양제 판매 수 (2026-12-31). 계산은 src/lib/bl-retest.ts.
// ★ bl_retest_cohort 는 관리자 키로만 읽고 쓴다. 고객 단위 값은 받지도 않는다(validateRetestRows).
import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { supabase } from "@/lib/supabase";
import { fetchAll } from "@/lib/db";
import { classifyPnlProduct, isMissingTable, isRevenueOnlyProduct } from "@/lib/bl-pnl";
import { KEY_MISSING_MESSAGE, WRONG_KEY_MESSAGE, isPermissionDenied } from "@/lib/review-cs-core";
import { expandSales } from "@/lib/product-components";
import { loadComponentIndex } from "@/lib/product-components-server";
import { isGonggu } from "@/lib/gonggu";
import { fetchSalesThrough } from "@/lib/sales-through";
import { addDays } from "@/lib/chart-math";
import {
  RETEST_COLUMNS, RETEST_SOURCE, RETEST_TABLE, countSupplements,
  type BlRetestResponse, type RetestRow, type SupplementLine,
} from "@/lib/bl-retest";

const SETUP_MESSAGE = "집계 표가 아직 없습니다. docs/sql/2027-01-bl-retest-cohort.sql 실행과 첫 적재가 필요합니다";

function setupWhy(error: { code?: string; message: string }): string | null {
  if (isMissingTable(error)) return SETUP_MESSAGE;
  if (isPermissionDenied(error)) return WRONG_KEY_MESSAGE;
  return null;
}

/** 한 요청 = 표 전체. 모든 줄에 같은 computed_at 을 달아 넣고, 이번에 안 온 달·판매처 줄만 지운다(지우기가 실패해도 읽는 쪽은 최신 묶음만 본다).
 *  시각으로 지우지 않는다. 요청 둘이 겹치면 서로의 줄을 지워 표가 빌 수 있다. */
export async function ingestRetest(rows: readonly RetestRow[]): Promise<{ status: number; body: Record<string, unknown> }> {
  const db = getSupabaseAdmin();
  if (!db) return { status: 503, body: { ok: false, error: KEY_MISSING_MESSAGE } };
  const computedAt = new Date().toISOString();
  const { error } = await db.from(RETEST_TABLE).upsert(rows.map((r) => ({ ...r, computed_at: computedAt })), { onConflict: "cohort_month,seller_group" });
  if (error) {
    const why = setupWhy(error);
    if (!why) console.error("[bl-retest 넣기]", error.code, error.message);
    return { status: why ? 503 : 500, body: { ok: false, error: why ?? "저장 실패" } };
  }
  const keep = new Set(rows.map((r) => `${r.cohort_month}|${r.seller_group}`));
  const { data: stored, error: listErr } = await db.from(RETEST_TABLE).select("cohort_month,seller_group").limit(1000);
  if (listErr) console.error("[bl-retest 옛 줄 찾기]", listErr.code, listErr.message);
  for (const s of stored ?? []) {
    if (keep.has(`${s.cohort_month}|${s.seller_group}`)) continue;
    const { error: cleanErr } = await db.from(RETEST_TABLE).delete().eq("cohort_month", s.cohort_month).eq("seller_group", s.seller_group);
    if (cleanErr) console.error("[bl-retest 옛 줄 지우기]", cleanErr.code, cleanErr.message);
  }
  const { error: hbErr } = await db.from("sync_heartbeat").upsert({
    source: RETEST_SOURCE, last_run: computedAt, last_success: computedAt, ok: true, rows_written: rows.length, latest_data_date: rows[0].as_of, note: null,
  }, { onConflict: "source" });
  if (hbErr) console.error("[bl-retest 심박]", hbErr.code, hbErr.message);
  return { status: 200, body: { ok: true, table: RETEST_TABLE, written: rows.length, as_of: rows[0].as_of } };
}

async function readCohorts(): Promise<{ rows: RetestRow[]; setup: string | null }> {
  const db = getSupabaseAdmin();
  if (!db) return { rows: [], setup: KEY_MISSING_MESSAGE };
  const { data, error } = await db.from(RETEST_TABLE).select([...RETEST_COLUMNS, "computed_at"].join(",")).order("computed_at", { ascending: false }).limit(1000);
  if (error) {
    const why = setupWhy(error);
    if (why) return { rows: [], setup: why };
    throw new Error(`재검사 집계 조회 실패: ${error.message}`);
  }
  const all = (data ?? []) as unknown as (RetestRow & { computed_at: string })[];
  if (!all.length) return { rows: [], setup: SETUP_MESSAGE };
  const latest = all[0].computed_at;
  return { rows: all.filter((r) => r.computed_at === latest), setup: null };
}

type SaleRow = { date: string; brand: string; channel: string | null; lineup: string | null; product: string; category: string | null; quantity: number | string | null };

/** 스마트스토어 자체 판매만(공구 제외). 판매 원장 마지막 날까지 최근 3개월·1년 */
async function readSupplement(): Promise<BlRetestResponse["supplement"]> {
  const through = await fetchSalesThrough("balancelab");
  if (!through) return null;
  const from3 = addDays(through, -89), from12 = addDays(through, -364);
  const [sales, components] = await Promise.all([
    fetchAll<SaleRow>(supabase.from("product_sales").select("date,brand,channel,lineup,product,category,quantity")
      .eq("brand", "balancelab").eq("channel", "smartstore").gte("date", from12).lte("date", through).order("date")),
    loadComponentIndex(),
  ]);
  const lines: SupplementLine[] = sales.filter((r) => !isGonggu(r)).map((r) => {
    const line: SupplementLine = { date: r.date, saleQuantity: Number(r.quantity) || 0, exam: 0, supplement: 0 };
    for (const part of expandSales([r], components, "balancelab")) {
      if (isRevenueOnlyProduct(part.product)) continue; // 결과 추가열람은 새 검사가 아니다
      const kind = classifyPnlProduct(part.product, part.category);
      if (kind === "supplement") line.supplement += Number(part.quantity) || 0;
      else if (kind !== "paper" && kind !== "etc") line.exam += Number(part.quantity) || 0;
    }
    return line;
  });
  return {
    through,
    months3: { from: from3, ...countSupplements(lines, from3, through) },
    year1: { from: from12, ...countSupplements(lines, from12, through) },
  };
}

export async function loadBlRetest(): Promise<BlRetestResponse> {
  // 한쪽 조회가 실패해도 다른 쪽은 보인다
  const [cohorts, supplement] = await Promise.allSettled([readCohorts(), readSupplement()]);
  if (cohorts.status === "rejected") console.error("[bl-retest 재검사]", cohorts.reason);
  if (supplement.status === "rejected") console.error("[bl-retest 영양제]", supplement.reason);
  return {
    ...(cohorts.status === "fulfilled" ? cohorts.value : { rows: [], setup: null }),
    supplement: supplement.status === "fulfilled" ? supplement.value : null,
    failed: { cohorts: cohorts.status === "rejected", supplement: supplement.status === "rejected" },
  };
}

// 밸런스랩 재검사 집계 표 읽기·쓰기와 영양제 판매 수 (2026-12-31). 계산은 src/lib/bl-retest.ts, 표 읽기·쓰기는 src/lib/cohort-store.ts.
// ★ bl_retest_cohort 는 관리자 키로만 읽고 쓴다. 고객 단위 값은 받지도 않는다(validateRetestRows).
import "server-only";
import { supabase } from "@/lib/supabase";
import { fetchAll } from "@/lib/db";
import { classifyPnlProduct, isRevenueOnlyProduct } from "@/lib/bl-pnl";
import { ingestCohort, readCohort, type CohortTable } from "@/lib/cohort-store";
import { expandSales } from "@/lib/product-components";
import { loadComponentIndex } from "@/lib/product-components-server";
import { isGonggu } from "@/lib/gonggu";
import { fetchSalesThrough } from "@/lib/sales-through";
import { addDays } from "@/lib/chart-math";
import {
  RETEST_COLUMNS, RETEST_SOURCE, RETEST_TABLE, countSupplements,
  type BlRetestResponse, type RetestRow, type SupplementLine,
} from "@/lib/bl-retest";

const TABLE: CohortTable = {
  table: RETEST_TABLE, source: RETEST_SOURCE, keys: ["cohort_month", "seller_group"], columns: RETEST_COLUMNS,
  setupMessage: "집계 표가 아직 없습니다. docs/sql/2027-01-bl-retest-cohort.sql 실행과 첫 적재가 필요합니다",
};

export const ingestRetest = (rows: readonly RetestRow[]) => ingestCohort(TABLE, rows);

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
  const [cohorts, supplement] = await Promise.allSettled([readCohort<RetestRow>(TABLE), readSupplement()]);
  if (cohorts.status === "rejected") console.error("[bl-retest 재검사]", cohorts.reason);
  if (supplement.status === "rejected") console.error("[bl-retest 영양제]", supplement.reason);
  return {
    ...(cohorts.status === "fulfilled" ? cohorts.value : { rows: [], setup: null }),
    supplement: supplement.status === "fulfilled" ? supplement.value : null,
    failed: { cohorts: cohorts.status === "rejected", supplement: supplement.status === "rejected" },
  };
}

// 사입 재구매·아이언펫 재검사 집계 표 (2026-12-31). 계산은 src/lib/brand-repurchase.ts, 읽기·쓰기는 src/lib/cohort-store.ts.
import "server-only";
import { ingestCohort, readCohort, type CohortTable } from "@/lib/cohort-store";
import { REPURCHASE_COLUMNS, REPURCHASE_SOURCE, REPURCHASE_TABLE, type BrandRepurchaseResponse, type RepurchaseBrand, type RepurchaseRow } from "@/lib/brand-repurchase";

const TABLE: CohortTable = {
  table: REPURCHASE_TABLE, source: REPURCHASE_SOURCE, keys: ["brand", "cohort_month", "channel"], columns: REPURCHASE_COLUMNS,
  setupMessage: "집계 표가 아직 없습니다. docs/sql/2027-01-brand-repurchase-cohort.sql 실행과 첫 적재가 필요합니다",
};

export const ingestRepurchase = (rows: readonly RepurchaseRow[]) => ingestCohort(TABLE, rows);

export async function loadBrandRepurchase(brand: RepurchaseBrand): Promise<BrandRepurchaseResponse> {
  const { rows, setup } = await readCohort<RepurchaseRow>(TABLE);
  return { rows: rows.filter((r) => r.brand === brand), setup };
}

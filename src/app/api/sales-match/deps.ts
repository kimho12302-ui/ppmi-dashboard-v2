// 매칭표 라우트가 공유하는 연결(2026-11-26). Loaded 모양을 src/lib/sales-match-core.ts 흐름 함수가 받는 모양으로 바꾼다.
import { SHEET_HEADERS } from "@/lib/sales-entry-core";
import {
  deleteMatchRow, existingKeys, getMatchRow, getWarehouse, insertIgnoringExisting, isSeeded, listItems, markOriginalStale,
  patchDb, readProductList, readProductSheet, readProductSheetRow, upsertItem, upsertMatchRow, writeProductSheetRow,
  type Loaded,
} from "@/lib/sales-match";
import { ITEMS_TABLE, MATCH_TABLE, saveMatch, type DbError, type ItemSaveDeps, type SaveMatchDeps, type SeedDeps } from "@/lib/sales-match-core";
import type { ProductListItem } from "@/lib/sales-match-core";
import type { RegisterDeps } from "@/lib/sales-product-register";
import { masterRegisterPort } from "@/lib/product-master-flow";
import { masterDeps, masterFlags, readProductListFromMaster } from "@/lib/product-master-server";

/**
 * 판매입력 「코드 넣기」 선택 상자·코드 검사가 읽는 품목코드 목록(2026-12-04).
 * 3단계(PRODUCT_MASTER_WRITE=on)부터는 제품 정본 표(사용 안 함 줄 뺌), 그 전에는 지금처럼 통계 시트 「상품 목록」.
 * 정본 표를 못 읽으면 throw(빈 목록으로 모든 코드가 「없는 코드」로 막히는 일을 막는다).
 */
export function readProductCodes(): Promise<ProductListItem[]> {
  return masterFlags().write ? readProductListFromMaster(false) : readProductList();
}

/** 매칭 저장·출하창고 바꾸기의 코드 검사. 「사용 안 함」 코드도 통과시킨다(고르기 상자에서만 뺀다) */
function readCheckCodes(): Promise<ProductListItem[]> {
  return masterFlags().write ? readProductListFromMaster(true) : readProductList();
}

function flat<T>(r: Loaded<T>): { setupNeeded: boolean; error: DbError | null; data?: T } {
  if (r.setupNeeded) return { setupNeeded: true, error: null };
  if (r.error) return { setupNeeded: false, error: r.error };
  return { setupNeeded: false, error: null, data: r.data };
}

export const saveDeps: SaveMatchDeps = {
  isSeeded: async () => flat(await isSeeded()),
  readProductCodes: readCheckCodes,
  getRow: async (k) => flat(await getMatchRow(k)),
  upsert: upsertMatchRow,
  getWarehouse,
  listItems,
  upsertItem,
  markOriginalStale,
  patchDb,
  headers: SHEET_HEADERS,
  now: () => new Date().toISOString(),
};

export const seedDeps: SeedDeps = {
  existingKeys: () => existingKeys(MATCH_TABLE, "key_norm"),
  existingCodes: () => existingKeys(ITEMS_TABLE, "code"),
  insertMatch: (rows) => insertIgnoringExisting(MATCH_TABLE, rows, "key_norm"),
  insertItems: (rows) => insertIgnoringExisting(ITEMS_TABLE, rows, "code"),
  now: () => new Date().toISOString(),
};

export const itemDeps: ItemSaveDeps = {
  listItems,
  upsertItem,
  readProductCodes: readCheckCodes,
};

/**
 * 「새 품목 등록」(POST /api/sales-match/products). 매칭 저장은 기존 saveMatch 그대로.
 * 3단계(PRODUCT_MASTER_WRITE=on)면 master 포트를 붙여 「정본 표에 줄 추가 → 시트 A~G 되쓰기」로 저장한다(시트 A~E 직접 쓰기 길은 안 탄다).
 * 관리자 키가 없으면 master 를 붙이지 않는다 → 아래 route 가 503 으로 막는다(시트로 몰래 돌아가지 않게).
 */
export function registerDeps(actor: string | null): RegisterDeps | null {
  const base: RegisterDeps = {
    isSeeded: async () => flat(await isSeeded()),
    readSheet: readProductSheet,
    readRow: readProductSheetRow,
    writeRow: writeProductSheetRow,
    listItems,
    saveMatch: (body) => saveMatch(saveDeps, body),
  };
  if (!masterFlags().write) return base;
  const deps = masterDeps();
  if (!deps) return null;
  return { ...base, master: masterRegisterPort(deps, actor) };
}

export { deleteMatchRow, getMatchRow };

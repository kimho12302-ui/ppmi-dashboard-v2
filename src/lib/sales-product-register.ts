// 새 품목 등록 규칙 (2026-12-01). 「자동 판매입력」 카드 「코드 넣기」의 「새 품목 등록」이 부른다.
//   POST /api/sales-match/products {code, name, category?, brand?, lineup?, key?, note?, warehouse?, dryRun?}
//   1) 통계 시트 「상품 목록」 맨 끝 다음 빈 줄에 A 품목코드 · B 카테고리 · C 브랜드명 · D 라인업 · E 제품을 한 줄 쓴다
//      (기존 셀은 안 건드린다. 시트 1행 「각 셀의 내용과 위치는 절대 바꾸지 말 것」. values.append 는 표 자동 감지라 안 쓴다)
//   2) key 가 있으면 그 코드로 매칭표에 저장(기존 saveMatch 흐름 그대로: 출하창고·보관 #N/A 줄 고치기)
// 시트에 쓰기 전에 매칭 쪽 검사(seed 전·창고 목록 밖·창고 충돌)를 먼저 끝낸다. 시트 줄만 남고 매칭이 막히는 일을 줄인다.
// 코드는 사람이 넣는다. 추측해서 자동 저장하지 않는다(nextGroupCode 는 화면 추천용).
// DB·시트는 deps 로 받는다(시험은 가짜를 넘긴다).
import {
  NOT_SEEDED_MESSAGE, isBlankWarehouse, parseProductList, validateMatchInput, warehouseOptions,
  type ApiResult, type DbError, type ItemCodeRow, type ProductListItem,
} from "./sales-match-core";

/** 품목코드 형식: 영문 대문자·숫자·밑줄(2026-12-01 시트 189개 전부 이 형식) */
export const CODE_PATTERN = /^[A-Z0-9_]+$/;
const CODE_MAX = 100;
const NAME_MAX = 200;
const FIELD_MAX = 100;
/** 「상품 목록」 머리글 행(3행). 새 줄은 그 아래부터 */
const FIRST_DATA_ROW = 4;
/** 코드 선택 상자가 읽는 마지막 행(src/lib/sales-match.ts PRODUCT_LIST_RANGE 의 끝과 같아야 한다) */
export const PRODUCT_LIST_LAST_ROW = 1000;

export interface RegisterInput {
  code: string;
  category: string;
  brand: string;
  lineup: string;
  name: string;
  /** 매칭열쇠(상품명+옵션). 없으면 시트 등록만 */
  key: string | null;
  note: string | null;
  warehouse: string | null;
  dryRun: boolean;
  /** 시트에 없던 브랜드명을 쓴다고 사람이 따로 확인했는가 */
  newBrandConfirmed: boolean;
}

/** 새 브랜드명일 때 화면·오류에 보이는 안내(매출 브랜드 분류에 영향) */
export const NEW_BRAND_WARNING =
  "새 브랜드명입니다. 매출 브랜드 분류(upload-sales detectBrand: YSIET 접두 또는 너티·아이언펫 외는 사입)에 영향을 줍니다";

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** 품목코드 다듬기: \r·앞뒤 공백 제거. 대소문자는 바꾸지 않는다(형식 검사에서 걸러 사람이 고치게) */
export const cleanCode = (v: string): string => v.replace(/\r/g, "").trim();
/** 칸 글자 다듬기: 줄바꿈·탭은 공백 하나로, 앞뒤 공백 제거 */
const cleanText = (v: string): string => v.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();

function textField(body: Record<string, unknown>, name: string, label: string, max: number): Checked<string> {
  const v = body[name];
  if (v === undefined || v === null) return { ok: true, value: "" };
  if (typeof v !== "string") return { ok: false, error: `${label}은(는) 글자여야 합니다` };
  const s = cleanText(v);
  if (s.length > max) return { ok: false, error: `${label}이(가) 너무 깁니다(${s.length}자, 최대 ${max}자)` };
  return { ok: true, value: s };
}

/** 품목코드 형식 검사. 화면도 같은 함수로 미리 알린다 */
export function checkCode(raw: string): Checked<string> {
  const code = cleanCode(raw);
  if (!code) return { ok: false, error: "품목코드가 비었습니다" };
  if (code.length > CODE_MAX) return { ok: false, error: `품목코드가 너무 깁니다(최대 ${CODE_MAX}자)` };
  if (!CODE_PATTERN.test(code)) return { ok: false, error: `품목코드는 영문 대문자·숫자·밑줄(_)만 씁니다: ${code}` };
  return { ok: true, value: code };
}

export function validateRegisterInput(body: unknown): Checked<RegisterInput> {
  if (!isObj(body)) return { ok: false, error: "JSON 객체가 아닙니다" };
  if (typeof body.code !== "string") return { ok: false, error: "code(품목코드)가 비었습니다" };
  const code = checkCode(body.code);
  if (!code.ok) return code;
  const fields: Record<"category" | "brand" | "lineup" | "name", string> = { category: "", brand: "", lineup: "", name: "" };
  for (const [name, label, max] of [["category", "카테고리", FIELD_MAX], ["brand", "브랜드명", FIELD_MAX], ["lineup", "라인업", FIELD_MAX], ["name", "제품", NAME_MAX]] as const) {
    const r = textField(body, name, label, max);
    if (!r.ok) return r;
    fields[name] = r.value;
  }
  if (!fields.name) return { ok: false, error: "제품(상품명)이 비었습니다" };
  if (!fields.brand) return { ok: false, error: "브랜드명이 비었습니다" };
  if (!fields.category) return { ok: false, error: "카테고리가 비었습니다" };
  if (body.dryRun !== undefined && typeof body.dryRun !== "boolean") return { ok: false, error: "dryRun 은 true/false 여야 합니다" };
  if (body.newBrandConfirmed !== undefined && typeof body.newBrandConfirmed !== "boolean") return { ok: false, error: "newBrandConfirmed 는 true/false 여야 합니다" };

  let key: string | null = null;
  let note: string | null = null;
  let warehouse: string | null = null;
  const hasKey = typeof body.key === "string" && body.key.trim() !== "";
  if (body.key !== undefined && body.key !== null && typeof body.key !== "string") return { ok: false, error: "key 는 문자열이어야 합니다" };
  if (hasKey) {
    // 열쇠·메모·창고 검사는 매칭 저장과 같은 규칙
    const m = validateMatchInput({ key: body.key, code: code.value, note: body.note, warehouse: body.warehouse });
    if (!m.ok) return m;
    key = m.value.key;
    note = m.value.note;
    warehouse = m.value.warehouse ?? null;
  } else if (typeof body.warehouse === "string" && body.warehouse.trim() !== "") {
    return { ok: false, error: "출하창고는 매칭열쇠(key)와 함께만 넣습니다" };
  }
  return { ok: true, value: { code: code.value, ...fields, key, note, warehouse, dryRun: body.dryRun === true, newBrandConfirmed: body.newBrandConfirmed === true } };
}

const isBlankRow = (row: readonly unknown[] | undefined): boolean => !(row ?? []).some((c) => String(c ?? "").trim() !== "");

/**
 * 새 줄을 쓸 행 번호. rows = 「상품 목록」 A1:G 값(0번 = 1행).
 * A~G 중 어느 칸이든 값이 있는 마지막 행의 다음(코드 없이 F·G 만 있는 줄도 건너뛴다, 중간 빈 줄은 쓰지 않는다).
 */
export function planAppendRow(rows: readonly (readonly unknown[])[], gridRowCount: number): Checked<number> {
  let last = 0;
  rows.forEach((r, i) => { if (!isBlankRow(r)) last = i + 1; });
  const row = Math.max(last + 1, FIRST_DATA_ROW);
  if (row > PRODUCT_LIST_LAST_ROW) {
    return { ok: false, error: `「상품 목록」이 ${PRODUCT_LIST_LAST_ROW}행을 넘습니다(다음 줄 ${row}행). 코드 선택 상자가 ${PRODUCT_LIST_LAST_ROW}행까지만 읽으므로 범위를 늘린 뒤 등록하세요` };
  }
  if (row > gridRowCount) {
    return { ok: false, error: `「상품 목록」 탭에 빈 행이 없습니다(다음 줄 ${row}행, 탭은 ${gridRowCount}행까지). 시트 맨 아래에 행을 추가한 뒤 다시 하세요` };
  }
  return { ok: true, value: row };
}

/**
 * 같은 공구 계열의 다음 빈 _G 번호(화면 추천용, 자동 저장 안 함).
 * seed = 사람이 넣은 코드 또는 비슷한 상품이 쓰는 코드. YSIET0010 · YSIET0010_G2 → YSIET0010_G3.
 * 그 계열 코드가 목록에 하나도 없으면 null.
 */
export function nextGroupCode(seed: string, codes: readonly string[]): string | null {
  const s = cleanCode(seed).toUpperCase();
  if (!s) return null;
  const base = s.replace(/_G\d+$/, "");
  const upper = codes.map((c) => c.toUpperCase());
  if (!upper.some((c) => c === base || c.startsWith(`${base}_G`))) return null;
  let max = 0;
  for (const c of upper) {
    const m = c.startsWith(`${base}_G`) ? /^_G(\d+)$/.exec(c.slice(base.length)) : null;
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${base}_G${max + 1}`;
}

export interface ProductSheet {
  /** 「상품 목록」 A1:G 값 */
  rows: string[][];
  /** 탭의 전체 행 수(그리드) */
  gridRowCount: number;
}

export interface RegisterDeps {
  isSeeded(): Promise<{ setupNeeded: boolean; error: DbError | null; data?: boolean }>;
  /** 못 읽으면 throw */
  readSheet(): Promise<ProductSheet>;
  /** 한 행 A~G(쓰기 직전 비었는지, 쓴 뒤 그대로인지 확인). 못 읽으면 throw */
  readRow(row: number): Promise<string[]>;
  /** A{row}:E{row} 한 줄만 쓴다(RAW). 실패하면 throw */
  writeRow(row: number, values: readonly string[]): Promise<void>;
  listItems(): Promise<{ data: ItemCodeRow[]; error: DbError | null }>;
  /** 기존 POST /api/sales-match 흐름(saveMatch) */
  saveMatch(body: { key: string; code: string; note: string | null; warehouse?: string }): Promise<ApiResult>;
  /**
   * 제품 정본 표(2026-12-04, PRODUCT_MASTER_WRITE=on 일 때만). 있으면 시트 A~E 쓰기 대신 「정본 표에 줄 추가 → 시트 A~G 되쓰기」
   * (src/lib/product-master-flow.ts addRow). 검사 순서·응답 모양은 시트 길과 같다. 없으면 예전 길(readSheet·writeRow)
   */
  master?: MasterRegisterPort;
}

/** 「새 품목 등록」이 제품 정본 표에 쓰는 길 */
export interface MasterRegisterPort {
  /** 정본 표의 코드 있는 줄 전부(사용 안 함 포함, 겹침 검사용)와 쓰인 브랜드명 전부. 못 읽으면 throw */
  products(): Promise<{ items: ProductListItem[]; brands: string[] }>;
  /** 새 줄이 들어갈 시트 행(미리보기). 못 정하면 오류 글 */
  planRow(): Promise<{ ok: true; value: number } | { ok: false; error: string }>;
  /** 정본 표에 넣고 시트에 되쓴다. 응답 {ok, row:{sheet_row}, sheetState, warnings} 또는 {ok:false, error} */
  add(fields: { code: string; category: string; brand_ko: string; lineup: string; product: string }, newBrandConfirmed: boolean): Promise<ApiResult>;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fail = (status: number, error: string, extra: Record<string, unknown> = {}): ApiResult => ({ status, body: { ok: false, registered: null, error, ...extra } });

/** 중복 코드(대소문자 무시). 있으면 그 줄 */
function findExisting(products: readonly ProductListItem[], code: string): ProductListItem | null {
  const up = code.toUpperCase();
  return products.find((p) => p.code.toUpperCase() === up) ?? null;
}

/** 시트 「상품 목록」 C열에 이미 있는 브랜드명인가(앞뒤 공백만 무시, 글자 그대로) */
export function isKnownBrand(products: readonly Pick<ProductListItem, "brand">[], brand: string): boolean {
  const b = brand.trim();
  return products.some((p) => p.brand.trim() === b);
}

/** 창고 검사(시트 쓰기 전). 매칭 저장(saveMatch)과 같은 규칙: 목록 밖 400, 이미 다른 창고면 409 */
async function checkWarehouse(deps: RegisterDeps, code: string, warehouse: string): Promise<ApiResult | null> {
  const items = await deps.listItems();
  if (items.error) return fail(500, `출하창고 표 읽기 실패: ${items.error.message}`);
  const options = warehouseOptions(items.data);
  if (!options.includes(warehouse)) return fail(400, `고를 수 없는 출하창고: ${warehouse}. 목록(${options.join(", ") || "없음"}) 중에서 고르세요`);
  const item = items.data.find((i) => i.code === code);
  if (item && !isBlankWarehouse(item.warehouse) && item.warehouse !== warehouse) {
    return fail(409, `${code} 는 이미 출하창고가 ${item.warehouse} 입니다. 창고를 고르지 말고 저장하거나 「매칭표 보기」에서 바꾸세요`, { warehouseConflict: true });
  }
  return null;
}

/** POST /api/sales-match/products. 응답 {ok, registered:{row, values}|null, dryRun?, alreadyExists?, existing?, ...매칭 저장 결과} */
export async function registerProduct(deps: RegisterDeps, body: unknown): Promise<ApiResult> {
  const v = validateRegisterInput(body);
  if (!v.ok) return fail(400, v.error);
  const input = v.value;

  if (input.key) {
    const seeded = await deps.isSeeded();
    if (seeded.setupNeeded) return fail(503, "매칭표 표가 없습니다(SQL 실행 전)", { setupNeeded: true });
    if (seeded.error) return fail(500, `매칭표 읽기 실패: ${seeded.error.message}`);
    if (!seeded.data) return fail(409, NOT_SEEDED_MESSAGE, { notSeeded: true });
  }

  if (deps.master) return registerToMaster(deps, deps.master, input);

  let sheet: ProductSheet;
  try {
    sheet = await deps.readSheet();
  } catch (e) {
    return fail(502, `통계 시트 「상품 목록」을 못 읽어 등록하지 않았습니다: ${errText(e)}`);
  }
  const products = parseProductList(sheet.rows.slice(2), 3);
  const existing = findExisting(products, input.code);
  if (existing) {
    return fail(409, `${existing.code} 는 「상품 목록」 ${existing.sheetRow}행에 이미 있습니다. 새로 등록하지 말고 목록에서 고르세요`, {
      alreadyExists: true,
      existing: { code: existing.code, name: existing.name, brand: existing.brand, category: existing.category, lineup: existing.lineup },
    });
  }

  // 시트에 없던 브랜드명은 따로 확인한 뒤에만(브랜드 분류가 사입으로 빠질 수 있다)
  if (!isKnownBrand(products, input.brand) && !input.newBrandConfirmed) {
    return fail(409, `${NEW_BRAND_WARNING}: ${input.brand}. 맞으면 「새 브랜드명으로 등록」을 확인하고 다시 저장하세요`, { newBrand: true, brand: input.brand });
  }

  if (input.key && input.warehouse) {
    const bad = await checkWarehouse(deps, input.code, input.warehouse);
    if (bad) return bad;
  }

  const plan = planAppendRow(sheet.rows, sheet.gridRowCount);
  if (!plan.ok) return fail(409, plan.error);
  const row = plan.value;
  const values = [input.code, input.category, input.brand, input.lineup, input.name];
  if (input.dryRun) {
    return { status: 200, body: { ok: true, dryRun: true, registered: null, wouldWrite: { row, values }, wouldMatch: input.key } };
  }

  // 쓰기 직전에 그 행이 정말 비었는지(동시에 다른 사람이 넣었을 수 있다)
  try {
    const now = await deps.readRow(row);
    if (!isBlankRow(now)) return fail(409, `「상품 목록」 ${row}행에 방금 다른 값이 들어왔습니다. 「목록 다시 읽기」 뒤 다시 하세요`);
    await deps.writeRow(row, values);
  } catch (e) {
    return fail(502, `통계 시트 「상품 목록」에 쓰지 못했습니다. 매칭표에도 넣지 않았습니다: ${errText(e)}`);
  }
  const registered = { row, values };

  // 쓴 줄이 그대로인지. 다르면 다른 사람이 같은 줄에 쓴 것이라 매칭표에 넣지 않는다
  const warnings: string[] = [];
  try {
    const back = await deps.readRow(row);
    if (values.some((val, i) => String(back[i] ?? "").trim() !== val)) {
      return fail(409, `「상품 목록」 ${row}행을 다시 읽어 보니 쓴 값과 다릅니다(다른 사람이 같은 줄에 썼을 수 있음). 매칭표에는 넣지 않았습니다. 시트 ${row}행을 직접 확인하세요`, { rowConflict: true, row });
    }
  } catch (e) {
    warnings.push(`${row}행 다시 읽기 실패(등록은 됐을 수 있습니다): ${errText(e)}`);
  }

  return finishWithMatch(deps, input, registered, warnings);
}

/** 매칭 저장(key 가 있으면). 시트 길과 정본 길이 같이 쓴다 */
async function finishWithMatch(deps: RegisterDeps, input: RegisterInput, registered: { row: number; values: string[] }, warnings: string[]): Promise<ApiResult> {
  if (!input.key) return { status: 200, body: { ok: true, registered, warnings } };
  const res = await deps.saveMatch({ key: input.key, code: input.code, note: input.note, ...(input.warehouse ? { warehouse: input.warehouse } : {}) });
  const matchBody = res.body;
  if (res.status >= 400 && !matchBody.saved) {
    return {
      status: res.status,
      body: {
        ...matchBody,
        ok: false,
        registered,
        error: `${input.code} 는 「상품 목록」 ${registered.row}행에 등록했지만 매칭표 저장은 못 했습니다: ${String(matchBody.error ?? "")}. 목록에서 ${input.code} 를 골라 다시 저장하세요`,
      },
    };
  }
  return {
    status: res.status,
    body: { ...matchBody, registered, warnings: [...warnings, ...((matchBody.warnings as string[] | undefined) ?? [])] },
  };
}

/**
 * 정본 표 길(2026-12-04). 검사 순서는 시트 길과 같다: 겹친 코드 → 새 브랜드 → 출하창고 → 행 정하기(dryRun) → 넣기.
 * 정본 표에 들어가면 등록은 된 것이다(정본). 시트 되쓰기가 대기·충돌이어도 매칭 저장은 한다(코드 확인은 정본 표를 읽는다).
 */
async function registerToMaster(deps: RegisterDeps, master: MasterRegisterPort, input: RegisterInput): Promise<ApiResult> {
  let list: { items: ProductListItem[]; brands: string[] };
  try {
    list = await master.products();
  } catch (e) {
    return fail(502, `제품 목록 표를 못 읽어 등록하지 않았습니다: ${errText(e)}`);
  }
  const existing = findExisting(list.items, input.code);
  if (existing) {
    return fail(409, `${existing.code} 는 「상품 목록」 ${existing.sheetRow}행에 이미 있습니다. 새로 등록하지 말고 목록에서 고르세요`, {
      alreadyExists: true,
      existing: { code: existing.code, name: existing.name, brand: existing.brand, category: existing.category, lineup: existing.lineup },
    });
  }
  if (!list.brands.some((b) => b.trim() === input.brand.trim()) && !input.newBrandConfirmed) {
    return fail(409, `${NEW_BRAND_WARNING}: ${input.brand}. 맞으면 「새 브랜드명으로 등록」을 확인하고 다시 저장하세요`, { newBrand: true, brand: input.brand });
  }
  if (input.key && input.warehouse) {
    const bad = await checkWarehouse(deps, input.code, input.warehouse);
    if (bad) return bad;
  }
  const values = [input.code, input.category, input.brand, input.lineup, input.name];
  const plan = await master.planRow();
  if (!plan.ok) return fail(409, plan.error);
  if (input.dryRun) {
    return { status: 200, body: { ok: true, dryRun: true, registered: null, wouldWrite: { row: plan.value, values }, wouldMatch: input.key } };
  }
  const added = await master.add(
    { code: input.code, category: input.category, brand_ko: input.brand, lineup: input.lineup, product: input.name },
    input.newBrandConfirmed,
  );
  if (added.status >= 400 || !added.body.ok) {
    return fail(added.status >= 400 ? added.status : 500, `제품 목록 표에 넣지 못했습니다. 매칭표에도 넣지 않았습니다: ${String(added.body.error ?? "")}`, {
      ...(added.body.alreadyExists ? { alreadyExists: true, existing: added.body.existing } : {}),
      ...(added.body.newBrand ? { newBrand: true, brand: input.brand } : {}),
    });
  }
  const row = Number((added.body.row as { sheet_row?: unknown } | undefined)?.sheet_row ?? plan.value);
  const warnings = [...((added.body.warnings as string[] | undefined) ?? [])];
  return finishWithMatch(deps, input, { row, values }, warnings);
}

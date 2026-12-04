// 제품 정본 표 규칙 (2026-12-04). 설계: 볼트 Work/PPMI/projects/마케팅-대시보드/제품-정본-DB-이관-설계-2026-12-04.md
// 표 docs/sql/2026-12-04-product-master.sql. DB·시트를 모르는 순수 모듈이라 node 시험(scripts/tests/product-master*.test.mjs)과
// 화면이 그대로 부른다. `@/` 별칭·server-only·next 를 import 하지 않는다(node 형 지우기 한계).
//
// 표 한 줄 = 통계 시트 「상품 목록」 한 행(4~1000행). 「제품 한 개에 한 줄」이 아니라 「판매·광고에 쓰이는 이름 또는 코드 한 개에 한 줄」이다.
//   품목코드는 기본키가 아니다(코드 없는 행 32개, 같은 이름 행 29개). 줄은 id 와 sheet_row 로 가른다.
//
// 지금 동작 재현(설계 3-4)
//   - 같은 광고 상품번호(G열)가 두 줄이면 먼저 나온 줄(sync_product_master.py:67-71)
//   - 같은 제품명이 여러 줄이면 masterByProduct 는 나중 줄(옛 product-master.ts: Map 이 뒤 값으로 덮음)
//   - 정렬은 sheet_row
//   - export 는 파이썬과 같게: 이름 빈 줄·브랜드 못 가르는 줄은 뺀다, 카테고리 사전을 먼저 본다, 상품번호는 trim 뒤 9~12자리 숫자일 때만
// 「사용 안 함」(active=false) 줄도 찾기 표·export·매출 업로드에는 남긴다(과거 판매가 그 이름·코드로 남아 있다). 고르기 상자에서만 뺀다.

import { productKey } from "./product-components";

export const PM_TABLE = "product_master";
export const PM_LOG_TABLE = "product_master_log";
export const PM_SQL_FILE = "docs/sql/2026-12-04-product-master.sql";
export const PM_SETUP_MESSAGE = `제품 목록 표 없음, SQL 실행 필요 (${PM_SQL_FILE})`;
export const PM_NOT_SEEDED_MESSAGE = "제품 목록 표가 비어 있습니다. 시트에서 처음 옮기기(seed)를 먼저 하세요";
export const PM_WRITE_OFF_MESSAGE =
  "제품 목록 쓰기가 꺼져 있습니다(환경변수 PRODUCT_MASTER_WRITE=on 전). 지금 정본은 통계 시트 「상품 목록」입니다";

/** 시트 머리글 행(3행) 다음부터 데이터 */
export const PM_FIRST_ROW = 4;
/** 읽기·쓰기 마지막 행(코드 선택 상자·매출 업로드가 1000행까지 읽는다) */
export const PM_LAST_ROW = 1000;
/** A 품목코드 · B 카테고리 · C 브랜드명 · D 라인업 · E 제품 · F 쿠팡 상품번호 · G 스마트스토어(광고) 상품번호 */
export const PM_COLS = 7;
export const PM_SHEET_TAB = "'상품 목록'";
export const PM_COL_LABELS = ["품목코드", "카테고리", "브랜드명", "라인업", "제품", "쿠팡 상품번호", "광고 상품번호"] as const;

export type SheetState = "synced" | "pending" | "conflict";
export const SHEET_STATES: readonly SheetState[] = ["synced", "pending", "conflict"];
export type BrandKey = "balancelab" | "nutty" | "ironpet" | "saip";
export type LogKind = "add" | "update" | "deactivate" | "reactivate" | "sheet_write" | "conflict" | "sheet_import";
export const LOG_KIND_LABEL: Record<LogKind, string> = {
  add: "추가", update: "수정", deactivate: "사용 안 함", reactivate: "되살리기",
  sheet_write: "시트 되쓰기", conflict: "충돌", sheet_import: "시트에서 가져옴",
};

/** A~G 일곱 칸(앞뒤 공백 뗀 글자) */
export type Row7 = string[];

/** product_master 한 줄 */
export interface PmRow {
  id: number;
  sheet_row: number;
  code: string | null;
  category: string;
  brand_ko: string;
  lineup: string;
  product: string;
  coupang_pid: string;
  smartstore_ad_pid: string;
  brand_key: string | null;
  active: boolean;
  sheet_state: SheetState;
  /** 마지막으로 시트와 맞춘 A~G 값. 충돌 판정 기준. 새 줄은 빈칸 일곱 개 */
  sheet_snapshot: string[];
  note: string | null;
  updated_at: string | null;
  updated_by: string | null;
}
/** 넣을 때(id·updated_at 은 DB 가 정한다) */
export type PmInsert = Omit<PmRow, "id" | "updated_at"> & { updated_at?: string };

export interface PmLogEntry {
  master_id: number | null;
  kind: LogKind;
  actor: string | null;
  before: Row7 | null;
  after: Row7 | null;
  note?: string | null;
}

/** 지금 json(src/lib/product-master.json)과 같은 모양의 한 줄 */
export interface MasterItem {
  code: string;
  category: string;
  brand_ko: string;
  brand: string;
  lineup: string;
  product: string;
  coupang_pid: string;
}
export interface MasterExport {
  generated_from: string;
  by_smartstore_pid: Record<string, MasterItem>;
  items: MasterItem[];
}

type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

// ── 칸·줄 ─────────────────────────────────────────────

export const cell = (v: unknown): string => String(v ?? "").replace(/\r/g, "").trim();
/** 시트 값 한 줄 → 정확히 일곱 칸(모자라면 빈칸, 넘치면 H 이후 버림) */
export function toRow7(v: readonly unknown[] | null | undefined): Row7 {
  return Array.from({ length: PM_COLS }, (_, i) => cell(v?.[i]));
}
export const BLANK7: Row7 = Array.from({ length: PM_COLS }, () => "");
export const isBlank7 = (v: readonly unknown[] | null | undefined): boolean => toRow7(v).every((c) => c === "");
export const same7 = (a: readonly unknown[] | null | undefined, b: readonly unknown[] | null | undefined): boolean => {
  const x = toRow7(a), y = toRow7(b);
  return x.every((c, i) => c === y[i]);
};

/** DB 한 줄 → 시트 A~G */
export function rowValues(r: Pick<PmRow, "code" | "category" | "brand_ko" | "lineup" | "product" | "coupang_pid" | "smartstore_ad_pid">): Row7 {
  return toRow7([r.code ?? "", r.category, r.brand_ko, r.lineup, r.product, r.coupang_pid, r.smartstore_ad_pid]);
}

/** 정렬: sheet_row. 원본 배열은 안 바꾼다 */
export const bySheetRow = <T extends { sheet_row: number }>(rows: readonly T[]): T[] => [...rows].sort((a, b) => a.sheet_row - b.sheet_row);

/** 시트 A1:G 값(0번 = 1행) → 데이터 행(4~1000행, 빈 행 제외). 행 번호는 시트 행 그대로 */
export function sheetDataRows(rows: readonly (readonly unknown[])[]): { row: number; values: Row7 }[] {
  const out: { row: number; values: Row7 }[] = [];
  rows.forEach((r, i) => {
    const row = i + 1;
    if (row < PM_FIRST_ROW || row > PM_LAST_ROW) return;
    if (isBlank7(r)) return;
    out.push({ row, values: toRow7(r) });
  });
  return out;
}

/** 시트 행 값(A1:G 배열, 0번 = 1행)에서 한 행. 없으면 빈칸 일곱 개 */
export const sheetRowAt = (rows: readonly (readonly unknown[])[], row: number): Row7 => toRow7(rows[row - 1]);

// ── 브랜드 ────────────────────────────────────────────

// sync_product_master.py:32-38 그대로. 카테고리가 먼저다('자체판매' 아래 밸런스랩·하루가꿈이 섞여 있다)
export const CATEGORY_BRAND: Readonly<Record<string, BrandKey>> = { 밸런스랩: "balancelab", 하루가꿈: "balancelab", 헬스케어: "ironpet" };
export const BRAND_KEY: Readonly<Record<string, BrandKey>> = {
  파미나: "saip", 닥터레이: "saip", 고네이티브: "saip", 테라카니스: "saip", 오리젠: "saip", 벳라이프: "saip",
  너티: "nutty", 아이언펫: "ironpet", 공동구매: "balancelab", 자체판매: "balancelab",
};
/** 카테고리·브랜드명 → 브랜드 열쇠. 못 가르면 null(화면 「브랜드 미분류」, export 에서는 뺀다) */
export function brandKeyOf(category: string, brandKo: string): BrandKey | null {
  const c = cell(category), b = cell(brandKo);
  return (Object.prototype.hasOwnProperty.call(CATEGORY_BRAND, c) ? CATEGORY_BRAND[c] : null)
    ?? (Object.prototype.hasOwnProperty.call(BRAND_KEY, b) ? BRAND_KEY[b] : null);
}
export const BRAND_LABEL: Record<BrandKey, string> = { balancelab: "밸런스랩", nutty: "너티", ironpet: "아이언펫", saip: "사입" };

// ── export · 찾기 표 ──────────────────────────────────

const PID_RE = /^\d{9,12}$/;

/**
 * DB 줄(어떤 순서든) → 지금 json 과 같은 모양. 파이썬 sync_product_master.py main() 과 같은 규칙.
 * items 는 sheet_row 순, 같은 광고 상품번호는 먼저 줄. 사용 안 함 줄도 넣는다(과거 판매 이름 찾기).
 */
export function buildExport(rows: readonly PmRow[]): MasterExport & { skipped: { noName: number; unknownBrand: { row: number; product: string }[] } } {
  const byPid: Record<string, MasterItem> = {};
  const items: MasterItem[] = [];
  let noName = 0;
  const unknownBrand: { row: number; product: string }[] = [];
  for (const r of bySheetRow(rows)) {
    const v = rowValues(r);
    const name = v[4];
    if (!name) { noName++; continue; }
    const key = brandKeyOf(v[1], v[2]);
    if (!key) { unknownBrand.push({ row: r.sheet_row, product: name }); continue; }
    const item: MasterItem = { code: v[0], category: v[1], brand_ko: v[2], brand: key, lineup: v[3], product: name, coupang_pid: v[5] };
    items.push(item);
    const pid = v[6];
    if (PID_RE.test(pid) && !Object.prototype.hasOwnProperty.call(byPid, pid)) byPid[pid] = item;
  }
  return { generated_from: "product_master", by_smartstore_pid: byPid, items, skipped: { noName, unknownBrand } };
}

export interface MasterLookups {
  byPid: ReadonlyMap<string, MasterItem>;
  byProduct: ReadonlyMap<string, MasterItem>;
}

/** export(json 이든 DB 든) → 찾기 표 둘. 이름은 나중 줄이 이긴다(옛 동작) */
export function lookupsFromExport(ex: Pick<MasterExport, "by_smartstore_pid" | "items">): MasterLookups {
  const byPid = new Map<string, MasterItem>(Object.entries(ex.by_smartstore_pid || {}));
  const byProduct = new Map<string, MasterItem>((ex.items || []).map((i) => [i.product, i]));
  return { byPid, byProduct };
}

export function masterByPidIn(l: MasterLookups, productId: string | number | null | undefined): MasterItem | null {
  if (productId === null || productId === undefined) return null;
  return l.byPid.get(String(productId).trim()) ?? null;
}
export function masterByProductIn(l: MasterLookups, product: string | null | undefined): MasterItem | null {
  if (!product) return null;
  return l.byProduct.get(String(product).trim()) ?? null;
}

/** 코드 선택 상자·매출 업로드가 받는 모양(sales-match-core ProductListItem 과 같다) */
export interface PmListItem { code: string; category: string; brand: string; lineup: string; name: string; sheetRow: number }
/**
 * DB 줄 → 품목코드 목록(시트 A3:E1000 읽기와 같은 모양). 코드 없는 줄은 뺀다. sheet_row 순.
 * includeInactive=false 면 사용 안 함 줄도 뺀다(고르기 상자). 매출 업로드는 true(과거 코드가 막히지 않게).
 */
export function productListFromRows(rows: readonly PmRow[], includeInactive: boolean): PmListItem[] {
  const seen = new Set<string>();
  const out: PmListItem[] = [];
  for (const r of bySheetRow(rows)) {
    const code = cell(r.code);
    if (!code || seen.has(code)) continue;
    if (!includeInactive && !r.active) continue;
    seen.add(code);
    out.push({ code, category: cell(r.category), brand: cell(r.brand_ko), lineup: cell(r.lineup), name: cell(r.product), sheetRow: r.sheet_row });
  }
  return out;
}

// ── seed(시트 → 빈 표) ─────────────────────────────────

export interface SeedPlan {
  rows: PmInsert[];
  counts: { rows: number; withCode: number; adPid: number; coupangPid: number; uniqueAdPid: number; unknownBrand: number; noName: number };
  /** 막는 문제(있으면 넣지 않는다) */
  errors: string[];
  /** 알릴 것(넣기는 한다) */
  warnings: string[];
}

/** 시트 A1:G 값 → seed 줄. 옮긴 직후 모든 줄은 synced, snapshot = 읽은 값 */
export function planSeed(sheetRows: readonly (readonly unknown[])[], actor: string | null): SeedPlan {
  const data = sheetDataRows(sheetRows);
  const errors: string[] = [];
  const warnings: string[] = [];
  const codeRow = new Map<string, number>();
  const pidRow = new Map<string, number>();
  let unknownBrand = 0, noName = 0;
  const rows: PmInsert[] = data.map(({ row, values: v }) => {
    if (v[0]) {
      const up = v[0].toUpperCase();
      const prev = codeRow.get(up);
      if (prev) errors.push(`품목코드 ${v[0]} 가 ${prev}행과 ${row}행에 겹칩니다. 시트에서 코드를 갈라 준 뒤 옮기세요`);
      else codeRow.set(up, row);
      if (!/^[A-Z0-9_]+$/.test(v[0])) warnings.push(`${row}행 품목코드 ${v[0]} 가 지금 형식(영문 대문자·숫자·밑줄)이 아닙니다. 그대로 옮깁니다`);
    }
    if (!v[4]) { noName++; warnings.push(`${row}행 제품 이름이 비었습니다. export 에서 빠집니다`); }
    const key = brandKeyOf(v[1], v[2]);
    if (!key && v[4]) { unknownBrand++; warnings.push(`${row}행 「${v[4]}」 브랜드를 못 가릅니다(브랜드 미분류). export 에서 빠집니다`); }
    if (v[6]) {
      const prev = pidRow.get(v[6]);
      if (prev) warnings.push(`광고 상품번호 ${v[6]} 가 ${prev}행과 ${row}행에 있습니다. 먼저 줄(${prev}행)이 이깁니다`);
      else pidRow.set(v[6], row);
    }
    return {
      sheet_row: row, code: v[0] || null, category: v[1], brand_ko: v[2], lineup: v[3], product: v[4],
      coupang_pid: v[5], smartstore_ad_pid: v[6], brand_key: key, active: true,
      sheet_state: "synced" as SheetState, sheet_snapshot: [...v], note: null, updated_by: actor,
    };
  });
  return {
    rows,
    counts: {
      rows: rows.length,
      withCode: rows.filter((r) => r.code).length,
      adPid: rows.filter((r) => r.smartstore_ad_pid).length,
      coupangPid: rows.filter((r) => r.coupang_pid).length,
      uniqueAdPid: pidRow.size,
      unknownBrand,
      noName,
    },
    errors,
    warnings,
  };
}

// ── 시트 대조 ─────────────────────────────────────────

export interface SheetConflict { id: number; row: number; db: Row7; sheet: Row7; snapshot: Row7 }
export interface SheetCompare {
  /** 시트와 DB 가 같은 줄 */
  same: number;
  /** 시트 값이 마지막으로 맞춘 값과 달라짐(사람이 손으로 고침) */
  conflicts: SheetConflict[];
  /** 시트는 그대로인데 DB 가 바뀜, 또는 시트 행이 빔 → 다시 쓰기 후보 */
  pending: { id: number; row: number; reason: "db_changed" | "sheet_blank" }[];
  /** 시트에만 있는 행(DB 에 그 행 번호가 없음) */
  sheetOnly: { row: number; values: Row7 }[];
  /** DB 에 state 가 synced 인데 시트와 같지 않은 줄의 id 등, state 를 바꿔 적어야 하는 줄 */
  stateFixes: { id: number; to: SheetState; snapshot?: Row7 }[];
}

/** DB 줄과 시트 A1:G 값을 줄 단위로 비교한다(읽기만) */
export function compareWithSheet(rows: readonly PmRow[], sheetRows: readonly (readonly unknown[])[]): SheetCompare {
  const out: SheetCompare = { same: 0, conflicts: [], pending: [], sheetOnly: [], stateFixes: [] };
  const dbRows = new Set<number>();
  for (const r of bySheetRow(rows)) {
    dbRows.add(r.sheet_row);
    const db = rowValues(r);
    const sheet = sheetRowAt(sheetRows, r.sheet_row);
    const snapshot = toRow7(r.sheet_snapshot);
    let state: SheetState;
    if (same7(sheet, db)) {
      out.same++;
      state = "synced";
    } else if (isBlank7(sheet)) {
      out.pending.push({ id: r.id, row: r.sheet_row, reason: "sheet_blank" });
      state = "pending";
    } else if (same7(sheet, snapshot)) {
      out.pending.push({ id: r.id, row: r.sheet_row, reason: "db_changed" });
      state = "pending";
    } else {
      out.conflicts.push({ id: r.id, row: r.sheet_row, db, sheet, snapshot });
      state = "conflict";
    }
    // synced 로 맞출 때는 그때 읽은 시트 값을 snapshot 으로 같이 적는다(옛 snapshot 이 남으면 다음 되쓰기가 충돌로 본다)
    if (state === "synced") {
      if (r.sheet_state !== "synced" || !same7(snapshot, sheet)) out.stateFixes.push({ id: r.id, to: "synced", snapshot: sheet });
    } else if (state !== r.sheet_state) out.stateFixes.push({ id: r.id, to: state });
  }
  for (const s of sheetDataRows(sheetRows)) if (!dbRows.has(s.row)) out.sheetOnly.push(s);
  return out;
}

// ── 시트 → DB 다시 가져오기(1·2단계, 시트가 정본일 때) ──────────

export interface ImportPlan {
  inserts: PmInsert[];
  updates: { id: number; row: number; before: Row7; after: Row7; patch: Partial<PmRow> }[];
  /** 덮지 않은 줄(pending·conflict 줄, 코드 겹침) */
  skipped: { row: number; reason: string }[];
  /** 시트 행이 비었지만 DB 에 있는 줄(지우지 않는다) */
  blankInSheet: number[];
}

/** 시트 행 값 → DB 고칠 칸 */
export function patchFromValues(v: Row7, actor: string | null): Partial<PmRow> {
  return {
    code: v[0] || null, category: v[1], brand_ko: v[2], lineup: v[3], product: v[4], coupang_pid: v[5], smartstore_ad_pid: v[6],
    brand_key: brandKeyOf(v[1], v[2]), sheet_state: "synced", sheet_snapshot: [...v], updated_by: actor,
  };
}

/**
 * 시트 → DB, 줄 단위로 덮기. 시트에 없는 DB 줄은 안 지운다.
 * onlyNew=true(3단계, DB 가 정본)면 시트에만 있는 줄만 넣고 기존 줄은 건드리지 않는다.
 * pending·conflict 줄은 덮지 않는다(DB 에만 있는 변경이 사라지지 않게).
 */
export function planImport(rows: readonly PmRow[], sheetRows: readonly (readonly unknown[])[], actor: string | null, onlyNew: boolean): ImportPlan {
  const plan: ImportPlan = { inserts: [], updates: [], skipped: [], blankInSheet: [] };
  const byRow = new Map<number, PmRow>(rows.map((r) => [r.sheet_row, r]));
  // 코드 → 그 코드를 쓰는 DB 줄 행(가져온 뒤 상태로 갱신하며 겹침을 본다)
  const codeAt = new Map<string, number>();
  for (const r of rows) if (r.code) codeAt.set(r.code.toUpperCase(), r.sheet_row);
  const takeCode = (code: string, row: number): boolean => {
    if (!code) return true;
    const at = codeAt.get(code.toUpperCase());
    if (at !== undefined && at !== row) return false;
    codeAt.set(code.toUpperCase(), row);
    return true;
  };
  const sheet = sheetDataRows(sheetRows);
  const sheetHas = new Set(sheet.map((s) => s.row));
  for (const r of rows) if (!sheetHas.has(r.sheet_row)) plan.blankInSheet.push(r.sheet_row);
  for (const { row, values } of sheet) {
    const cur = byRow.get(row);
    if (!cur) {
      if (!takeCode(values[0], row)) { plan.skipped.push({ row, reason: `품목코드 ${values[0]} 가 다른 행(${codeAt.get(values[0].toUpperCase())}행)에 이미 있습니다` }); continue; }
      plan.inserts.push({ sheet_row: row, active: true, note: null, ...patchFromValues(values, actor) } as PmInsert);
      continue;
    }
    if (onlyNew) continue;
    const before = rowValues(cur);
    if (same7(before, values)) continue;
    if (cur.sheet_state !== "synced") { plan.skipped.push({ row, reason: cur.sheet_state === "pending" ? "시트에 아직 못 쓴 대시보드 변경이 있어 덮지 않았습니다" : "충돌 줄이라 덮지 않았습니다(줄마다 고르세요)" }); continue; }
    if (values[0] !== (cur.code ?? "")) {
      if (!takeCode(values[0], row)) { plan.skipped.push({ row, reason: `품목코드 ${values[0]} 가 다른 행에 이미 있습니다` }); continue; }
      if (cur.code) codeAt.delete(cur.code.toUpperCase());
      if (values[0]) codeAt.set(values[0].toUpperCase(), row);
    }
    plan.updates.push({ id: cur.id, row, before, after: values, patch: patchFromValues(values, actor) });
  }
  return plan;
}

// ── 쓰기 입력 검사 ─────────────────────────────────────

const CODE_MAX = 100, NAME_MAX = 200, FIELD_MAX = 100, PID_MAX = 20, NOTE_MAX = 500;
export const PM_CODE_PATTERN = /^[A-Z0-9_]+$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const oneLine = (v: string) => v.replace(/[\r\n\t]+/g, " ").replace(/ {2,}/g, " ").trim();

export interface PmFields { code: string; category: string; brand_ko: string; lineup: string; product: string; coupang_pid: string; smartstore_ad_pid: string }
export const PM_FIELD_KEYS = ["code", "category", "brand_ko", "lineup", "product", "coupang_pid", "smartstore_ad_pid"] as const;
const FIELD_LABEL: Record<keyof PmFields, string> = {
  code: "품목코드", category: "카테고리", brand_ko: "브랜드명", lineup: "라인업", product: "제품", coupang_pid: "쿠팡 상품번호", smartstore_ad_pid: "광고 상품번호",
};
const FIELD_LIMIT: Record<keyof PmFields, number> = {
  code: CODE_MAX, category: FIELD_MAX, brand_ko: FIELD_MAX, lineup: FIELD_MAX, product: NAME_MAX, coupang_pid: PID_MAX, smartstore_ad_pid: PID_MAX,
};

/** 한 칸 다듬기·검사 */
export function checkField(key: keyof PmFields, raw: unknown): Checked<string> {
  if (raw === undefined || raw === null) return { ok: true, value: "" };
  if (typeof raw !== "string") return { ok: false, error: `${FIELD_LABEL[key]}은(는) 글자여야 합니다` };
  const v = key === "code" ? raw.replace(/\r/g, "").trim() : oneLine(raw);
  if (v.length > FIELD_LIMIT[key]) return { ok: false, error: `${FIELD_LABEL[key]}이(가) 너무 깁니다(${v.length}자, 최대 ${FIELD_LIMIT[key]}자)` };
  if (key === "code" && v && !PM_CODE_PATTERN.test(v)) return { ok: false, error: `품목코드는 영문 대문자·숫자·밑줄(_)만 씁니다: ${v}` };
  if ((key === "coupang_pid" || key === "smartstore_ad_pid") && v && !/^\d+$/.test(v)) return { ok: false, error: `${FIELD_LABEL[key]}은(는) 숫자만 씁니다: ${v}` };
  return { ok: true, value: v };
}

export interface AddInput { fields: PmFields; note: string | null; newBrandConfirmed: boolean; dryRun: boolean }

/** POST {action:"add", ...}. 제품·카테고리·브랜드명 필수, 품목코드는 비워도 된다(광고 연결용 줄) */
export function validateAdd(body: unknown): Checked<AddInput> {
  if (!isObj(body)) return { ok: false, error: "JSON 객체가 아닙니다" };
  const fields = {} as PmFields;
  for (const k of PM_FIELD_KEYS) {
    const r = checkField(k, body[k]);
    if (!r.ok) return r;
    fields[k] = r.value;
  }
  if (!fields.product) return { ok: false, error: "제품(이름)이 비었습니다" };
  if (!fields.category) return { ok: false, error: "카테고리가 비었습니다" };
  if (!fields.brand_ko) return { ok: false, error: "브랜드명이 비었습니다" };
  const note = typeof body.note === "string" && body.note.trim() ? oneLine(body.note).slice(0, NOTE_MAX) : null;
  return { ok: true, value: { fields, note, newBrandConfirmed: body.newBrandConfirmed === true, dryRun: body.dryRun === true } };
}

export interface UpdateInput { id: number; patch: Partial<PmFields>; renameConfirmed: boolean; newBrandConfirmed: boolean; expectedUpdatedAt: string | null; note: string | null | undefined }

/** POST {action:"update", id, 고칠 칸만, renameConfirmed?, expectedUpdatedAt?} */
export function validateUpdate(body: unknown): Checked<UpdateInput> {
  if (!isObj(body)) return { ok: false, error: "JSON 객체가 아닙니다" };
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "id 가 없습니다" };
  const patch: Partial<PmFields> = {};
  for (const k of PM_FIELD_KEYS) {
    if (!(k in body)) continue;
    const r = checkField(k, body[k]);
    if (!r.ok) return r;
    patch[k] = r.value;
  }
  let note: string | null | undefined;
  if ("note" in body) note = typeof body.note === "string" && body.note.trim() ? oneLine(body.note).slice(0, NOTE_MAX) : null;
  if (Object.keys(patch).length === 0 && note === undefined) return { ok: false, error: "고칠 칸이 없습니다" };
  const exp = typeof body.expectedUpdatedAt === "string" && body.expectedUpdatedAt ? body.expectedUpdatedAt : null;
  return { ok: true, value: { id, patch, renameConfirmed: body.renameConfirmed === true, newBrandConfirmed: body.newBrandConfirmed === true, expectedUpdatedAt: exp, note } };
}

export type RuleResult =
  | { ok: true; changed: Partial<PmFields>; warnings: string[] }
  | { ok: false; status: number; error: string; extra?: Record<string, unknown> };

/** 이미 있는 브랜드명인가(앞뒤 공백만 무시) */
export const isKnownBrandKo = (rows: readonly Pick<PmRow, "brand_ko">[], brand: string): boolean => rows.some((r) => cell(r.brand_ko) === cell(brand));

/** 다른 줄이 같은 코드를 쓰는가(대소문자 무시) */
export function codeOwner(rows: readonly PmRow[], code: string, exceptId: number | null): PmRow | null {
  const up = code.toUpperCase();
  return rows.find((r) => r.id !== exceptId && (r.code ?? "").toUpperCase() === up) ?? null;
}

/** 같은 광고 상품번호를 쓰는 다른 줄(먼저 줄이 이긴다는 경고용) */
export function adPidOwners(rows: readonly PmRow[], pid: string, exceptId: number | null): PmRow[] {
  if (!pid) return [];
  return bySheetRow(rows).filter((r) => r.id !== exceptId && r.smartstore_ad_pid === pid);
}

function adPidWarning(rows: readonly PmRow[], pid: string, selfRow: number, exceptId: number | null): string | null {
  const others = adPidOwners(rows, pid, exceptId);
  if (others.length === 0) return null;
  const first = Math.min(selfRow, ...others.map((o) => o.sheet_row));
  return `광고 상품번호 ${pid} 가 ${others.map((o) => `${o.sheet_row}행`).join(", ")}에도 있습니다. 먼저 줄(${first}행)이 이깁니다`;
}

/** 설계 5-4: 화면에서 고칠 수 있는 칸 규칙 */
export function checkUpdateRules(rows: readonly PmRow[], cur: PmRow, input: UpdateInput, salesCount: number | null): RuleResult {
  const warnings: string[] = [];
  const changed: Partial<PmFields> = {};
  const now = rowValues(cur);
  PM_FIELD_KEYS.forEach((k, i) => {
    const v = input.patch[k];
    if (v !== undefined && v !== now[i]) changed[k] = v;
  });
  if (cur.sheet_state === "conflict") {
    return { ok: false, status: 409, error: `${cur.sheet_row}행은 시트와 충돌 중입니다. 먼저 「시트 값으로 맞추기」나 「대시보드 값으로 시트 덮기」를 고르세요`, extra: { conflict: true } };
  }
  if (input.expectedUpdatedAt && cur.updated_at && input.expectedUpdatedAt !== cur.updated_at) {
    return { ok: false, status: 409, error: "그새 다른 사람이 이 줄을 고쳤습니다. 목록을 다시 읽고 하세요", extra: { stale: true } };
  }
  if (changed.code !== undefined) {
    if (cur.code) return { ok: false, status: 400, error: `이미 있는 품목코드(${cur.code})는 바꿀 수 없습니다. 매칭표·출하창고·과거 판매입력이 코드로 묶여 있습니다` };
    if (!changed.code) delete changed.code;
    else {
      const owner = codeOwner(rows, changed.code, cur.id);
      if (owner) return { ok: false, status: 409, error: `품목코드 ${changed.code} 는 ${owner.sheet_row}행에 이미 있습니다`, extra: { duplicateCode: true } };
    }
  }
  if (changed.product !== undefined) {
    if (!changed.product) return { ok: false, status: 400, error: "제품(이름)은 비울 수 없습니다" };
    if (!input.renameConfirmed) {
      return {
        ok: false, status: 409,
        error: `제품 이름을 바꾸면 판매 원장·판매 구성표와 글자로 이어진 연결이 끊깁니다${salesCount !== null ? `(이 이름으로 팔린 기록 ${salesCount}건)` : ""}. 맞으면 「이름 바꾸기 확인」 뒤 다시 저장하세요`,
        extra: { renameConfirmNeeded: true, salesCount },
      };
    }
    warnings.push(`제품 이름을 「${cur.product}」에서 「${changed.product}」로 바꿨습니다. 옛 이름의 판매 기록은 새 이름과 따로 셉니다`);
  }
  if (changed.category !== undefined && !changed.category) return { ok: false, status: 400, error: "카테고리는 비울 수 없습니다" };
  if (changed.brand_ko !== undefined) {
    if (!changed.brand_ko) return { ok: false, status: 400, error: "브랜드명은 비울 수 없습니다" };
    if (!isKnownBrandKo(rows, changed.brand_ko) && !input.newBrandConfirmed) {
      return { ok: false, status: 409, error: `새 브랜드명입니다: ${changed.brand_ko}. 매출 브랜드 분류에 영향을 줍니다. 맞으면 확인하고 다시 저장하세요`, extra: { newBrand: true } };
    }
  }
  if (changed.category !== undefined || changed.brand_ko !== undefined || changed.lineup !== undefined) {
    warnings.push("카테고리·브랜드명·라인업을 바꾸면 시트 「SALES DATA」는 과거 전체가 새 값으로 바뀝니다. 대시보드 DB 의 과거 판매 행은 안 바뀝니다");
  }
  if (changed.smartstore_ad_pid) {
    const w = adPidWarning(rows, changed.smartstore_ad_pid, cur.sheet_row, cur.id);
    if (w) warnings.push(w);
  }
  return { ok: true, changed, warnings };
}

/** 새 줄 규칙(코드 겹침·새 브랜드·광고 번호 겹침 경고) */
export function checkAddRules(rows: readonly PmRow[], input: AddInput, plannedRow: number): RuleResult {
  const f = input.fields;
  const warnings: string[] = [];
  if (f.code) {
    const owner = codeOwner(rows, f.code, null);
    if (owner) {
      return {
        ok: false, status: 409, error: `${owner.code} 는 ${owner.sheet_row}행에 이미 있습니다. 새로 만들지 말고 그 줄을 고치세요`,
        extra: { alreadyExists: true, existing: { id: owner.id, code: owner.code, product: owner.product, row: owner.sheet_row } },
      };
    }
  }
  if (!isKnownBrandKo(rows, f.brand_ko) && !input.newBrandConfirmed) {
    return { ok: false, status: 409, error: `새 브랜드명입니다: ${f.brand_ko}. 매출 브랜드 분류에 영향을 줍니다. 맞으면 확인하고 다시 저장하세요`, extra: { newBrand: true, brand: f.brand_ko } };
  }
  if (!brandKeyOf(f.category, f.brand_ko)) warnings.push("카테고리·브랜드명으로 브랜드를 가르지 못합니다(브랜드 미분류). 광고·사입 화면 찾기 표에서 빠집니다");
  if (f.smartstore_ad_pid) {
    const w = adPidWarning(rows, f.smartstore_ad_pid, plannedRow, null);
    if (w) warnings.push(w);
  }
  if (rows.some((r) => r.product === f.product)) warnings.push(`같은 제품 이름 줄이 이미 있습니다. 이름 찾기는 나중 줄(새 줄)이 이깁니다`);
  return { ok: true, changed: f, warnings };
}

/**
 * 새 줄 행 번호 = max(시트에서 값 있는 마지막 행, DB 의 가장 큰 sheet_row) + 1.
 * pending 줄은 시트에 아직 없으므로 시트만 보면 겹친다. sheetRows 가 null(시트를 못 읽음)이면 DB 만 본다.
 */
export function planNewRow(rows: readonly PmRow[], sheetRows: readonly (readonly unknown[])[] | null, gridRowCount: number | null): Checked<number> {
  let last = PM_FIRST_ROW - 1;
  if (sheetRows) sheetRows.forEach((r, i) => { if (i + 1 >= PM_FIRST_ROW && !isBlank7(r)) last = Math.max(last, i + 1); });
  for (const r of rows) last = Math.max(last, r.sheet_row);
  const row = last + 1;
  if (row > PM_LAST_ROW) {
    return { ok: false, error: `「상품 목록」이 ${PM_LAST_ROW}행을 넘습니다(다음 줄 ${row}행). 코드 선택 상자·매출 업로드가 ${PM_LAST_ROW}행까지만 읽습니다` };
  }
  if (gridRowCount !== null && row > gridRowCount) {
    return { ok: false, error: `「상품 목록」 탭에 빈 행이 없습니다(다음 줄 ${row}행, 탭은 ${gridRowCount}행까지). 시트 맨 아래에 행을 추가한 뒤 다시 하세요` };
  }
  return { ok: true, value: row };
}

// ── 시트 쓰기 범위(코드상 A~G, 4~1000행 밖은 불가능) ──────────────

/** 쓸 범위 문자열. 4~1000 정수 행만, A~G 만 */
export function sheetWriteRange(row: number): string {
  if (!Number.isInteger(row) || row < PM_FIRST_ROW || row > PM_LAST_ROW) throw new Error(`쓸 수 없는 행: ${row} (${PM_FIRST_ROW}~${PM_LAST_ROW}행만)`);
  return `${PM_SHEET_TAB}!A${row}:G${row}`;
}
/** 쓸 값 검사: 정확히 일곱 칸 글자 */
export function assertSheetValues(values: readonly unknown[]): string[] {
  if (!Array.isArray(values) || values.length !== PM_COLS) throw new Error(`A~G 일곱 칸이어야 합니다(${Array.isArray(values) ? values.length : 0}칸)`);
  return values.map((v) => {
    if (typeof v !== "string") throw new Error("시트에 쓰는 값은 글자여야 합니다");
    return v;
  });
}
/** 읽을 한 행 범위 */
export function sheetReadRange(row: number): string {
  if (!Number.isInteger(row) || row < PM_FIRST_ROW || row > PM_LAST_ROW) throw new Error(`읽을 수 없는 행: ${row}`);
  return `${PM_SHEET_TAB}!A${row}:G${row}`;
}
export const SHEET_GRID_RANGE = `${PM_SHEET_TAB}!A1:G${PM_LAST_ROW}`;

// ── 위킵 SKU 연결(설계 4절) ─────────────────────────────

export interface ComponentLink { brand: string; sale_product: string; component: string }
export interface SkuLink { sku_no: string; component: string | null; product_code: string | null; exclude?: boolean | null }
export type WekeepState = "linked" | "guess" | "none" | "na";
export const WEKEEP_LABEL: Record<WekeepState, string> = { linked: "연결", guess: "추정", none: "미연결", na: "해당 없음" };
export interface WekeepLink { state: WekeepState; skus: string[] }

/** 구성표 이름 비교: 판매 구성표와 같은 규칙(띄어쓰기·대소문자 무시) */
const nameKey = (s: string | null | undefined) => productKey(s);

/**
 * 판매 상품 → 구성표(sale_product → component) → 위킵 매칭표(component → sku_no). 나오면 「연결」.
 * 안 나오고 위킵 매칭표 product_code = 품목코드면 「추정」. 둘 다 없으면 「미연결」. 밸런스랩은 위킵에 없어 「해당 없음」.
 * 기본 품목 이름 하나에 SKU 가 여럿이면 전부 보여 준다.
 */
export function wekeepLinkIndex(components: readonly ComponentLink[], skus: readonly SkuLink[]): (r: Pick<PmRow, "brand_key" | "product" | "code" | "category" | "brand_ko">) => WekeepLink {
  const skuByComponent = new Map<string, string[]>();
  const skuByCode = new Map<string, string[]>();
  for (const s of skus) {
    if (s.exclude || !s.sku_no) continue;
    if (s.component) {
      const k = nameKey(s.component);
      skuByComponent.set(k, [...(skuByComponent.get(k) ?? []), s.sku_no]);
    }
    if (s.product_code && s.product_code.trim()) {
      const k = s.product_code.trim().toUpperCase();
      skuByCode.set(k, [...(skuByCode.get(k) ?? []), s.sku_no]);
    }
  }
  const compBySale = new Map<string, string[]>();
  for (const c of components) {
    const k = `${c.brand}|${nameKey(c.sale_product)}`;
    compBySale.set(k, [...(compBySale.get(k) ?? []), c.component]);
  }
  return (r) => {
    const brand = r.brand_key ?? brandKeyOf(r.category, r.brand_ko);
    if (brand === "balancelab") return { state: "na", skus: [] };
    const comps = brand ? compBySale.get(`${brand}|${nameKey(r.product)}`) ?? [] : [];
    // 구성표에 없는 판매 상품은 그 이름 자체가 기본 품목일 수 있다(구성표는 묶음·세트만 적는다)
    const names = comps.length ? comps : [r.product];
    const found = Array.from(new Set(names.flatMap((n) => skuByComponent.get(nameKey(n)) ?? []))).sort();
    if (found.length) return { state: "linked", skus: found };
    const byCode = r.code ? skuByCode.get(r.code.trim().toUpperCase()) ?? [] : [];
    if (byCode.length) return { state: "guess", skus: Array.from(new Set(byCode)).sort() };
    return { state: "none", skus: [] };
  };
}

// ── 내려받기(CSV, 수식 주입 막기) ──────────────────────────

/** = + - @ 탭·CR 로 시작하는 칸은 앞에 작은따옴표를 붙여 글자로 둔다. 숫자만인 칸(상품번호)은 그대로 */
export function csvCell(v: unknown): string {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCsv(rows: readonly PmRow[]): string {
  const head = ["시트 행", ...PM_COL_LABELS, "브랜드", "사용", "시트 상태", "메모"];
  const lines = [head.map(csvCell).join(",")];
  for (const r of bySheetRow(rows)) {
    const key = (r.brand_key ?? brandKeyOf(r.category, r.brand_ko)) as BrandKey | null;
    lines.push([String(r.sheet_row), ...rowValues(r), key ? BRAND_LABEL[key] : "미분류", r.active ? "사용" : "사용 안 함", SHEET_STATE_LABEL[r.sheet_state], r.note ?? ""].map(csvCell).join(","));
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export const SHEET_STATE_LABEL: Record<SheetState, string> = { synced: "시트와 같음", pending: "시트에 못 씀", conflict: "충돌" };

/** 바뀐 칸 이름 목록(이력 보기) */
export function diffLabels(before: readonly unknown[] | null, after: readonly unknown[] | null): string[] {
  const a = toRow7(before), b = toRow7(after);
  return PM_COL_LABELS.filter((_, i) => a[i] !== b[i]);
}

/** DB 오류 → 409(겹침) 판정. 부분 유일 색인(code)·sheet_row 겹침 */
export const isUniqueViolation = (e: { code?: string } | null | undefined): boolean => !!e && e.code === "23505";

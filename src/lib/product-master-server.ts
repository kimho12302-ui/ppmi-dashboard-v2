// 제품 정본 표 서버 연결 (2026-12-04). 규칙 src/lib/product-master-core.ts, 흐름 product-master-flow.ts, 표 docs/sql/2026-12-04-product-master.sql.
// ★ 이 표 둘(product_master · product_master_log)은 관리자 키로만 만진다(src/lib/supabase-admin.ts).
//
// 스위치(서로 독립, 설계 8절 단계)
//   PRODUCT_MASTER_SOURCE=db   2단계: 광고·사입 화면 찾기 표를 정본 표에서. 없거나 다른 값이면 빌드에 묶인 json(되돌리기)
//   PRODUCT_MASTER_WRITE=on    3단계: 화면 추가·수정, 시트 되쓰기, 「새 품목 등록」 정본 길, 코드 상자·매출 업로드 정본 표 읽기
//   1단계(SQL + seed + 읽기 전용 화면 + 「시트에서 다시 가져오기」)는 스위치 없이 열린다(정본은 아직 시트).
//
// 로컬 화면 확인용: PRODUCT_MASTER_MOCK_FILE 에 시트 사본 JSON({rows:[[A..G], ...]}, 0번 = 1행) 경로를 주면
//   DB·시트 대신 메모리 표를 쓴다(쓰기도 메모리에만). NODE_ENV=production 이면 무시한다. 배포 환경에 넣지 말 것.
import "server-only";
import { readFileSync } from "node:fs";
import json from "./product-master.json";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { supabase } from "@/lib/supabase";
import { isMissingTable } from "@/lib/bl-pnl";
import { isPermissionDenied, WRONG_KEY_MESSAGE } from "@/lib/review-cs-core";
import { PRODUCT_LIST_GID, STATS_SHEET_ID } from "@/lib/sales-match-core";
import { sheetsClient } from "@/lib/sales-match";
import { loadComponentRows } from "@/lib/product-components-server";
import {
  PM_LOG_TABLE, PM_SETUP_MESSAGE, PM_TABLE, planSeed, productListFromRows, wekeepLinkIndex,
  type MasterExport, type PmListItem, type PmLogEntry, type PmRow, type SkuLink, type WekeepLink,
} from "@/lib/product-master-core";
import type { DbErr, MasterDeps, Res } from "@/lib/product-master-flow";
import { makeSheetIo, type SheetsLike } from "@/lib/product-master-sheet";
import { chooseLookups, readFlags, type LookupResult } from "@/lib/product-master-read";

export const PM_KEY_MISSING_MESSAGE = "관리자 키 없음 (Vercel 환경변수 SUPABASE_SERVICE_ROLE_KEY). 제품 목록 표는 관리자 키로만 읽습니다";
const PAGE = 1000;

export function masterFlags() {
  return readFlags(process.env);
}

/** 표 없음·키 잘못이면 「설정 필요」 사유 */
export function pmSetupWhy(error: DbErr | null | undefined): string | null {
  if (isMissingTable(error as { code?: string })) return PM_SETUP_MESSAGE;
  if (isPermissionDenied(error as { code?: string; message: string })) return WRONG_KEY_MESSAGE;
  return null;
}

// ── 로컬 모의(메모리) ───────────────────────────────────

interface MockState { rows: PmRow[]; grid: string[][]; logs: (PmLogEntry & { id: number; at: string })[]; nextId: number; tick: number }
let mock: MockState | null = null;

function mockFile(): string | null {
  if (process.env.NODE_ENV === "production") return null;
  const f = process.env.PRODUCT_MASTER_MOCK_FILE;
  return f && f.trim() ? f.trim() : null;
}
export const isMockMode = (): boolean => mockFile() !== null;

function mockState(): MockState {
  if (mock) return mock;
  const file = mockFile() as string;
  // sheetEdits: 옮긴 뒤 시트만 바뀐 것처럼 보이게(화면의 충돌·대기·시트에만 있는 줄 확인용) [{row, col(0=A), value}]
  const raw = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, "")) as { rows: string[][]; sheetEdits?: { row: number; col: number; value: string }[] };
  const grid = Array.from({ length: 1000 }, (_, i) => Array.from({ length: 7 }, (_, j) => String(raw.rows[i]?.[j] ?? "")));
  const rows = planSeed(grid, "모의").rows.map((r, i) => ({ ...r, id: i + 1, updated_at: new Date(Date.UTC(2026, 11, 4)).toISOString() })) as PmRow[];
  for (const e of raw.sheetEdits ?? []) if (grid[e.row - 1] && e.col >= 0 && e.col < 7) grid[e.row - 1][e.col] = String(e.value);
  mock = { rows, grid, logs: [], nextId: rows.length + 1, tick: 0 };
  return mock;
}

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

function mockDeps(): MasterDeps {
  const st = mockState();
  return {
    list: async () => ({ data: clone(st.rows), error: null }),
    insert: async (ins) => {
      for (const r of ins) {
        if (st.rows.some((x) => x.sheet_row === r.sheet_row) || (r.code && st.rows.some((x) => (x.code ?? "").toUpperCase() === r.code!.toUpperCase()))) {
          return { data: null, error: { code: "23505", message: "duplicate key value" } };
        }
      }
      const made = ins.map((r) => ({ ...r, id: st.nextId++, updated_at: new Date(Date.now() + ++st.tick).toISOString() })) as PmRow[];
      st.rows = [...st.rows, ...made];
      return { data: clone(made), error: null };
    },
    update: async (id, patch, expected) => {
      const cur = st.rows.find((r) => r.id === id);
      if (!cur) return { data: null, error: null };
      if (expected && cur.updated_at !== expected) return { data: null, error: null };
      const next = { ...cur, ...patch, updated_at: new Date(Date.now() + ++st.tick).toISOString() };
      st.rows = st.rows.map((r) => (r.id === id ? next : r));
      return { data: clone(next), error: null };
    },
    log: async (entries) => {
      for (const e of entries) st.logs.push({ ...e, id: st.logs.length + 1, at: new Date().toISOString() });
      return { error: null };
    },
    readSheet: async () => ({ rows: clone(st.grid), gridRowCount: 1000 }),
    readRow: async (row) => clone(st.grid[row - 1] ?? []),
    writeRow: async (row, values) => {
      // 메모리 시트에만 쓴다(실제 시트 아님)
      st.grid[row - 1] = [...values];
    },
    now: () => new Date().toISOString(),
  };
}

// ── 실제 DB·시트 ───────────────────────────────────────

const ROW_COLUMNS = "id,sheet_row,code,category,brand_ko,lineup,product,coupang_pid,smartstore_ad_pid,brand_key,active,sheet_state,sheet_snapshot,note,updated_at,updated_by";

const normalize = (r: Record<string, unknown>): PmRow => ({
  ...(r as unknown as PmRow),
  id: Number(r.id),
  sheet_row: Number(r.sheet_row),
  sheet_snapshot: Array.isArray(r.sheet_snapshot) ? (r.sheet_snapshot as unknown[]).map((c) => String(c ?? "")) : ["", "", "", "", "", "", ""],
});

function dbDeps(): MasterDeps | null {
  const db = getSupabaseAdmin();
  if (!db) return null;
  const io = makeSheetIo(STATS_SHEET_ID, PRODUCT_LIST_GID, () => sheetsClient(false) as unknown as SheetsLike, () => sheetsClient(true) as unknown as SheetsLike);
  return {
    list: async () => {
      const out: PmRow[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await db.from(PM_TABLE).select(ROW_COLUMNS).order("sheet_row").order("id").range(from, from + PAGE - 1);
        if (error) return { data: null, error };
        out.push(...((data ?? []) as Record<string, unknown>[]).map(normalize));
        if (!data || data.length < PAGE) return { data: out, error: null };
      }
    },
    insert: async (rows) => {
      const { data, error } = await db.from(PM_TABLE).insert(rows).select(ROW_COLUMNS);
      if (error) return { data: null, error };
      return { data: ((data ?? []) as Record<string, unknown>[]).map(normalize).sort((a, b) => a.sheet_row - b.sheet_row), error: null };
    },
    update: async (id, patch, expected) => {
      let q = db.from(PM_TABLE).update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
      if (expected) q = q.eq("updated_at", expected);
      const { data, error } = await q.select(ROW_COLUMNS).maybeSingle();
      if (error) return { data: null, error };
      return { data: data ? normalize(data as Record<string, unknown>) : null, error: null };
    },
    log: async (entries) => {
      const { error } = await db.from(PM_LOG_TABLE).insert(entries.map((e) => ({ ...e, note: e.note ?? null })));
      return { error };
    },
    readSheet: io.readSheet,
    readRow: io.readRow,
    writeRow: io.writeRow,
    now: () => new Date().toISOString(),
  };
}

/** 흐름이 쓰는 연결. 관리자 키가 없으면 null(라우트가 「설정 필요」로 답한다) */
export function masterDeps(): MasterDeps | null {
  return isMockMode() ? mockDeps() : dbDeps();
}

/** 정본 표 줄 전부(sheet_row 순) */
export async function listMasterRows(): Promise<Res<PmRow[]>> {
  const deps = masterDeps();
  if (!deps) return { data: null, error: { code: "KEY_MISSING", message: PM_KEY_MISSING_MESSAGE } };
  return deps.list();
}

// ── 광고·사입 화면 찾기 표 ──────────────────────────────

/** 요청 처음에 한 번 부른다. 실패하면 {ok:false}. 라우트는 빈 표로 계산하지 말고 알림 + 캐시하지 않기 */
export function loadMasterLookups(): Promise<LookupResult> {
  return chooseLookups(masterFlags().source, json as unknown as MasterExport, listMasterRows);
}

// ── 판매입력 코드 상자 · 매출 업로드(3단계) ───────────────

/**
 * 정본 표 → 코드 목록(시트 A3:E1000 읽기와 같은 모양). 못 읽으면 throw.
 * includeInactive: 매출 업로드는 true(과거 코드가 「미등록」으로 막히지 않게), 고르기 상자는 false.
 */
export async function readProductListFromMaster(includeInactive: boolean): Promise<PmListItem[]> {
  const r = await listMasterRows();
  if (r.error) throw new Error(`제품 목록 표를 못 읽었습니다: ${pmSetupWhy(r.error) ?? r.error.message ?? ""}`);
  if (r.data.length === 0) throw new Error("제품 목록 표가 비어 있습니다(옮기기 전). PRODUCT_MASTER_WRITE 를 끄거나 seed 를 먼저 하세요");
  return productListFromRows(r.data, includeInactive);
}

// ── 화면 보조 ─────────────────────────────────────────

/** 이 이름으로 팔린 판매 원장 줄 수(이름 바꾸기 확인용). 못 세면 null */
export async function salesCountOf(product: string): Promise<number | null> {
  if (isMockMode()) return null;
  const { count, error } = await supabase.from("product_sales").select("product", { count: "exact", head: true }).eq("product", product);
  return error ? null : count ?? 0;
}

/** 위킵 SKU 연결 판정기(구성표 · 위킵 매칭표는 src/lib/supabase.ts 로 읽는 표). 못 읽으면 null + 사유 */
export async function loadWekeepLinker(): Promise<{ link: ((r: PmRow) => WekeepLink) | null; error: string | null }> {
  if (isMockMode()) return { link: null, error: "로컬 모의 모드라 위킵 연결은 계산하지 않습니다" };
  try {
    const [components, skus] = await Promise.all([
      loadComponentRows(),
      supabase.from("wekeep_sku_map").select("sku_no,component,product_code,exclude").limit(5000),
    ]);
    if (skus.error) return { link: null, error: `위킵 매칭표 읽기 실패: ${skus.error.message}` };
    return { link: wekeepLinkIndex(components, (skus.data ?? []) as SkuLink[]), error: null };
  } catch (e) {
    return { link: null, error: `구성표 읽기 실패: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** 한 줄의 바뀐 이력(최근 순) */
export async function readLog(masterId: number): Promise<{ data: (PmLogEntry & { id: number; at: string })[]; error: string | null }> {
  if (isMockMode()) return { data: mockState().logs.filter((l) => l.master_id === masterId).reverse(), error: null };
  const db = getSupabaseAdmin();
  if (!db) return { data: [], error: PM_KEY_MISSING_MESSAGE };
  const { data, error } = await db.from(PM_LOG_TABLE).select("id,at,actor,master_id,kind,before,after,note").eq("master_id", masterId).order("at", { ascending: false }).limit(200);
  if (error) return { data: [], error: pmSetupWhy(error) ?? error.message };
  return { data: (data ?? []) as (PmLogEntry & { id: number; at: string })[], error: null };
}

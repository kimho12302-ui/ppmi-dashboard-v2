// 제품 정본 표 흐름 (2026-12-04). DB·시트는 deps 로 받는다(시험은 가짜를 넘긴다, 실제 시트에 안 쓴다).
// 규칙은 src/lib/product-master-core.ts. 라우트 src/app/api/product-master/*, 서버 연결 src/lib/product-master-server.ts.
//
// 되쓰기(설계 5-2)
//   1) 행 자리: 기존 줄은 sheet_row 그대로, 새 줄은 max(시트 마지막 값 행, DB 최대 sheet_row) + 1. 1000행 넘으면 막는다
//   2) 쓰는 범위: 그 행 A~G 만, RAW. 행 삽입·삭제·정렬 없음(시트 쓰기 함수는 deps.writeRow 하나, 범위 검사는 서버 쪽 sheetWriteRange)
//   3) 삭제 없음: 「사용 안 함」은 active 만 끈다
//   4) 쓰기 직전 그 행을 읽어 sheet_snapshot 과 비교. 다르면 안 쓰고 conflict
//   5) 쓰기 실패: DB 저장은 유지, pending. 「다시 쓰기」로 복구
//   6) 쓴 뒤 다시 읽어 같은지 확인
import {
  checkField,
  PM_NOT_SEEDED_MESSAGE, PM_WRITE_OFF_MESSAGE, assertSheetValues, brandKeyOf, checkAddRules, checkUpdateRules, compareWithSheet,
  isBlank7, isUniqueViolation, patchFromValues, planImport, planNewRow, planSeed, rowValues, same7, toRow7, validateAdd, validateUpdate,
  BLANK7,
  productListFromRows,
  type PmFields, type PmInsert, type PmLogEntry, type PmRow, type Row7, type SheetCompare, type SheetState,
} from "./product-master-core";
import type { MasterRegisterPort } from "./sales-product-register";

export interface DbErr { code?: string; message?: string }
export type Res<T> = { data: T; error: null } | { data: null; error: DbErr };
export type Outcome = { status: number; body: Record<string, unknown> };

export interface SheetGrid {
  /** 「상품 목록」 A1:G1000 값(0번 = 1행) */
  rows: string[][];
  /** 탭 전체 행 수. 모르면 null */
  gridRowCount: number | null;
}

export interface MasterDeps {
  list(): Promise<Res<PmRow[]>>;
  insert(rows: PmInsert[]): Promise<Res<PmRow[]>>;
  /** expectedUpdatedAt 이 있으면 그 값일 때만 고친다(없으면 null 돌려줌) */
  update(id: number, patch: Partial<PmRow>, expectedUpdatedAt?: string | null): Promise<Res<PmRow | null>>;
  log(entries: PmLogEntry[]): Promise<{ error: DbErr | null }>;
  /** 못 읽으면 throw */
  readSheet(): Promise<SheetGrid>;
  /** 한 행 A~G. 못 읽으면 throw */
  readRow(row: number): Promise<string[]>;
  /** 한 행 A~G 일곱 칸 RAW. 실패하면 throw */
  writeRow(row: number, values: readonly string[]): Promise<void>;
  now(): string;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fail = (status: number, error: string, extra: Record<string, unknown> = {}): Outcome => ({ status, body: { ok: false, error, ...extra } });
const dbFail = (step: string, e: DbErr | null | undefined): Outcome =>
  isUniqueViolation(e) ? fail(409, `${step}: 같은 품목코드나 같은 시트 행이 이미 있습니다`, { duplicate: true }) : fail(500, `${step} 실패: ${e?.message ?? "알 수 없음"}`);

async function writeLog(deps: MasterDeps, entries: PmLogEntry[], warnings: string[]): Promise<void> {
  if (!entries.length) return;
  const { error } = await deps.log(entries);
  if (error) warnings.push(`이력 저장 실패(값 저장은 됨): ${error.message ?? ""}`);
}

// ── seed ─────────────────────────────────────────────

/**
 * 시트 → 빈 표 처음 옮기기. preview=true(기본) 면 줄 수만 세고 쓰지 않는다.
 * 표에 줄이 하나라도 있으면 거부한다(한 번만). 실행 시점의 시트를 읽는다(사본 파일이 아니라).
 */
export async function runSeed(deps: MasterDeps, body: unknown, actor: string | null): Promise<Outcome> {
  const preview = !(body && typeof body === "object" && (body as { preview?: unknown }).preview === false);
  const expectRows = body && typeof body === "object" ? (body as { expectRows?: unknown }).expectRows : undefined;
  if (!preview && (typeof expectRows !== "number" || !Number.isInteger(expectRows))) {
    return fail(400, "넣기에는 expectRows(미리보기에서 확인한 줄 수)가 필요합니다. 먼저 {} 로 미리보기를 하세요");
  }
  const cur = await deps.list();
  if (cur.error) return dbFail("제품 목록 표 읽기", cur.error);
  if (cur.data.length > 0) return fail(409, `제품 목록 표에 이미 ${cur.data.length}줄이 있습니다. 옮기기는 빈 표에서 한 번만 합니다`, { alreadySeeded: true });
  let grid: SheetGrid;
  try {
    grid = await deps.readSheet();
  } catch (e) {
    return fail(502, `통계 시트 「상품 목록」을 못 읽었습니다: ${errText(e)}`);
  }
  const plan = planSeed(grid.rows, actor);
  const summary = { counts: plan.counts, errors: plan.errors, warnings: plan.warnings };
  if (plan.errors.length) return fail(409, `옮길 수 없는 줄이 있습니다: ${plan.errors[0]}`, { preview, ...summary });
  if (preview) return { status: 200, body: { ok: true, preview: true, ...summary, note: `미리보기입니다. 줄 수를 시트와 대조한 뒤 {"preview":false,"expectRows":${plan.counts.rows}} 로 다시 부르면 넣습니다` } };
  if (expectRows !== plan.counts.rows) {
    return fail(409, `시트 줄 수가 ${plan.counts.rows}줄로 미리보기 때(${String(expectRows)}줄)와 다릅니다. 다시 미리보기를 하세요`, { ...summary, countMismatch: true });
  }
  const ins = await deps.insert(plan.rows);
  if (ins.error) return dbFail("제품 목록 넣기", ins.error);
  const warnings: string[] = [];
  await writeLog(deps, ins.data.map((r) => ({ master_id: r.id, kind: "sheet_import" as const, actor, before: null, after: rowValues(r), note: "처음 옮기기" })), warnings);
  return { status: 200, body: { ok: true, preview: false, inserted: ins.data.length, ...summary, logWarnings: warnings } };
}

// ── 시트 대조(읽기만) ──────────────────────────────────

export interface StatusView {
  rows: PmRow[];
  compare: SheetCompare | null;
  sheetError: string | null;
}

/** 화면 열 때: DB 전부 + 시트 대조. 시트를 못 읽으면 DB 만(대조 없음) */
export async function loadWithCompare(deps: MasterDeps): Promise<Res<StatusView>> {
  const cur = await deps.list();
  if (cur.error) return { data: null, error: cur.error };
  try {
    const grid = await deps.readSheet();
    return { data: { rows: cur.data, compare: compareWithSheet(cur.data, grid.rows), sheetError: null }, error: null };
  } catch (e) {
    return { data: { rows: cur.data, compare: null, sheetError: errText(e) }, error: null };
  }
}

// ── 시트에서 다시 가져오기 ──────────────────────────────

/**
 * writeOn=false(1·2단계, 시트가 정본): 시트 → DB 줄 단위로 덮는다. 시트에 없는 DB 줄은 안 지운다.
 * writeOn=true(3단계, DB 가 정본): 시트에만 있는 줄만 넣는다(기존 줄은 충돌 처리로 줄마다 고른다).
 * 어느 쪽이든 pending·conflict 줄은 덮지 않고 목록으로 돌려준다.
 */
export async function importFromSheet(deps: MasterDeps, actor: string | null, writeOn: boolean): Promise<Outcome> {
  const cur = await deps.list();
  if (cur.error) return dbFail("제품 목록 표 읽기", cur.error);
  if (cur.data.length === 0) return fail(409, PM_NOT_SEEDED_MESSAGE, { notSeeded: true });
  let grid: SheetGrid;
  try {
    grid = await deps.readSheet();
  } catch (e) {
    return fail(502, `통계 시트 「상품 목록」을 못 읽었습니다: ${errText(e)}`);
  }
  const plan = planImport(cur.data, grid.rows, actor, writeOn);
  const warnings: string[] = [];
  const logs: PmLogEntry[] = [];
  let inserted = 0, updated = 0;
  // 순서: ① 코드를 바꾸는 줄은 옛 코드를 먼저 비운다(두 줄이 코드를 맞바꿔도 겹침 오류가 안 나게)
  //       ② 기존 줄 고치기 ③ 시트에만 있는 줄 넣기(옛 줄이 놓은 코드를 새 줄이 가져가는 경우)
  // 읽은 뒤 다른 요청(동시에 연 화면·크론)이 먼저 고친 줄은 건너뛴다(updated_at 조건)
  const seenAt = new Map<number, string | null>(cur.data.map((r) => [r.id, r.updated_at]));
  const freed = new Set<number>();
  for (const u of plan.updates) {
    const fromCode = u.before[0], toCode = u.after[0];
    if (fromCode && fromCode !== toCode) {
      const res = await deps.update(u.id, { code: null }, seenAt.get(u.id) ?? null);
      if (res.error) { warnings.push(`${u.row}행 옛 코드 비우기 실패: ${res.error.message ?? ""}`); continue; }
      if (!res.data) continue;
      seenAt.set(u.id, res.data.updated_at);
      freed.add(u.id);
    }
  }
  for (const u of plan.updates) {
    if (u.before[0] && u.before[0] !== u.after[0] && !freed.has(u.id)) continue;
    const res = await deps.update(u.id, u.patch, seenAt.get(u.id) ?? null);
    if (res.error) { warnings.push(`${u.row}행 가져오기 실패: ${res.error.message ?? ""}`); continue; }
    if (!res.data) continue;
    updated++;
    logs.push({ master_id: u.id, kind: "sheet_import", actor, before: u.before, after: u.after });
  }
  if (plan.inserts.length) {
    const ins = await deps.insert(plan.inserts);
    if (ins.error) {
      await writeLog(deps, logs, warnings);
      return dbFail("시트에만 있는 줄 넣기", ins.error);
    }
    inserted = ins.data.length;
    for (const r of ins.data) logs.push({ master_id: r.id, kind: "sheet_import", actor, before: null, after: rowValues(r) });
  }
  await writeLog(deps, logs, warnings);
  return {
    status: 200,
    body: { ok: true, inserted, updated, skipped: plan.skipped, blankInSheet: plan.blankInSheet, warnings, mode: writeOn ? "sheet-only-rows" : "overwrite" },
  };
}

// ── 되쓰기 ────────────────────────────────────────────

export interface WriteBackResult { state: SheetState; message: string | null }

/**
 * 한 줄을 시트 그 행 A~G 에 되쓴다. 쓰기 직전 그 행이 snapshot 과 같을 때만 쓴다.
 * 이미 시트가 DB 값과 같으면 쓰지 않고 synced 로 맞춘다.
 */
export async function writeBack(deps: MasterDeps, row: PmRow, actor: string | null, warnings: string[]): Promise<WriteBackResult> {
  const values = rowValues(row);
  const logs: PmLogEntry[] = [];
  const setState = async (state: SheetState, snapshot: Row7 | null) => {
    const patch: Partial<PmRow> = { sheet_state: state, ...(snapshot ? { sheet_snapshot: [...snapshot] } : {}) };
    const r = await deps.update(row.id, patch);
    if (r.error) warnings.push(`${row.sheet_row}행 시트 상태 저장 실패: ${r.error.message ?? ""}`);
  };
  let now: Row7;
  try {
    now = toRow7(await deps.readRow(row.sheet_row));
  } catch (e) {
    await setState("pending", null);
    return { state: "pending", message: `${row.sheet_row}행을 못 읽어 시트에 쓰지 않았습니다(다시 쓰기 대기): ${errText(e)}` };
  }
  if (same7(now, values)) {
    await setState("synced", values);
    return { state: "synced", message: null };
  }
  // 시트 행이 통째로 비었으면 사람이 고친 값이 없으므로 다시 쓸 수 있다(설계 5-3 다시 쓰기 후보)
  if (!same7(now, row.sheet_snapshot) && !isBlank7(now)) {
    await setState("conflict", null);
    logs.push({ master_id: row.id, kind: "conflict", actor, before: now, after: values, note: "시트가 사람 손으로 바뀌어 덮지 않음" });
    await writeLog(deps, logs, warnings);
    return { state: "conflict", message: `${row.sheet_row}행 시트 값이 마지막으로 맞춘 값과 다릅니다(사람이 고친 것으로 봄). 덮지 않았습니다. 「시트 값으로 맞추기」나 「대시보드 값으로 시트 덮기」를 고르세요` };
  }
  try {
    await deps.writeRow(row.sheet_row, assertSheetValues(values));
  } catch (e) {
    await setState("pending", null);
    return { state: "pending", message: `${row.sheet_row}행 시트 쓰기 실패(대시보드 저장은 됨, 다시 쓰기 대기): ${errText(e)}` };
  }
  let back: Row7 | null = null;
  try {
    back = toRow7(await deps.readRow(row.sheet_row));
  } catch (e) {
    warnings.push(`${row.sheet_row}행 다시 읽기 실패(썼을 수 있음, 다음 대조 때 확인): ${errText(e)}`);
  }
  if (back && !same7(back, values)) {
    await setState("conflict", null);
    logs.push({ master_id: row.id, kind: "conflict", actor, before: back, after: values, note: "쓴 뒤 다시 읽은 값이 다름" });
    await writeLog(deps, logs, warnings);
    return { state: "conflict", message: `${row.sheet_row}행을 쓴 뒤 다시 읽어 보니 값이 다릅니다(다른 사람이 같은 줄에 썼을 수 있음)` };
  }
  if (!back) {
    await setState("pending", null);
    return { state: "pending", message: `${row.sheet_row}행을 썼지만 확인을 못 했습니다(다시 쓰기 대기)` };
  }
  await setState("synced", values);
  logs.push({ master_id: row.id, kind: "sheet_write", actor, before: now, after: values });
  await writeLog(deps, logs, warnings);
  return { state: "synced", message: null };
}

// ── 추가 · 수정 · 사용 안 함 ────────────────────────────

/** 새 줄. DB 에 pending 으로 넣고(정본) 시트 되쓰기. dryRun 이면 행 번호만 */
export async function addRow(deps: MasterDeps, body: unknown, actor: string | null): Promise<Outcome> {
  const v = validateAdd(body);
  if (!v.ok) return fail(400, v.error);
  const input = v.value;
  const cur = await deps.list();
  if (cur.error) return dbFail("제품 목록 표 읽기", cur.error);
  if (cur.data.length === 0) return fail(409, PM_NOT_SEEDED_MESSAGE, { notSeeded: true });

  const warnings: string[] = [];
  let grid: SheetGrid;
  try {
    grid = await deps.readSheet();
  } catch (e) {
    // 시트를 못 읽으면 새 줄이 들어갈 행을 못 정한다(사람이 시트에 넣은 줄과 겹칠 수 있다). 넣지 않는다
    return fail(502, `통계 시트 「상품 목록」을 못 읽어 새 줄이 들어갈 행을 정하지 못했습니다. 아무것도 넣지 않았습니다. 잠시 뒤 다시 하세요: ${errText(e)}`, { sheetReadFailed: true });
  }
  const plan = planNewRow(cur.data, grid.rows, grid.gridRowCount);
  if (!plan.ok) return fail(409, plan.error);
  const rules = checkAddRules(cur.data, input, plan.value);
  if (!rules.ok) return fail(rules.status, rules.error, rules.extra);
  warnings.push(...rules.warnings);
  const f = input.fields;
  if (input.dryRun) return { status: 200, body: { ok: true, dryRun: true, wouldWrite: { row: plan.value, values: rowValues({ ...f, code: f.code || null }) }, warnings } };

  const ins = await deps.insert([{
    sheet_row: plan.value, code: f.code || null, category: f.category, brand_ko: f.brand_ko, lineup: f.lineup, product: f.product,
    coupang_pid: f.coupang_pid, smartstore_ad_pid: f.smartstore_ad_pid, brand_key: brandKeyOf(f.category, f.brand_ko),
    active: true, sheet_state: "pending", sheet_snapshot: [...BLANK7], note: input.note, updated_by: actor,
  }]);
  if (ins.error) return dbFail("제품 목록에 줄 넣기", ins.error);
  const row = ins.data[0];
  await writeLog(deps, [{ master_id: row.id, kind: "add", actor, before: null, after: rowValues(row) }], warnings);
  const wb = await writeBack(deps, row, actor, warnings);
  if (wb.message) warnings.push(wb.message);
  return { status: 200, body: { ok: true, row: { ...row, sheet_state: wb.state }, sheetState: wb.state, warnings } };
}

/** 수정. 이름은 확인 뒤에만, 있는 코드는 못 바꿈(설계 5-4). salesCount = 그 이름으로 팔린 기록 수(모르면 null) */
export async function updateRow(deps: MasterDeps, body: unknown, actor: string | null, salesCount: (product: string) => Promise<number | null>): Promise<Outcome> {
  const v = validateUpdate(body);
  if (!v.ok) return fail(400, v.error);
  const input = v.value;
  const cur = await deps.list();
  if (cur.error) return dbFail("제품 목록 표 읽기", cur.error);
  const row = cur.data.find((r) => r.id === input.id);
  if (!row) return fail(404, "없는 줄입니다");
  const needCount = input.patch.product !== undefined && input.patch.product !== row.product;
  const count = needCount ? await salesCount(row.product).catch(() => null) : null;
  const rules = checkUpdateRules(cur.data, row, input, count);
  if (!rules.ok) return fail(rules.status, rules.error, rules.extra);
  const changed = rules.changed as Partial<PmFields>;
  const warnings = [...rules.warnings];
  const noteChanged = input.note !== undefined && input.note !== row.note;
  if (Object.keys(changed).length === 0 && !noteChanged) return { status: 200, body: { ok: true, unchanged: true, row, warnings } };

  const next = { ...row, ...changed, code: changed.code !== undefined ? changed.code || null : row.code };
  const valuesChanged = Object.keys(changed).length > 0;
  const patch: Partial<PmRow> = {
    ...(valuesChanged ? {
      code: next.code, category: next.category, brand_ko: next.brand_ko, lineup: next.lineup, product: next.product,
      coupang_pid: next.coupang_pid, smartstore_ad_pid: next.smartstore_ad_pid,
      brand_key: brandKeyOf(next.category, next.brand_ko), sheet_state: "pending" as SheetState,
    } : {}),
    ...(noteChanged ? { note: input.note ?? null } : {}),
    updated_by: actor,
  };
  const up = await deps.update(row.id, patch, input.expectedUpdatedAt ?? row.updated_at);
  if (up.error) return dbFail("제품 목록 고치기", up.error);
  if (!up.data) return fail(409, "그새 다른 사람이 이 줄을 고쳤습니다. 목록을 다시 읽고 하세요", { stale: true });
  const noteLog = noteChanged ? `메모: ${row.note || "(없음)"} → ${input.note || "(없음)"}` : null;
  if (!valuesChanged) {
    await writeLog(deps, [{ master_id: row.id, kind: "update", actor, before: rowValues(row), after: rowValues(up.data), note: noteLog }], warnings);
    return { status: 200, body: { ok: true, row: up.data, warnings } };
  }
  await writeLog(deps, [{ master_id: row.id, kind: "update", actor, before: rowValues(row), after: rowValues(up.data), note: noteLog }], warnings);
  const wb = await writeBack(deps, up.data, actor, warnings);
  if (wb.message) warnings.push(wb.message);
  return { status: 200, body: { ok: true, row: { ...up.data, sheet_state: wb.state }, sheetState: wb.state, warnings } };
}

/** 사용 안 함·되살리기. DB 의 active 만 바꾼다. 시트 줄은 그대로(과거 판매가 그 코드를 찾는다) */
export async function setActive(deps: MasterDeps, body: unknown, actor: string | null): Promise<Outcome> {
  const b = (body && typeof body === "object" ? body : {}) as { id?: unknown; active?: unknown };
  const id = Number(b.id);
  if (!Number.isInteger(id) || id <= 0) return fail(400, "id 가 없습니다");
  if (typeof b.active !== "boolean") return fail(400, "active 는 true/false 여야 합니다");
  const cur = await deps.list();
  if (cur.error) return dbFail("제품 목록 표 읽기", cur.error);
  const row = cur.data.find((r) => r.id === id);
  if (!row) return fail(404, "없는 줄입니다");
  if (row.active === b.active) return { status: 200, body: { ok: true, unchanged: true, row } };
  const up = await deps.update(id, { active: b.active, updated_by: actor });
  if (up.error) return dbFail("사용 여부 바꾸기", up.error);
  const warnings: string[] = [];
  await writeLog(deps, [{ master_id: id, kind: b.active ? "reactivate" : "deactivate", actor, before: rowValues(row), after: rowValues(row) }], warnings);
  return { status: 200, body: { ok: true, row: up.data, warnings } };
}

/** pending 줄 전부(또는 고른 id) 다시 쓰기 */
export async function retryPending(deps: MasterDeps, body: unknown, actor: string | null): Promise<Outcome> {
  const cur = await deps.list();
  if (cur.error) return dbFail("제품 목록 표 읽기", cur.error);
  const ids = body && typeof body === "object" && Array.isArray((body as { ids?: unknown }).ids) ? new Set(((body as { ids: unknown[] }).ids).map(Number)) : null;
  const targets = cur.data.filter((r) => r.sheet_state === "pending" && (!ids || ids.has(r.id))).sort((a, b) => a.sheet_row - b.sheet_row);
  const warnings: string[] = [];
  const results: { id: number; row: number; state: SheetState; message: string | null }[] = [];
  for (const r of targets) {
    const wb = await writeBack(deps, r, actor, warnings);
    results.push({ id: r.id, row: r.sheet_row, state: wb.state, message: wb.message });
  }
  const left = results.filter((x) => x.state !== "synced").length;
  return { status: 200, body: { ok: true, tried: results.length, synced: results.length - left, left, results, warnings } };
}

/**
 * 충돌 줄 풀기. seenSheet = 화면이 본 시트 값(쓰기 직전 다시 대조해 그새 또 바뀌었으면 409).
 *   take_sheet: 시트 값을 DB 로(코드가 다른 줄과 겹치면 409)
 *   keep_db: 대시보드 값으로 시트를 덮는다(snapshot 을 본 시트 값으로 맞춘 뒤 되쓰기)
 */
export async function resolveConflict(deps: MasterDeps, body: unknown, actor: string | null): Promise<Outcome> {
  const b = (body && typeof body === "object" ? body : {}) as { id?: unknown; choice?: unknown; seenSheet?: unknown; identityConfirmed?: unknown };
  const id = Number(b.id);
  if (!Number.isInteger(id) || id <= 0) return fail(400, "id 가 없습니다");
  if (b.choice !== "take_sheet" && b.choice !== "keep_db") return fail(400, "choice 는 take_sheet 또는 keep_db 여야 합니다");
  if (!Array.isArray(b.seenSheet)) return fail(400, "seenSheet(화면이 본 시트 값 일곱 칸)가 없습니다");
  const seen = toRow7(b.seenSheet);
  const cur = await deps.list();
  if (cur.error) return dbFail("제품 목록 표 읽기", cur.error);
  const row = cur.data.find((r) => r.id === id);
  if (!row) return fail(404, "없는 줄입니다");
  let now: Row7;
  try {
    now = toRow7(await deps.readRow(row.sheet_row));
  } catch (e) {
    return fail(502, `${row.sheet_row}행을 못 읽었습니다: ${errText(e)}`);
  }
  if (!same7(now, seen)) return fail(409, `${row.sheet_row}행 시트 값이 그새 또 바뀌었습니다. 목록을 다시 읽고 고르세요`, { sheetChanged: true, sheet: now });
  const warnings: string[] = [];
  if (b.choice === "take_sheet") {
    if (isBlank7(now)) return fail(409, `${row.sheet_row}행이 시트에서 비어 있습니다. 가져올 값이 없습니다. 「대시보드 값으로 시트 덮기」를 고르세요`);
    if (!now[4]) return fail(409, `${row.sheet_row}행 시트의 제품 이름이 비어 있어 가져오지 않았습니다. 「대시보드 값으로 시트 덮기」를 고르거나 시트를 고친 뒤 다시 하세요`, { badSheetValue: true });
    for (const [i, key] of [[0, "code"], [5, "coupang_pid"], [6, "smartstore_ad_pid"]] as const) {
      const c = checkField(key, now[i]);
      if (!c.ok) return fail(409, `${row.sheet_row}행 시트 값이 형식에 안 맞아 가져오지 않았습니다: ${c.error}`, { badSheetValue: true });
    }
    // 있던 코드를 바꾸거나 이름을 바꾸는 가져오기는 매칭표·판매 원장 연결을 끊는다. 한 번 더 확인해야 한다
    const codeChange = !!row.code && now[0] !== row.code;
    const nameChange = now[4] !== row.product;
    if ((codeChange || nameChange) && b.identityConfirmed !== true) {
      return fail(409, `시트 값이 ${[codeChange ? `품목코드(${row.code} → ${now[0] || "빈칸"})` : "", nameChange ? `제품 이름(${row.product} → ${now[4]})` : ""].filter(Boolean).join("와 ")}을 바꿉니다. 매칭표·판매 기록과 연결이 끊길 수 있습니다. 대시보드에서 확인한 뒤 「바꾸기 확인」을 체크하고 다시 고르세요`, { identityConfirmNeeded: true, codeChange, nameChange });
    }
    if (now[0]) {
      const owner = cur.data.find((r) => r.id !== id && (r.code ?? "").toUpperCase() === now[0].toUpperCase());
      if (owner) return fail(409, `시트 값의 품목코드 ${now[0]} 가 ${owner.sheet_row}행에 이미 있습니다`, { duplicateCode: true });
    }
    const up = await deps.update(id, patchFromValues(now, actor));
    if (up.error) return dbFail("시트 값 가져오기", up.error);
    await writeLog(deps, [{ master_id: id, kind: "sheet_import", actor, before: rowValues(row), after: now, note: "충돌 풀기: 시트 값으로 맞추기" }], warnings);
    return { status: 200, body: { ok: true, row: up.data, sheetState: "synced", warnings } };
  }
  const up = await deps.update(id, { sheet_snapshot: [...now], sheet_state: "pending" });
  if (up.error || !up.data) return dbFail("충돌 풀기", up.error ?? { message: "줄을 못 찾음" });
  const wb = await writeBack(deps, up.data, actor, warnings);
  if (wb.message) warnings.push(wb.message);
  return { status: wb.state === "synced" ? 200 : 409, body: { ok: wb.state === "synced", row: { ...up.data, sheet_state: wb.state }, sheetState: wb.state, warnings, ...(wb.state !== "synced" ? { error: wb.message } : {}) } };
}

/** 쓰기 동작 하나를 고른다. writeOn=false 면 쓰기는 전부 거부(1·2단계), 「시트에서 다시 가져오기」만 받는다 */
export async function runAction(
  deps: MasterDeps, body: unknown, actor: string | null, writeOn: boolean, salesCount: (product: string) => Promise<number | null>,
): Promise<Outcome> {
  const action = body && typeof body === "object" ? (body as { action?: unknown }).action : undefined;
  if (action === "import") return importFromSheet(deps, actor, writeOn);
  if (!writeOn) return fail(403, PM_WRITE_OFF_MESSAGE, { writeOff: true });
  switch (action) {
    case "add": return addRow(deps, body, actor);
    case "update": return updateRow(deps, body, actor, salesCount);
    case "active": return setActive(deps, body, actor);
    case "retry": return retryPending(deps, body, actor);
    case "resolve": return resolveConflict(deps, body, actor);
    default: return fail(400, `모르는 동작: ${String(action)}`);
  }
}

/** 대조 결과로 DB 의 시트 상태 칸만 맞춘다(시트에는 안 쓴다). 3단계에서 화면을 열 때 */
export async function applyStateFixes(deps: MasterDeps, compare: SheetCompare): Promise<string[]> {
  const warnings: string[] = [];
  for (const f of compare.stateFixes) {
    const r = await deps.update(f.id, { sheet_state: f.to, ...(f.snapshot ? { sheet_snapshot: [...f.snapshot] } : {}) });
    if (r.error) warnings.push(`시트 상태 맞추기 실패(id ${f.id}): ${r.error.message ?? ""}`);
  }
  return warnings;
}

/** 「새 품목 등록」(POST /api/sales-match/products)이 정본 표에 쓰는 길 */
export function masterRegisterPort(deps: MasterDeps, actor: string | null): MasterRegisterPort {
  return {
    products: async () => {
      const cur = await deps.list();
      if (cur.error) throw new Error(cur.error.message ?? "제품 목록 표 읽기 실패");
      if (cur.data.length === 0) throw new Error(PM_NOT_SEEDED_MESSAGE);
      const brands = Array.from(new Set(cur.data.map((r) => r.brand_ko.trim()).filter(Boolean)));
      return { items: productListFromRows(cur.data, true), brands };
    },
    planRow: async () => {
      const cur = await deps.list();
      if (cur.error) return { ok: false, error: `제품 목록 표 읽기 실패: ${cur.error.message ?? ""}` };
      let grid: SheetGrid;
      try { grid = await deps.readSheet(); } catch (e) {
        return { ok: false, error: `통계 시트 「상품 목록」을 못 읽어 새 줄이 들어갈 행을 정하지 못했습니다. 잠시 뒤 다시 하세요: ${errText(e)}` };
      }
      return planNewRow(cur.data, grid.rows, grid.gridRowCount);
    },
    add: (fields, newBrandConfirmed) => addRow(deps, { ...fields, newBrandConfirmed }, actor),
  };
}

/**
 * 하루 한 번 대조(크론 GET /api/product-master/sync, 2026-12-04 리뷰).
 *   쓰기 꺼짐(1·2단계, 시트가 정본): 시트 → 표 가져오기(줄 단위로 덮기, 시트에 없는 표 줄은 안 지움)
 *   쓰기 켜짐(3단계, 표가 정본): 대조만 하고 표의 시트 상태 칸만 맞춘다. 시트에도 표 값에도 쓰지 않는다
 */
export async function dailySync(deps: MasterDeps, writeOn: boolean): Promise<Outcome> {
  if (!writeOn) {
    const res = await importFromSheet(deps, "하루 대조", false);
    return { status: res.status, body: { ...res.body, mode: "import" } };
  }
  const view = await loadWithCompare(deps);
  if (view.error) return dbFail("제품 목록 표 읽기", view.error);
  if (!view.data.compare) return fail(502, `통계 시트 「상품 목록」을 못 읽었습니다: ${view.data.sheetError ?? ""}`);
  const c = view.data.compare;
  const warnings = await applyStateFixes(deps, c);
  return {
    status: 200,
    body: { ok: true, mode: "compare-only", same: c.same, conflicts: c.conflicts.length, pending: c.pending.length, sheetOnly: c.sheetOnly.length, warnings },
  };
}

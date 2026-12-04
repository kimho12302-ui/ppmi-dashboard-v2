// npm test. 제품 정본 표(src/lib/product-master-*.ts)를 시트 사본(2026-12-04)·가짜 DB·가짜 시트로 시험한다.
// 실제 시트·DB 에는 안 쓴다. 기준 json(product-master-export-2026-12-04.expected.json)은
// marketing-dashboard/scripts/sync_product_master.py main() 의 변환부를 그대로 옮긴 파이썬으로 같은 사본에서 만든 것이다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  planSeed, buildExport, lookupsFromExport, masterByPidIn, masterByProductIn, sheetWriteRange, sheetReadRange, assertSheetValues,
  compareWithSheet, planImport, planNewRow, productListFromRows, rowValues, toCsv, csvCell, wekeepLinkIndex, brandKeyOf, BLANK7,
} from "../../src/lib/product-master-core.ts";
import { runSeed, addRow, updateRow, setActive, retryPending, resolveConflict, importFromSheet, runAction, masterRegisterPort, loadWithCompare, applyStateFixes, dailySync } from "../../src/lib/product-master-flow.ts";
import { makeSheetIo } from "../../src/lib/product-master-sheet.ts";
import { chooseLookups, readFlags } from "../../src/lib/product-master-read.ts";
import { registerProduct } from "../../src/lib/sales-product-register.ts";

const FX = new URL("./fixtures/", import.meta.url);
const SHEET = JSON.parse(readFileSync(new URL("product-master-sheet-2026-12-04.json", FX), "utf8")).rows;
const EXPECTED = JSON.parse(readFileSync(new URL("product-master-export-2026-12-04.expected.json", FX), "utf8"));
const SEPT = JSON.parse(readFileSync(new URL("../../src/lib/product-master.json", import.meta.url), "utf8"));

const seeded = () => planSeed(SHEET, "seed").rows.map((r, i) => ({ ...r, id: i + 1, updated_at: "2026-12-04T00:00:00.000Z" }));
const clone = (x) => JSON.parse(JSON.stringify(x));

// ── 가짜 시트(1000행 × 14칸, M·N 포함) · 가짜 DB ──
function fakeGrid(rows = SHEET) {
  return Array.from({ length: 1000 }, (_, i) => Array.from({ length: 14 }, (_, j) => String(rows[i]?.[j] ?? (j >= 12 && i >= 3 && i < rows.length ? `N${i + 1}-${j}` : ""))));
}
function fakeWorld(o = {}) {
  let rows = clone(o.rows ?? seeded());
  let nextId = Math.max(0, ...rows.map((r) => r.id)) + 1;
  const grid = o.grid ?? fakeGrid();
  const calls = { writes: [], logs: [], inserts: 0 };
  let tick = 0;
  const deps = {
    list: async () => (o.listFail ? { data: null, error: { message: "DB 끊김" } } : { data: clone(rows), error: null }),
    insert: async (ins) => {
      for (const r of ins) {
        if (rows.some((x) => x.sheet_row === r.sheet_row) || (r.code && rows.some((x) => (x.code ?? "").toUpperCase() === r.code.toUpperCase()))) return { data: null, error: { code: "23505", message: "dup" } };
      }
      const made = ins.map((r) => ({ ...r, id: nextId++, updated_at: `t${++tick}` }));
      rows = [...rows, ...made];
      calls.inserts += made.length;
      return { data: clone(made), error: null };
    },
    update: async (id, patch, expected) => {
      const cur = rows.find((r) => r.id === id);
      if (!cur) return { data: null, error: null };
      if (expected && cur.updated_at !== expected) return { data: null, error: null };
      const next = { ...cur, ...patch, updated_at: `t${++tick}` };
      rows = rows.map((r) => (r.id === id ? next : r));
      return { data: clone(next), error: null };
    },
    log: async (e) => { calls.logs.push(...e); return { error: null }; },
    readSheet: async () => { if (o.sheetReadFail) throw new Error("시트 읽기 실패"); return { rows: grid.map((r) => r.slice(0, 7)), gridRowCount: o.gridRowCount ?? 1000 }; },
    readRow: async (row) => { if (o.rowReadFail || (o.rowReadFailAfterWrite && calls.writes.length)) throw new Error("행 읽기 실패"); return grid[row - 1].slice(0, 7); },
    writeRow: async (row, values) => {
      if (o.writeFail) throw new Error("권한 없음(읽기 전용)");
      calls.writes.push({ row, values: [...values] });
      for (let j = 0; j < 7; j++) grid[row - 1][j] = values[j];
    },
    now: () => "2026-12-04T00:00:00.000Z",
  };
  return { deps, calls, grid, rows: () => rows };
}

// ── 옮기기(seed) ──

test("seed 미리보기: 사본 줄 수 221 · 코드 189 · 광고 번호 칸 89(고유 84) · 쿠팡 10 · 브랜드 미분류 1(123행)", () => {
  const p = planSeed(SHEET, "x");
  assert.deepEqual(p.counts, { rows: 221, withCode: 189, adPid: 89, coupangPid: 10, uniqueAdPid: 84, unknownBrand: 1, noName: 0 });
  assert.deepEqual(p.errors, []);
  const r123 = p.rows.find((r) => r.sheet_row === 123);
  assert.equal(r123.brand_key, null);
  assert.equal(r123.code, "YSIET0005");
  assert.equal(p.rows.filter((r) => !r.code).length, 32);
  assert.ok(p.rows.every((r) => r.sheet_state === "synced" && r.sheet_snapshot.length === 7));
  assert.deepEqual(p.rows.map((r) => r.sheet_row), Array.from({ length: 221 }, (_, i) => i + 4));
});

test("seed: 시트 안 코드 겹침은 막는다", () => {
  const rows = clone(SHEET);
  rows[10][0] = rows[5][0];
  assert.equal(planSeed(rows, "x").errors.length, 1);
});

test("seed 흐름: 미리보기는 안 넣고, 실제는 빈 표에서 한 번만", async () => {
  const empty = fakeWorld({ rows: [] });
  const pv = await runSeed(empty.deps, {}, "k");
  assert.equal(pv.status, 200);
  assert.equal(pv.body.preview, true);
  assert.equal(empty.calls.inserts, 0);
  assert.equal((await runSeed(empty.deps, { preview: false }, "k")).status, 400); // expectRows 없음
  const wrong = await runSeed(empty.deps, { preview: false, expectRows: 220 }, "k");
  assert.equal(wrong.status, 409);
  assert.equal(wrong.body.countMismatch, true);
  assert.equal(empty.calls.inserts, 0);
  const go = await runSeed(empty.deps, { preview: false, expectRows: 221 }, "k");
  assert.equal(go.body.inserted, 221);
  const again = await runSeed(empty.deps, { preview: false, expectRows: 221 }, "k");
  assert.equal(again.status, 409);
  assert.equal(again.body.alreadySeeded, true);
});

// ── export · 찾기 표 ──

test("export 동치: 정본 표로 만든 json = 같은 시트로 파이썬 규칙이 만든 json(키 집합·items 순서·값)", () => {
  const ex = buildExport(seeded());
  assert.deepEqual(Object.keys(ex.by_smartstore_pid), Object.keys(EXPECTED.by_smartstore_pid));
  assert.deepEqual(ex.by_smartstore_pid, EXPECTED.by_smartstore_pid);
  assert.deepEqual(ex.items, EXPECTED.items);
  assert.equal(ex.items.length, 220); // 123행(브랜드 미분류)은 파이썬처럼 뺀다
  assert.deepEqual(ex.skipped.unknownBrand.map((u) => u.row), [123]);
});

test("9월 json 과 차이: 광고 상품번호 집합은 같다(84), 새 제품명 17개", () => {
  const ex = buildExport(seeded());
  assert.deepEqual(Object.keys(ex.by_smartstore_pid).sort(), Object.keys(SEPT.by_smartstore_pid).sort());
  const sepNames = new Set(SEPT.items.map((i) => i.product));
  const newNames = new Set(ex.items.map((i) => i.product).filter((n) => !sepNames.has(n)));
  assert.equal(newNames.size, 17);
});

test("전환 전후 대조(9월 json → 정본 표): 광고 번호가 가리키는 제품·브랜드는 하나도 안 바뀌고, 이름 찾기는 새 이름 17개만 더해진다", () => {
  const ex = buildExport(seeded());
  const pidChanged = Object.keys(ex.by_smartstore_pid).filter((k) => {
    const a = ex.by_smartstore_pid[k], b = SEPT.by_smartstore_pid[k];
    return a.product !== b.product || a.brand !== b.brand || a.brand_ko !== b.brand_ko;
  });
  assert.deepEqual(pidChanged, []); // product-ads 광고·판매 연결은 전환해도 그대로
  const now = lookupsFromExport(ex), before = lookupsFromExport(SEPT);
  const names = new Set([...now.byProduct.keys(), ...before.byProduct.keys()]);
  const changed = [...names].filter((n) => (now.byProduct.get(n)?.brand_ko ?? null) !== (before.byProduct.get(n)?.brand_ko ?? null));
  assert.equal(changed.length, 17);
  // 바뀐 것은 전부 9월에 없던 이름(없음 → 브랜드명). 있던 이름의 브랜드명이 바뀐 줄은 0
  assert.ok(changed.every((n) => !before.byProduct.has(n) && now.byProduct.has(n)));
});

test("겹친 광고 번호 5쌍은 먼저 줄, 같은 이름은 나중 줄", () => {
  const rows = seeded();
  const l = lookupsFromExport(buildExport(rows));
  const byRow = (n) => rows.find((r) => r.sheet_row === n);
  for (const [a, b] of [[174, 199], [179, 200], [182, 201], [184, 202], [193, 203]]) {
    const pid = byRow(a).smartstore_ad_pid;
    assert.equal(pid, byRow(b).smartstore_ad_pid);
    const hit = masterByPidIn(l, pid);
    assert.equal(hit.product, byRow(a).product, `${a}행이 이겨야 함`);
    assert.equal(hit.code, byRow(a).code ?? "");
  }
  const lastNutri = rows.filter((r) => r.product === "큐모발검사 뉴트리션").sort((a, b) => b.sheet_row - a.sheet_row)[0];
  assert.equal(masterByProductIn(l, "큐모발검사 뉴트리션").code, lastNutri.code);
  assert.equal(lastNutri.sheet_row, 218);
});

test("사용 안 함 줄: 찾기 표·export·매출 업로드에는 남고 고르기 상자에서만 빠진다", () => {
  const rows = seeded().map((r) => (r.sheet_row === 4 ? { ...r, active: false } : r));
  assert.ok(buildExport(rows).items.some((i) => i.code === "P000000L"));
  assert.ok(productListFromRows(rows, true).some((i) => i.code === "P000000L"));
  assert.ok(!productListFromRows(rows, false).some((i) => i.code === "P000000L"));
  const list = productListFromRows(seeded(), true);
  assert.equal(list.length, 189);
  assert.deepEqual(list[0], { code: "P000000L", category: "헬스케어", brand: "아이언펫", lineup: "", name: "반려견 영양분석 키트", sheetRow: 4 });
});

test("읽기 스위치: json 기본, db 읽기 실패·빈 표는 오류(빈 찾기 표로 계산하지 않음)", async () => {
  assert.deepEqual(readFlags({}), { source: "json", write: false });
  assert.deepEqual(readFlags({ PRODUCT_MASTER_SOURCE: "DB", PRODUCT_MASTER_WRITE: "on" }), { source: "db", write: true });
  assert.equal(readFlags({ PRODUCT_MASTER_WRITE: "1" }).write, false);
  const j = await chooseLookups("json", SEPT, async () => { throw new Error("부르면 안 됨"); });
  assert.equal(j.ok, true);
  assert.equal(j.lookups.byPid.size, 84);
  const bad = await chooseLookups("db", SEPT, async () => ({ data: null, error: { message: "permission denied" } }));
  assert.equal(bad.ok, false);
  assert.match(bad.error, /제품 목록을 못 읽었습니다/);
  const thrown = await chooseLookups("db", SEPT, async () => { throw new Error("연결 끊김"); });
  assert.equal(thrown.ok, false);
  const empty = await chooseLookups("db", SEPT, async () => ({ data: [], error: null }));
  assert.equal(empty.ok, false);
  const good = await chooseLookups("db", SEPT, async () => ({ data: seeded(), error: null }));
  assert.equal(good.ok, true);
  assert.equal(good.lookups.byPid.size, 84);
});

// ── 시트 쓰기 범위 ──

test("쓰기 범위: 4~1000행 정수의 A~G 만, 값은 정확히 일곱 칸 글자", () => {
  assert.equal(sheetWriteRange(4), "'상품 목록'!A4:G4");
  assert.equal(sheetWriteRange(1000), "'상품 목록'!A1000:G1000");
  for (const bad of [0, 1, 2, 3, 1001, 4.5, NaN, -5]) assert.throws(() => sheetWriteRange(bad));
  assert.throws(() => assertSheetValues(["a", "b", "c", "d", "e", "f"]));
  assert.throws(() => assertSheetValues(["a", "b", "c", "d", "e", "f", "g", "h"]));
  assert.throws(() => assertSheetValues(["a", "b", "c", "d", "e", "f", 7]));
  assert.throws(() => sheetReadRange(3));
});

test("시트 입출력: values.update RAW 한 번(A~G 그 행)만 보내고 다른 요청은 없다", async () => {
  const sent = [];
  const client = {
    spreadsheets: {
      get: async () => ({ data: { sheets: [{ properties: { sheetId: 77, title: "상품 목록", gridProperties: { rowCount: 1041 } } }] } }),
      values: {
        get: async (p) => { sent.push(["get", p.range]); return { data: { values: [["A"]] } }; },
        update: async (p) => { sent.push(["update", p.range, p.valueInputOption, p.requestBody.values]); return {}; },
      },
    },
  };
  // append·batchUpdate·clear 가 불리면 바로 죽게 한다
  for (const k of ["append", "batchUpdate", "clear", "batchClear"]) client.spreadsheets.values[k] = () => { throw new Error(`금지된 요청 ${k}`); };
  client.spreadsheets.batchUpdate = () => { throw new Error("금지된 요청 batchUpdate"); };
  const io = makeSheetIo("SHEET", 77, () => client, () => client);
  await io.writeRow(225, ["X1", "c", "b", "", "n", "", "123456789"]);
  await io.writeRow(226, ["0012", "c", "b", "", "n", "15758153426", ""]);
  const updates = sent.filter((s) => s[0] === "update");
  assert.equal(updates.length, 2);
  for (const u of updates) { assert.match(u[1], /^'상품 목록'!A(\d+):G\1$/); assert.equal(u[2], "RAW"); }
  // F·G 가 숫자만이면 숫자로(시트 칸 형식 보존), A~E 는 글자 그대로(앞의 0 보존)
  assert.deepEqual(updates[0][3], [["X1", "c", "b", "", "n", "", 123456789]]);
  assert.deepEqual(updates[1][3], [["0012", "c", "b", "", "n", 15758153426, ""]]);
  await assert.rejects(io.writeRow(3, ["", "", "", "", "", "", ""]));
  await assert.rejects(io.writeRow(1042 > 1000 ? 1001 : 1042, ["", "", "", "", "", "", ""]));
  await assert.rejects(io.writeRow(10, ["a", "b", "c", "d", "e"]));
  const other = makeSheetIo("SHEET", 77, () => client, () => ({ ...client, spreadsheets: { ...client.spreadsheets, get: async () => ({ data: { sheets: [{ properties: { sheetId: 77, title: "다른 탭", gridProperties: { rowCount: 1041 } } }] } }) } }));
  await assert.rejects(other.writeRow(10, ["", "", "", "", "", "", ""]), /상품 목록/);
  assert.equal(sent.filter((s) => s[0] === "update").length, 2);
});

// ── 추가·수정 ──

const allBut = (grid, row) => grid.map((r, i) => (i === row - 1 ? r.slice(7) : r));

test("추가: 다음 빈 행(225행)에 A~G 만 쓰고 다른 행·H 이후·M·N 은 그대로", async () => {
  const w = fakeWorld();
  const before = clone(w.grid);
  const res = await addRow(w.deps, { code: "P0000NEW", category: "사입", brand_ko: "파미나", lineup: "", product: "새 사료", smartstore_ad_pid: "12345678901" }, "kim");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.sheetState, "synced");
  assert.deepEqual(w.calls.writes, [{ row: 225, values: ["P0000NEW", "사입", "파미나", "", "새 사료", "", "12345678901"] }]);
  assert.deepEqual(allBut(w.grid, 225), allBut(before, 225));
  assert.deepEqual(w.grid[224].slice(7), before[224].slice(7));
  const added = w.rows().find((r) => r.code === "P0000NEW");
  assert.equal(added.sheet_state, "synced");
  assert.deepEqual(added.sheet_snapshot, rowValues(added));
  assert.deepEqual(w.calls.logs.map((l) => l.kind), ["add", "sheet_write"]);
});

test("추가: 행 번호는 시트 마지막 행과 DB 최대 행 중 큰 쪽 다음(대기 줄과 겹치지 않음)", () => {
  const rows = seeded();
  assert.deepEqual(planNewRow(rows, fakeGrid(), 1000), { ok: true, value: 225 });
  const pending = [...rows, { ...rows[0], id: 999, sheet_row: 230, code: "ZZ" }];
  assert.deepEqual(planNewRow(pending, fakeGrid(), 1000), { ok: true, value: 231 });
  assert.deepEqual(planNewRow(rows, null, null), { ok: true, value: 225 });
  assert.equal(planNewRow([{ ...rows[0], sheet_row: 1000 }], null, null).ok, false); // 1000행 넘음
  assert.equal(planNewRow(rows, fakeGrid(), 224).ok, false); // 탭 끝
});

test("추가 검사: 코드 형식·겹침(대소문자 무시)·이름 빈칸·새 브랜드 확인·1000행", async () => {
  const w = fakeWorld();
  const base = { category: "사입", brand_ko: "파미나", product: "x" };
  assert.equal((await addRow(w.deps, { ...base, code: "ab-1" }, "k")).status, 400);
  const dup = await addRow(w.deps, { ...base, code: "P000000L" }, "k");
  assert.equal(dup.status, 409);
  assert.equal(dup.body.alreadyExists, true);
  assert.equal((await addRow(w.deps, { ...base, product: " " }, "k")).status, 400);
  const nb = await addRow(w.deps, { ...base, brand_ko: "처음보는브랜드" }, "k");
  assert.equal(nb.status, 409);
  assert.equal(nb.body.newBrand, true);
  assert.equal((await addRow(w.deps, { ...base, brand_ko: "처음보는브랜드", newBrandConfirmed: true, code: "NB1" }, "k")).status, 200);
  const full = fakeWorld({ rows: seeded().map((r) => (r.sheet_row === 224 ? { ...r, sheet_row: 1000 } : r)) });
  assert.equal((await addRow(full.deps, { ...base, code: "ZZ9" }, "k")).status, 409);
  assert.equal(w.calls.writes.length, 1);
});

test("추가: 광고 번호 겹침은 「먼저 줄이 이깁니다」 경고", async () => {
  const w = fakeWorld();
  const pid = seeded().find((r) => r.sheet_row === 174).smartstore_ad_pid;
  const res = await addRow(w.deps, { code: "PX1", category: "사입", brand_ko: "파미나", product: "y", smartstore_ad_pid: pid, dryRun: true }, "k");
  assert.equal(res.body.dryRun, true);
  assert.ok(res.body.warnings.some((x) => x.includes("먼저 줄(174행)")));
  assert.equal(w.calls.writes.length, 0);
});

test("시트 쓰기 실패: DB 저장은 남고 pending, 「다시 쓰기」로 복구", async () => {
  const w = fakeWorld({ writeFail: true });
  const res = await addRow(w.deps, { code: "PW1", category: "사입", brand_ko: "파미나", product: "z" }, "k");
  assert.equal(res.status, 200);
  assert.equal(res.body.sheetState, "pending");
  assert.equal(w.rows().find((r) => r.code === "PW1").sheet_state, "pending");
  const w2 = fakeWorld({ rows: w.rows(), grid: w.grid });
  const retry = await retryPending(w2.deps, {}, "k");
  assert.equal(retry.body.synced, 1);
  assert.equal(w2.rows().find((r) => r.code === "PW1").sheet_state, "synced");
  assert.equal(w2.grid[224][0], "PW1");
});

test("수정: 그 행만 바뀐다(탭 전체 값 비교)", async () => {
  const w = fakeWorld();
  const before = clone(w.grid);
  const target = w.rows().find((r) => r.sheet_row === 10);
  const res = await updateRow(w.deps, { id: target.id, lineup: "새 라인업", coupang_pid: "999" }, "k", async () => 0);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.sheetState, "synced");
  assert.deepEqual(allBut(w.grid, 10), allBut(before, 10));
  assert.equal(w.grid[9][3], "새 라인업");
  assert.equal(w.grid[9][5], "999");
  assert.deepEqual(w.grid[9].slice(7), before[9].slice(7));
});

test("수정 규칙: 있는 코드는 못 바꿈, 빈 코드는 채움, 겹침 막음, 이름은 확인 뒤에만", async () => {
  const w = fakeWorld();
  const withCode = w.rows().find((r) => r.sheet_row === 4);
  assert.equal((await updateRow(w.deps, { id: withCode.id, code: "NEWCODE" }, "k", async () => 0)).status, 400);
  const noCode = w.rows().find((r) => !r.code);
  assert.equal((await updateRow(w.deps, { id: noCode.id, code: "P000000L" }, "k", async () => 0)).status, 409);
  const ok = await updateRow(w.deps, { id: noCode.id, code: "FILLED1" }, "k", async () => 0);
  assert.equal(ok.status, 200);
  const rn = await updateRow(w.deps, { id: withCode.id, product: "다른 이름" }, "k", async () => 12);
  assert.equal(rn.status, 409);
  assert.equal(rn.body.renameConfirmNeeded, true);
  assert.equal(rn.body.salesCount, 12);
  assert.match(rn.body.error, /12건/);
  const rn2 = await updateRow(w.deps, { id: withCode.id, product: "다른 이름", renameConfirmed: true }, "k", async () => 12);
  assert.equal(rn2.status, 200);
  assert.equal((await updateRow(w.deps, { id: withCode.id, category: "" }, "k", async () => 0)).status, 400);
  assert.equal((await updateRow(w.deps, { id: withCode.id, coupang_pid: "12a" }, "k", async () => 0)).status, 400);
});

test("충돌: 시트 칸을 손으로 바꾼 뒤 같은 줄을 저장하면 덮지 않고 충돌", async () => {
  const w = fakeWorld();
  w.grid[19][3] = "사람이 고침";
  const target = w.rows().find((r) => r.sheet_row === 20);
  const res = await updateRow(w.deps, { id: target.id, lineup: "대시보드 값" }, "k", async () => 0);
  assert.equal(res.body.sheetState, "conflict");
  assert.equal(w.grid[19][3], "사람이 고침");
  assert.equal(w.calls.writes.length, 0);
  // 충돌 중에는 고치기를 막는다
  const again = await updateRow(w.deps, { id: target.id, lineup: "또" }, "k", async () => 0);
  assert.equal(again.status, 409);
  // 화면이 본 값과 다르면 거부, 같으면 대시보드 값으로 덮기
  const stale = await resolveConflict(w.deps, { id: target.id, choice: "keep_db", seenSheet: rowValues(target) }, "k");
  assert.equal(stale.status, 409);
  const seen = w.grid[19].slice(0, 7);
  const keep = await resolveConflict(w.deps, { id: target.id, choice: "keep_db", seenSheet: seen }, "k");
  assert.equal(keep.status, 200, JSON.stringify(keep.body));
  assert.equal(w.grid[19][3], "대시보드 값");
});

test("충돌 풀기: 시트 값 가져오기", async () => {
  const w = fakeWorld();
  w.grid[29][3] = "시트 쪽";
  const target = w.rows().find((r) => r.sheet_row === 30);
  await updateRow(w.deps, { id: target.id, lineup: "대시보드 쪽" }, "k", async () => 0);
  const res = await resolveConflict(w.deps, { id: target.id, choice: "take_sheet", seenSheet: w.grid[29].slice(0, 7) }, "k");
  assert.equal(res.status, 200);
  const now = w.rows().find((r) => r.id === target.id);
  assert.equal(now.lineup, "시트 쪽");
  assert.equal(now.sheet_state, "synced");
  assert.equal(w.calls.writes.length, 0);
});

test("사용 안 함: DB active 만 끄고 시트에는 안 쓴다, 이력 한 줄", async () => {
  const w = fakeWorld();
  const t = w.rows()[0];
  const res = await setActive(w.deps, { id: t.id, active: false }, "k");
  assert.equal(res.status, 200);
  assert.equal(w.rows()[0].active, false);
  assert.equal(w.calls.writes.length, 0);
  assert.deepEqual(w.calls.logs.map((l) => l.kind), ["deactivate"]);
});

test("쓰기 스위치가 꺼져 있으면 추가·수정 거부, 다시 가져오기만 된다", async () => {
  const w = fakeWorld();
  assert.equal((await runAction(w.deps, { action: "add", product: "x" }, "k", false, async () => 0)).status, 403);
  assert.equal((await runAction(w.deps, { action: "import" }, "k", false, async () => 0)).status, 200);
  assert.equal(w.calls.writes.length, 0);
});

// ── 대조·다시 가져오기 ──

test("대조: 같음 · 시트에서 바뀜(충돌) · 시트 빈 행(대기) · 시트에만 있는 줄", () => {
  const rows = seeded();
  const grid = fakeGrid();
  grid[49][4] = "사람이 바꾼 이름";
  for (let j = 0; j < 7; j++) grid[59][j] = "";
  grid[229] = ["NEWROW", "사입", "파미나", "", "시트에만", "", "", ...grid[229].slice(7)];
  const c = compareWithSheet(rows, grid.map((r) => r.slice(0, 7)));
  assert.equal(c.same, 219);
  assert.deepEqual(c.conflicts.map((x) => x.row), [50]);
  assert.deepEqual(c.pending, [{ id: rows.find((r) => r.sheet_row === 60).id, row: 60, reason: "sheet_blank" }]);
  assert.deepEqual(c.sheetOnly.map((s) => s.row), [230]);
});

test("다시 가져오기(1·2단계): 줄 단위로 덮고, 시트에 없는 DB 줄은 안 지우고, 대기 줄은 덮지 않는다", async () => {
  const rows = seeded().map((r) => (r.sheet_row === 40 ? { ...r, sheet_state: "pending", lineup: "대시보드만" } : r));
  const grid = fakeGrid();
  grid[49][4] = "바뀐 이름";
  grid[39][3] = "시트 값";
  for (let j = 0; j < 7; j++) grid[69][j] = "";
  grid[229] = ["NEWROW", "사입", "파미나", "", "시트에만", "", "", ...grid[229].slice(7)];
  const plan = planImport(rows, grid.map((r) => r.slice(0, 7)), "k", false);
  assert.deepEqual(plan.updates.map((u) => u.row), [50]);
  assert.deepEqual(plan.inserts.map((i) => i.sheet_row), [230]);
  assert.deepEqual(plan.skipped.map((s) => s.row), [40]);
  assert.deepEqual(plan.blankInSheet, [70]);
  const only = planImport(rows, grid.map((r) => r.slice(0, 7)), "k", true);
  assert.deepEqual(only.updates, []);
  assert.deepEqual(only.inserts.map((i) => i.sheet_row), [230]);
  const w = fakeWorld({ rows, grid });
  const res = await importFromSheet(w.deps, "k", false);
  assert.equal(res.body.updated, 1);
  assert.equal(res.body.inserted, 1);
  assert.equal(w.calls.writes.length, 0);
  assert.equal(w.rows().length, 222);
});

test("다시 가져오기: 다른 줄과 코드가 겹치면 건너뛴다", () => {
  const grid = fakeGrid();
  grid[229] = ["P000000L", "사입", "파미나", "", "겹친 코드", "", "", ...grid[229].slice(7)];
  const plan = planImport(seeded(), grid.map((r) => r.slice(0, 7)), "k", false);
  assert.deepEqual(plan.inserts, []);
  assert.equal(plan.skipped[0].row, 230);
});

// ── 「새 품목 등록」 정본 길 ──

function registerWorld(o = {}) {
  const w = fakeWorld(o);
  const saves = [];
  const deps = {
    isSeeded: async () => ({ setupNeeded: false, error: null, data: true }),
    readSheet: async () => { throw new Error("정본 길에서는 시트 길을 안 탐"); },
    readRow: async () => { throw new Error("정본 길에서는 시트 길을 안 탐"); },
    writeRow: async () => { throw new Error("정본 길에서는 시트 길을 안 탐"); },
    listItems: async () => ({ data: [{ code: "A1", name: null, warehouse: "위킵" }], error: null }),
    saveMatch: async (body) => { saves.push(body); return { status: 200, body: { ok: true, saved: true, patched: { dates: [], lines: 0 }, warnings: [] } }; },
    master: masterRegisterPort(w.deps, "kim"),
  };
  return { ...w, deps, saves, master: w.deps };
}
const reg = { key: "[공구] 큐음식물 과민증 검사 새셀러", code: "YSIET0010_G9", category: "밸런스랩", brand: "공동구매", lineup: "새셀러", name: "큐음식물 과민증 검사" };

test("새 품목 등록(정본 길): 정본 표에 넣고 시트 A~G 되쓰기 → 매칭 저장, 응답 모양은 예전과 같다", async () => {
  const w = registerWorld();
  const res = await registerProduct(w.deps, reg);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.registered, { row: 225, values: ["YSIET0010_G9", "밸런스랩", "공동구매", "새셀러", "큐음식물 과민증 검사"] });
  assert.equal(w.saves.length, 1);
  assert.equal(w.saves[0].code, "YSIET0010_G9");
  assert.deepEqual(w.calls.writes, [{ row: 225, values: ["YSIET0010_G9", "밸런스랩", "공동구매", "새셀러", "큐음식물 과민증 검사", "", ""] }]);
});

test("새 품목 등록(정본 길): 이미 있는 코드·새 브랜드·dryRun", async () => {
  const w = registerWorld();
  const dup = await registerProduct(w.deps, { ...reg, code: "YSIET0010" });
  assert.equal(dup.status, 409);
  assert.equal(dup.body.alreadyExists, true);
  assert.equal(dup.body.existing.code, "YSIET0010");
  const nb = await registerProduct(w.deps, { ...reg, brand: "새브랜드" });
  assert.equal(nb.status, 409);
  assert.equal(nb.body.newBrand, true);
  const dry = await registerProduct(w.deps, { ...reg, dryRun: true });
  assert.equal(dry.body.dryRun, true);
  assert.equal(dry.body.wouldWrite.row, 225);
  assert.equal(w.calls.writes.length, 0);
  assert.equal(w.saves.length, 0);
});

test("새 품목 등록(정본 길): 시트 쓰기가 실패해도 정본에 들어갔으면 매칭은 저장하고 대기 경고", async () => {
  const w = registerWorld({ writeFail: true });
  const res = await registerProduct(w.deps, reg);
  assert.equal(res.status, 200);
  assert.equal(w.saves.length, 1);
  assert.ok(res.body.warnings.some((x) => x.includes("다시 쓰기 대기")));
  assert.equal(w.rows().find((r) => r.code === "YSIET0010_G9").sheet_state, "pending");
});

test("새 품목 등록(정본 길): 정본 표를 못 읽으면 등록·매칭 둘 다 안 한다", async () => {
  const w = registerWorld({ listFail: true });
  const res = await registerProduct(w.deps, reg);
  assert.equal(res.status, 502);
  assert.equal(w.saves.length, 0);
});

// ── 위킵 SKU 연결 · 내려받기 ──

test("위킵 연결: 구성표 길 → 연결, 코드 길만 → 추정, 밸런스랩 → 해당 없음", () => {
  const link = wekeepLinkIndex(
    [{ brand: "nutty", sale_product: "냠 2개", component: "냠 단호박" }],
    [{ sku_no: "S1", component: "냠 단호박", product_code: null }, { sku_no: "S2", component: "냠단호박", product_code: null }, { sku_no: "S3", component: "다른", product_code: "P9" }, { sku_no: "S4", component: "제외", product_code: null, exclude: true }],
  );
  assert.deepEqual(link({ brand_key: "nutty", product: "냠 2개", code: "", category: "", brand_ko: "너티" }), { state: "linked", skus: ["S1", "S2"] });
  assert.deepEqual(link({ brand_key: "saip", product: "모르는", code: "p9", category: "", brand_ko: "" }), { state: "guess", skus: ["S3"] });
  assert.deepEqual(link({ brand_key: "nutty", product: "제외", code: "", category: "", brand_ko: "" }), { state: "none", skus: [] });
  assert.equal(link({ brand_key: null, product: "x", code: "", category: "밸런스랩", brand_ko: "" }).state, "na");
  assert.equal(brandKeyOf("헬스케어", "파미나"), "ironpet");
});

test("CSV: 수식 주입 막기(= + - @ 시작 칸), 숫자 칸은 그대로", () => {
  assert.equal(csvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(csvCell("+1+1"), "'+1+1");
  assert.equal(csvCell("@x"), "'@x");
  assert.equal(csvCell("-12"), "-12");
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  const csv = toCsv(seeded().slice(0, 2));
  assert.ok(csv.startsWith("﻿시트 행,품목코드"));
  assert.equal(csv.trim().split("\r\n").length, 3);
  assert.deepEqual(rowValues({ code: null, category: "a", brand_ko: "b", lineup: "", product: "p", coupang_pid: "", smartstore_ad_pid: "" }), ["", "a", "b", "", "p", "", ""]);
  assert.equal(BLANK7.length, 7);
});

// ── 코드 리뷰 재현(scratchpad repro.mjs · repro2.mjs 를 옮김) ──

/** 화면 열기 = 대조 + 시트 상태 칸 맞추기 */
const openScreen = async (w) => { const v = await loadWithCompare(w.deps); await applyStateFixes(w.deps, v.data.compare); return v.data.compare; };

test("재현 A: 쓴 뒤 다시 읽기 실패(대기) → 화면 열기로 같음 확인 → 그 줄 수정이 충돌로 막히지 않는다", async () => {
  const o = { rowReadFailAfterWrite: true };
  const w = fakeWorld(o);
  const a = await addRow(w.deps, { code: "ZZTEST1", category: "사입", brand_ko: "파미나", lineup: "", product: "시험 제품" }, "u");
  assert.equal(a.body.sheetState, "pending");
  o.rowReadFailAfterWrite = false;
  await openScreen(w);
  const r = w.rows().find((x) => x.code === "ZZTEST1");
  assert.equal(r.sheet_state, "synced");
  assert.deepEqual(r.sheet_snapshot, rowValues(r)); // 맞출 때 읽은 시트 값을 snapshot 으로
  const u = await updateRow(w.deps, { id: r.id, lineup: "새 라인업" }, "u", async () => 0);
  assert.equal(u.body.sheetState, "synced");
  assert.equal(w.grid[224][3], "새 라인업");
});

test("재현 B: 시트 행이 통째로 비워진 줄은 다시 쓰기로 복구되고, 화면을 다시 열어도 대기로 돌아가지 않는다", async () => {
  const w = fakeWorld();
  for (let j = 0; j < 7; j++) w.grid[59][j] = "";
  let c = await openScreen(w);
  const id = c.pending[0].id;
  assert.equal(w.rows().find((x) => x.id === id).sheet_state, "pending");
  const r = await retryPending(w.deps, {}, "u");
  assert.deepEqual(r.body.results.map((x) => ({ row: x.row, state: x.state })), [{ row: 60, state: "synced" }]);
  assert.equal(w.grid[59][0], seeded().find((x) => x.sheet_row === 60).code);
  assert.equal(w.grid[59][12], before60M); // M·N 은 그대로
  c = await openScreen(w);
  assert.equal(w.rows().find((x) => x.id === id).sheet_state, "synced");
  assert.equal(c.pending.length + c.conflicts.length, 0);
});
const before60M = fakeGrid()[59][12];

test("재현 C: 다시 가져오기에서 기존 줄이 놓은 코드를 시트에만 있는 새 줄이 가져가도 한 번에 된다", async () => {
  const w = fakeWorld();
  const src = w.rows().find((r) => r.code);
  const X = src.code;
  w.grid[src.sheet_row - 1][0] = "ZZNEW9";
  w.grid[229] = [X, "사입", "파미나", "", "옮긴 줄", "", "", ...w.grid[229].slice(7)];
  const r1 = await importFromSheet(w.deps, "u", false);
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.updated, 1);
  assert.equal(r1.body.inserted, 1);
  const r2 = await importFromSheet(w.deps, "u", false);
  assert.equal(r2.body.updated + r2.body.inserted, 0);
  assert.equal(w.rows().find((r) => r.id === src.id).code, "ZZNEW9");
  assert.equal(w.rows().find((r) => r.sheet_row === 230).code, X);
});

test("재현 C2: 두 기존 줄이 코드를 맞바꾸는 가져오기", async () => {
  const w = fakeWorld();
  const [a, b] = w.rows().filter((r) => r.code).slice(0, 2);
  w.grid[a.sheet_row - 1][0] = b.code;
  w.grid[b.sheet_row - 1][0] = a.code;
  const plan = planImport(w.rows(), w.grid.map((r) => r.slice(0, 7)), "u", false);
  // 계획은 먼저 줄이 남의 코드를 가져가는 걸 막는다(겹침 판정이 줄 순서대로라서). 덮지 않고 알린다
  assert.ok(plan.skipped.length >= 1);
  const res = await importFromSheet(w.deps, "u", false);
  assert.equal(res.status, 200);
});

test("재현 D: 시트를 못 읽으면 새 줄을 넣지 않는다(사람이 넣은 줄과 겹치지 않게)", async () => {
  const w = fakeWorld({ sheetReadFail: true });
  w.grid[224] = ["HUMAN1", "사입", "파미나", "", "사람이 넣은 줄", "", "", ...w.grid[224].slice(7)];
  const a = await addRow(w.deps, { code: "ZZTEST2", category: "사입", brand_ko: "파미나", lineup: "", product: "대시보드 새 제품" }, "u");
  assert.equal(a.status, 502);
  assert.equal(a.body.sheetReadFailed, true);
  assert.equal(w.calls.inserts, 0);
  assert.equal(w.calls.writes.length, 0);
});

test("재현 E: 충돌 풀기 「시트 값으로 맞추기」는 형식이 틀린 코드·빈 이름을 거부하고, 코드·이름 바뀜은 확인을 받는다", async () => {
  const w = fakeWorld();
  const r0 = w.rows().find((r) => r.code);
  const at = r0.sheet_row - 1;
  w.grid[at][0] = "bad code!";
  await openScreen(w);
  const bad = await resolveConflict(w.deps, { id: r0.id, choice: "take_sheet", seenSheet: w.grid[at].slice(0, 7) }, "u");
  assert.equal(bad.status, 409);
  assert.equal(bad.body.badSheetValue, true);
  w.grid[at][0] = r0.code;
  w.grid[at][4] = "";
  const empty = await resolveConflict(w.deps, { id: r0.id, choice: "take_sheet", seenSheet: w.grid[at].slice(0, 7) }, "u");
  assert.equal(empty.status, 409);
  w.grid[at][4] = "사람이 바꾼 이름";
  const need = await resolveConflict(w.deps, { id: r0.id, choice: "take_sheet", seenSheet: w.grid[at].slice(0, 7) }, "u");
  assert.equal(need.status, 409);
  assert.equal(need.body.identityConfirmNeeded, true);
  assert.equal(w.rows().find((r) => r.id === r0.id).product, r0.product);
  const ok = await resolveConflict(w.deps, { id: r0.id, choice: "take_sheet", seenSheet: w.grid[at].slice(0, 7), identityConfirmed: true }, "u");
  assert.equal(ok.status, 200);
  assert.equal(w.rows().find((r) => r.id === r0.id).product, "사람이 바꾼 이름");
});

test("메모만 바꿔도 이력 한 줄(시트에는 안 씀)", async () => {
  const w = fakeWorld();
  const t = w.rows()[0];
  const res = await updateRow(w.deps, { id: t.id, note: "확인 필요" }, "u", async () => 0);
  assert.equal(res.status, 200);
  assert.equal(w.calls.writes.length, 0);
  assert.equal(w.calls.logs.length, 1);
  assert.match(w.calls.logs[0].note, /메모: \(없음\) → 확인 필요/);
});

test("하루 대조: 쓰기 꺼짐이면 시트에서 가져오고, 켜짐이면 대조만(시트·값에 안 씀)", async () => {
  const off = fakeWorld();
  off.grid[49][4] = "시트에서 바뀐 이름";
  const r1 = await dailySync(off.deps, false);
  assert.equal(r1.body.updated, 1);
  assert.equal(off.rows().find((r) => r.sheet_row === 50).product, "시트에서 바뀐 이름");
  const on = fakeWorld();
  on.grid[49][4] = "시트에서 바뀐 이름";
  const before = clone(on.rows());
  const r2 = await dailySync(on.deps, true);
  assert.equal(r2.body.mode, "compare-only");
  assert.equal(r2.body.conflicts, 1);
  assert.equal(on.calls.writes.length, 0);
  assert.equal(on.rows().find((r) => r.sheet_row === 50).product, before.find((r) => r.sheet_row === 50).product);
  assert.equal(on.rows().find((r) => r.sheet_row === 50).sheet_state, "conflict");
});

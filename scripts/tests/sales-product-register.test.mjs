// npm test. 「새 품목 등록」(src/lib/sales-product-register.ts)을 가짜 시트·가짜 매칭 저장으로 시험한다. 실제 시트·DB 는 안 쓴다.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validateRegisterInput, checkCode, planAppendRow, nextGroupCode, registerProduct, PRODUCT_LIST_LAST_ROW,
} from "../../src/lib/sales-product-register.ts";

const HEAD = [["각 셀의 내용과 위치는 절대 바꾸지 말 것"], [], ["품목코드", "카테고리", "브랜드명", "라인업", "제품", "쿠팡 상품번호", "스마트스토어 상품번호"]];
const rowsOf = (...data) => [...HEAD, ...data];

function fakeDeps(o = {}) {
  const calls = { writes: [], saves: [], readRows: [] };
  const sheet = o.sheet ?? { rows: rowsOf(["YSIET0010", "밸런스랩", "메디넥스", "", "큐음식물"], ["YSIET0010_G1", "밸런스랩", "공동구매", "", "공구"], ["YSIET0010_G2", "밸런스랩", "공동구매", "Jay재이", "공구"]), gridRowCount: 1041 };
  const written = new Map();
  const deps = {
    isSeeded: async () => o.seeded ?? { setupNeeded: false, error: null, data: true },
    readSheet: async () => { if (o.readFail) throw new Error("읽기 실패"); return sheet; },
    readRow: async (row) => { calls.readRows.push(row); return o.rowContent?.(row) ?? written.get(row) ?? []; },
    writeRow: async (row, values) => { if (o.writeFail) throw new Error("권한 없음"); calls.writes.push({ row, values }); written.set(row, [...values]); },
    listItems: async () => ({ data: o.items ?? [{ code: "A1", name: null, warehouse: "위킵" }, { code: "A2", name: null, warehouse: "본사" }], error: null }),
    saveMatch: async (body) => { calls.saves.push(body); return o.saveResult ?? { status: 200, body: { ok: true, saved: true, patched: { dates: ["2026-11-30"], lines: 1 }, warnings: [] } }; },
  };
  return { deps, calls };
}

const base = { key: "[공구] 큐음식물 과민증 검사 Jay재이", code: "YSIET0010_G3", category: "밸런스랩", brand: "공동구매", lineup: "누구", name: "큐음식물 과민증 검사" };

test("코드 형식: 앞뒤 공백·\\r 를 떼고 대문자·숫자·밑줄만", () => {
  assert.deepEqual(checkCode("  YSIET0010_G3\r\n"), { ok: true, value: "YSIET0010_G3" });
  assert.equal(checkCode("ysiet0010").ok, false);
  assert.equal(checkCode("AB-1").ok, false);
  assert.equal(checkCode("A B").ok, false);
  assert.equal(checkCode("   ").ok, false);
});

test("입력 검사: 제품 필수, 칸 줄바꿈은 공백, 창고는 열쇠와 함께만", () => {
  assert.equal(validateRegisterInput({ ...base, name: " " }).ok, false);
  const v = validateRegisterInput({ ...base, lineup: "줄\r\n바꿈" });
  assert.equal(v.ok, true);
  assert.equal(v.value.lineup, "줄 바꿈");
  assert.equal(validateRegisterInput({ code: "X1", name: "n", brand: "b", category: "c", warehouse: "위킵" }).ok, false);
  assert.equal(validateRegisterInput({ code: "X1", name: "n", brand: "b", category: "c" }).value.key, null);
  assert.equal(validateRegisterInput({ ...base, brand: " " }).ok, false);
  assert.equal(validateRegisterInput({ ...base, category: "" }).ok, false);
  assert.equal(validateRegisterInput({ ...base, dryRun: "yes" }).ok, false);
});

test("다음 줄: A~G 어디든 값 있는 마지막 행 다음, 중간 빈 줄·F·G 만 있는 줄 건너뜀", () => {
  const rows = rowsOf(["A1", "", "", "", "x"], [], ["", "", "", "", "", "", "12345"]);
  assert.deepEqual(planAppendRow(rows, 1041), { ok: true, value: 7 });
  assert.deepEqual(planAppendRow(HEAD, 1041), { ok: true, value: 4 });
  assert.equal(planAppendRow(rows, 6).ok, false); // 그리드 끝
  const full = Array.from({ length: PRODUCT_LIST_LAST_ROW }, (_, i) => [`C${i}`]);
  assert.equal(planAppendRow(full, 2000).ok, false); // 읽기 범위 끝
});

test("같은 계열 다음 _G 번호(추천만)", () => {
  const codes = ["YSIET0010", "YSIET0010_G1", "YSIET0010_G2", "P000001"];
  assert.equal(nextGroupCode("YSIET0010", codes), "YSIET0010_G3");
  assert.equal(nextGroupCode("YSIET0010_G1", codes), "YSIET0010_G3");
  assert.equal(nextGroupCode("P000001", codes), "P000001_G1");
  assert.equal(nextGroupCode("NOPE", codes), null);
});

test("등록: 시트 끝 다음 줄에 A~E 쓰고 매칭 저장", async () => {
  const { deps, calls } = fakeDeps();
  const r = await registerProduct(deps, { ...base, warehouse: "위킵" });
  assert.equal(r.status, 200);
  assert.deepEqual(calls.writes, [{ row: 7, values: ["YSIET0010_G3", "밸런스랩", "공동구매", "누구", "큐음식물 과민증 검사"] }]);
  assert.deepEqual(calls.saves, [{ key: base.key, code: "YSIET0010_G3", note: null, warehouse: "위킵" }]);
  assert.deepEqual(r.body.registered, { row: 7, values: calls.writes[0].values });
  assert.equal(r.body.saved, true);
});

test("이미 있는 코드(대소문자 무시)는 쓰지 않고 409 + 기존 줄", async () => {
  const { deps, calls } = fakeDeps();
  const r = await registerProduct(deps, { ...base, code: "YSIET0010_G2" });
  assert.equal(r.status, 409);
  assert.equal(r.body.alreadyExists, true);
  assert.equal(r.body.existing.code, "YSIET0010_G2");
  assert.equal(calls.writes.length, 0);
  assert.equal(calls.saves.length, 0);
});

test("시트 쓰기 실패면 매칭표에 안 넣는다", async () => {
  const { deps, calls } = fakeDeps({ writeFail: true });
  const r = await registerProduct(deps, base);
  assert.equal(r.status, 502);
  assert.equal(r.body.registered, null);
  assert.equal(calls.saves.length, 0);
});

test("사전 검사 실패(seed 전·목록 밖 창고·창고 충돌·시트 못 읽음)면 쓰기 0", async () => {
  for (const [o, body, status] of [
    [{ seeded: { setupNeeded: false, error: null, data: false } }, base, 409],
    [{}, { ...base, warehouse: "없는창고" }, 400],
    [{ items: [{ code: "YSIET0010_G3", name: null, warehouse: "본사" }, { code: "A1", name: null, warehouse: "위킵" }] }, { ...base, warehouse: "위킵" }, 409],
    [{ readFail: true }, base, 502],
    [{}, { ...base, code: "bad code" }, 400],
  ]) {
    const { deps, calls } = fakeDeps(o);
    const r = await registerProduct(deps, body);
    assert.equal(r.status, status, JSON.stringify(body));
    assert.equal(calls.writes.length, 0);
    assert.equal(calls.saves.length, 0);
  }
});

test("쓰기 직전 그 행이 차 있으면 쓰지 않는다", async () => {
  const { deps, calls } = fakeDeps({ rowContent: (row) => (row === 7 ? ["SOMEONE"] : undefined) });
  const r = await registerProduct(deps, base);
  assert.equal(r.status, 409);
  assert.equal(calls.writes.length, 0);
});

test("dryRun 은 아무것도 안 쓰고 쓸 행·값만", async () => {
  const { deps, calls } = fakeDeps();
  const r = await registerProduct(deps, { ...base, dryRun: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.wouldWrite.row, 7);
  assert.equal(calls.writes.length, 0);
  assert.equal(calls.saves.length, 0);
});

test("등록 뒤 매칭 저장이 막히면 registered 를 남기고 목록에서 고르라고 알린다", async () => {
  const { deps } = fakeDeps({ saveResult: { status: 409, body: { ok: false, error: "막힘" } } });
  const r = await registerProduct(deps, base);
  assert.equal(r.status, 409);
  assert.equal(r.body.ok, false);
  assert.equal(r.body.registered.row, 7);
  assert.match(r.body.error, /등록했지만 매칭표 저장은 못 했습니다/);
});

test("열쇠 없이 등록만", async () => {
  const { deps, calls } = fakeDeps();
  const r = await registerProduct(deps, { code: "NEW_1", name: "새 상품", brand: "메디넥스", category: "밸런스랩" });
  assert.equal(r.status, 200);
  assert.equal(calls.writes.length, 1);
  assert.equal(calls.saves.length, 0);
});

test("시트에 없던 브랜드명은 확인 없으면 쓰지 않고, 확인하면 쓴다", async () => {
  const a = fakeDeps();
  const r1 = await registerProduct(a.deps, { ...base, brand: "새브랜드" });
  assert.equal(r1.status, 409);
  assert.equal(r1.body.newBrand, true);
  assert.equal(a.calls.writes.length, 0);
  const b = fakeDeps();
  const r2 = await registerProduct(b.deps, { ...base, brand: "새브랜드", newBrandConfirmed: true });
  assert.equal(r2.status, 200);
  assert.equal(b.calls.writes.length, 1);
});

test("쓴 뒤 다시 읽은 값이 다르면(다른 사람이 같은 줄에 씀) 매칭표에 안 넣고 409", async () => {
  let n = 0;
  const { deps, calls } = fakeDeps({ rowContent: (row) => (row === 7 ? (n++ === 0 ? [] : ["OTHER", "x"]) : undefined) });
  const r = await registerProduct(deps, base);
  assert.equal(r.status, 409);
  assert.equal(r.body.rowConflict, true);
  assert.equal(calls.writes.length, 1);
  assert.equal(calls.saves.length, 0);
});

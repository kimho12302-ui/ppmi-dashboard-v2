// npm test  (= node --test scripts/tests/*.test.mjs)
// 재고 화면 「시트처럼」 보기(2026-12-08): 용량 떼기·환산 · 제품 순서 · 머리 정렬 · 빈 칸 숨김 · 브랜드 구분 줄.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseSize, parseSizeNumber, sheetName, sheetSortHead, compareSize, sheetExpiryDate, sheetSortFor, parseInvView, sortSheetRows, nextSheetSort, hiddenSheetCols, sheetItems, sheetBrandTab, isSheetMuted,
} from "../../src/lib/inventory-sheet.ts";
import { buildBrandTabs, ownSaipTabs } from "../../src/lib/inventory.ts";

// 시트 보기가 읽는 칸만 채운 행
const row = (sku, bare, o = {}) => ({
  sku_no: sku, name: bare, bare_name: bare, brand: "saip", supplier: "파미나", status: "ok", held: false,
  available: 10, coupang: null, coupang_missing: false, transit: null, internal: null, incoming: null,
  speed: { unknown: false, perDay: 1 }, runway: 10, stockout_date: "2026-12-18",
  scale: { pool: "saip", grade: "B", value: 1000 }, unit_cost: 1000, value: 10000, total_stock: 10, expiry: null, ...o,
});

test("parseSize: 무게·부피는 g·ml 로, 묶음 수는 따로", () => {
  assert.deepEqual(parseSize("2.5kg"), { amount: 2500, count: null });
  assert.deepEqual(parseSize("100g"), { amount: 100, count: null });
  assert.deepEqual(parseSize("(미디움) 12kg"), { amount: 12000, count: null });
  assert.deepEqual(parseSize("50g 5개"), { amount: 50, count: 5 });
  assert.deepEqual(parseSize("1.5L"), { amount: 1500, count: null });
  assert.deepEqual(parseSize("x 3"), { amount: null, count: 3 });
  assert.deepEqual(parseSize(""), { amount: null, count: null });
});

test("sheetName: 끝 용량을 떼어 제품명과 나눈다(splitSizeTail 재사용)", () => {
  assert.deepEqual(sheetName({ bare_name: "N&D 펌킨 독 멧돼지 사과 7kg", name: "x" }), { head: "N&D 펌킨 독 멧돼지 사과", size: "7kg" });
  assert.deepEqual(sheetName({ bare_name: "퀴노아 독 오리 코코넛 강황 미니 2.5kg", name: "x" }), { head: "퀴노아 독 오리 코코넛 강황", size: "미니 2.5kg" });
  assert.deepEqual(sheetName({ bare_name: "용량 없는 상품", name: "x" }), { head: "용량 없는 상품", size: "" });
});

test("compareSize: 숫자 환산(12kg 이 2.5kg 뒤), 용량 없는 것은 뒤", () => {
  const sizes = ["12kg", "100g", "7kg", "2.5kg", "", "50g 5개", "50g"];
  assert.deepEqual([...sizes].sort(compareSize), ["50g", "50g 5개", "100g", "2.5kg", "7kg", "12kg", ""]);
});

const tabsFor = (rows) => { const tabs = buildBrandTabs(rows); return { tabs, own: ownSaipTabs(tabs) }; };

test("제품 순서: 브랜드(탭 순서) → 제품명 → 용량 작은 순, 같은 제품 용량이 붙는다", () => {
  const rows = [
    row("P12", "N&D 펌킨 독 멧돼지 12kg", { status: "soldout" }),
    row("Q", "퀴노아 독 오리 2.5kg"),
    row("P100", "N&D 펌킨 독 멧돼지 100g", { status: "over" }),
    row("N1", "너티 사운드 바삭", { brand: "nutty", supplier: "너티" }),
    row("P25", "N&D 펌킨 독 멧돼지 2.5kg"),
    row("V", "벳라이프 레날 2kg", { supplier: "벳라이프" }),
    row("P7", "N&D 펌킨 독 멧돼지 7kg"),
    row("I", "아이언펫 키트", { brand: "ironpet", supplier: null, scale: { pool: null, grade: null, value: null } }),
  ];
  const { tabs, own } = tabsFor(rows);
  const order = (r) => sheetBrandTab(r, tabs, own).order;
  assert.deepEqual(sortSheetRows(rows, null, order).map((r) => r.sku_no), ["N1", "Q", "P100", "P25", "P7", "P12", "V", "I"]);
  // 「N&D 펌킨 …」은 정렬할 때 앞 「N&D」를 떼어 「펌킨」(ㅍ)으로 보므로 「퀴노아」(ㅋ) 뒤에 온다(sheetSortHead)
  // 원래 배열은 그대로
  assert.equal(rows[0].sku_no, "P12");
});

test("머리 정렬: 처음 방향 → 반대 → 제품 순서", () => {
  assert.deepEqual(nextSheetSort(null, "value"), { key: "value", dir: "desc" });
  assert.deepEqual(nextSheetSort({ key: "value", dir: "desc" }, "value"), { key: "value", dir: "asc" });
  assert.equal(nextSheetSort({ key: "value", dir: "asc" }, "value"), null);
  assert.deepEqual(nextSheetSort({ key: "value", dir: "asc" }, "runway"), { key: "runway", dir: "asc" });
});

test("칸 정렬: 빈 값은 방향과 무관하게 뒤, 같은 값은 제품 순서, 보류·판정 제외는 늘 맨 아래", () => {
  const rows = [
    row("A", "가 1kg", { runway: 30 }),
    row("B", "나 1kg", { runway: null }),
    row("C", "다 1kg", { runway: 5 }),
    row("D", "라 1kg", { runway: 5 }),
    row("H", "마 1kg", { runway: 1, held: true, status: "soldout" }),
    row("X", "바 1kg", { runway: 0, status: "excluded" }),
  ];
  const order = () => 0;
  assert.deepEqual(sortSheetRows(rows, { key: "runway", dir: "asc" }, order).map((r) => r.sku_no), ["C", "D", "A", "B", "X", "H"]);
  assert.deepEqual(sortSheetRows(rows, { key: "runway", dir: "desc" }, order).map((r) => r.sku_no), ["A", "C", "D", "B", "H", "X"]);
  assert.equal(isSheetMuted(rows[4]), true);
  assert.equal(isSheetMuted(rows[5]), true);
});

test("칸 정렬: 용량은 숫자 환산, 상태는 급한 순", () => {
  const rows = [row("A", "가 12kg"), row("B", "가 2.5kg"), row("C", "가 100g", { status: "soldout" })];
  assert.deepEqual(sortSheetRows(rows, { key: "size", dir: "asc" }, () => 0).map((r) => r.sku_no), ["C", "B", "A"]);
  assert.deepEqual(sortSheetRows(rows, { key: "status", dir: "asc" }, () => 0).map((r) => r.sku_no), ["C", "B", "A"]);
});

test("빈 칸 숨김: 탭에서 전부 0·빈 칸이면 숨기고, 쿠팡 미입력은 값으로 본다", () => {
  const saip = [row("A", "가 1kg"), row("B", "나 2kg", { transit: 0, internal: 0 })];
  assert.deepEqual(hiddenSheetCols(saip), ["coupang", "transit", "incoming", "expiry"]);
  const nutty = [row("N", "너티 바삭", { brand: "nutty", coupang: null, coupang_missing: true, incoming: { qty: 5, expected_at: "2026-12-20" } })];
  assert.deepEqual(hiddenSheetCols(nutty), ["size", "transit", "expiry"]);
  // 늘 보이는 칸(상태·상품명·하루 출고·위킵·남은 날·소진일)은 숨기지 않는다
  const bare = [row("Z", "가", { available: 0, runway: null, stockout_date: null, unit_cost: null, value: null, total_stock: 0, scale: { pool: null, grade: null, value: null } })];
  assert.deepEqual(hiddenSheetCols(bare), ["size", "coupang", "transit", "incoming", "scale", "cost", "value", "expiry"]);
  assert.deepEqual(hiddenSheetCols([]), []);
});

test("구분 줄: 전체 탭 제품 순서면 브랜드가 바뀌는 곳마다, 보류·판정 제외는 맨 아래 한 줄", () => {
  const rows = [
    row("N1", "너티 바삭", { brand: "nutty", supplier: "너티" }),
    row("N2", "너티 쫀득", { brand: "nutty", supplier: "너티" }),
    row("F1", "파미나 1kg"),
    row("V1", "벳 1kg", { supplier: "벳라이프" }),
    row("H1", "보류 1kg", { held: true, status: "order" }),
  ];
  const { tabs, own } = tabsFor(rows);
  const brandOf = (r) => sheetBrandTab(r, tabs, own);
  const sorted = sortSheetRows(rows, null, (r) => brandOf(r).order);
  const items = sheetItems(sorted, true, brandOf);
  assert.deepEqual(items.map((i) => (i.kind === "row" ? i.row.sku_no : i.kind === "brand" ? `[${i.label} ${i.count}]` : `[보류 ${i.count}]`)),
    ["[너티 2]", "N1", "N2", "[파미나 1]", "F1", "[벳라이프 1]", "V1", "[보류 1]", "H1"]);
  // 브랜드 줄 없이(한 브랜드 탭이거나 칸 정렬 중)
  assert.deepEqual(sheetItems(sorted, false, brandOf).map((i) => i.kind), ["row", "row", "row", "row", "muted", "row"]);
});

test("실데이터 이름(2026-12-08): 앞 공급사·N&D 표기를 떼고 정렬해 같은 제품이 붙는다(화면 글자는 그대로)", () => {
  assert.equal(sheetSortHead("파미나 N&D 펌킨 독 닭고기&석류"), "펌킨 독 닭고기&석류");
  assert.equal(sheetSortHead("벳라이프 레날"), "레날");
  assert.equal(sheetSortHead("펌킨 독 멧돼지&사과"), "펌킨 독 멧돼지&사과");
  const rows = [
    row("A", "파미나 N&D 펌킨 독 닭고기&석류 미니 2.5kg"),
    row("B", "펌킨 독 멧돼지&사과 12kg"),
    row("C", "펌킨 독 닭고기&석류 100g"),
    row("D", "오션 독 대구&오렌지 7kg"),
    row("E", "펌킨 독 멧돼지&사과 100g"),
    row("F", "펌킨 독 멧돼지&사과 7kg"),
    row("G", "펌킨 독 멧돼지&사과"),
  ];
  assert.deepEqual(sortSheetRows(rows, null, () => 0).map((r) => r.sku_no), ["D", "C", "A", "E", "F", "B", "G"]);
  assert.equal(sheetName(rows[0]).head, "파미나 N&D 펌킨 독 닭고기&석류");
});

test("쿠팡 칸: 탭 전체가 쿠팡 0 이어도(재고 소진) 숨기지 않는다, 입고 중만 있어도 보인다(검수 M1)", () => {
  const allZero = [row("A", "가 1kg", { coupang: 0 }), row("B", "나 1kg", { coupang: 0 })];
  assert.equal(hiddenSheetCols(allZero).includes("coupang"), false);
  const inboundOnly = [row("A", "가 1kg", { coupang: null, coupang_inbound: 24 })];
  assert.equal(hiddenSheetCols(inboundOnly).includes("coupang"), false);
  const none = [row("A", "가 1kg", { coupang: null, coupang_inbound: null })];
  assert.equal(hiddenSheetCols(none).includes("coupang"), true);
});

test("유통기한 칸: 입고분만 있는 상품도 날짜가 있고, 그런 탭에서도 칸이 숨지 않는다(검수 M2)", () => {
  const lot = (d) => ({ expiry: d, after_existing: true });
  const incomingOnly = row("A", "가 1kg", { expiry: { primary: null, incoming: lot("2027-04-15"), lots: [], tone: null, months_left: null, recheck: false, promoted: null } });
  assert.equal(sheetExpiryDate(incomingOnly), "2027-04-15");
  assert.equal(hiddenSheetCols([incomingOnly]).includes("expiry"), false);
  const both = row("B", "나 1kg", { expiry: { primary: lot("2027-01-15"), incoming: lot("2027-06-15"), lots: [], tone: "normal", months_left: 1, recheck: true, promoted: null } });
  assert.equal(sheetExpiryDate(both), "2027-01-15");
  assert.equal(sheetExpiryDate(row("C", "다 1kg")), null);
  // 정렬도 보이는 날짜로
  assert.deepEqual(sortSheetRows([incomingOnly, both, row("C", "다 1kg")], { key: "expiry", dir: "asc" }, () => 0).map((r) => r.sku_no), ["B", "A", "C"]);
});

test("공급사 접두어는 낱말 경계에서만 떼고, 「N&D펌킨」 붙여쓰기도 뗀다(검수 L2)", () => {
  assert.equal(sheetSortHead("파미나 N&D 펌킨 독"), "펌킨 독");
  assert.equal(sheetSortHead("파미나N&D 펌킨 독"), "펌킨 독");
  assert.equal(sheetSortHead("N&D펌킨 독"), "펌킨 독");
  assert.equal(sheetSortHead("파미나스 사료"), "파미나스 사료");
  assert.equal(sheetSortHead("파미나"), "");
  assert.equal(sheetSortHead("N&DX 라인"), "N&DX 라인");
});

test("용량: 쉼표 소수(1,5kg)와 천 단위(1,000g), 괄호 토막은 묶음 수 아님(검수 L3)", () => {
  assert.equal(parseSizeNumber("1,5"), 1.5);
  assert.equal(parseSizeNumber("1,000"), 1000);
  assert.equal(parseSizeNumber("12.5"), 12.5);
  assert.deepEqual(parseSize("1,5kg"), { amount: 1500, count: null });
  assert.deepEqual(parseSize("1,000g"), { amount: 1000, count: null });
  assert.deepEqual(parseSize("(3개월) 2kg"), { amount: 2000, count: null });
  assert.deepEqual(parseSize("3개월"), { amount: null, count: null });
  assert.deepEqual(parseSize("2kg (3개입) 2개"), { amount: 2000, count: 2 });
  assert.deepEqual(["2kg", "1,5kg", "1,000g"].sort(compareSize), ["1,000g", "1,5kg", "2kg"]);
});

test("탭을 바꿔 정렬하던 칸이 숨으면 제품 순서로(검수 L6)", () => {
  assert.equal(sheetSortFor({ key: "coupang", dir: "desc" }, ["coupang", "transit"]), null);
  assert.deepEqual(sheetSortFor({ key: "value", dir: "desc" }, ["coupang"]), { key: "value", dir: "desc" });
  assert.equal(sheetSortFor(null, ["coupang"]), null);
});

test("기억한 보기 읽기: 아는 값만, 나머지는 null(검수 L9)", () => {
  for (const v of ["product", "sheet", "options", "price"]) assert.equal(parseInvView(v), v);
  for (const v of [null, undefined, "", "Sheet", "table", 1, {}]) assert.equal(parseInvView(v), null);
});

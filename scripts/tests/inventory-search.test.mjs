// npm test  (= node --test scripts/tests/*.test.mjs)
// 재고 화면 상품 검색(2026-12-15): 검색 판정은 src/lib/inventory.ts normalizeQuery · matchesQuery · filterByQuery 하나. 화면은 부르기만 한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeQuery, matchesQuery, filterByQuery, filterByCard } from "../../src/lib/inventory.ts";

const row = (sku, o = {}) => ({
  sku_no: sku, name: null, bare_name: null, barcode: null, product_code: null, supplier: null, component: null,
  status: "ok", base_status: "ok", held: false, group: "ok", ...o,
});
const skus = (rows) => rows.map((r) => r.sku_no);

test("normalizeQuery: NFKC → 폭 없는 공백 제거 → 공백 제거 → 소문자", () => {
  assert.equal(normalizeQuery(" Farmina  N&D "), "farminan&d");
  assert.equal(normalizeQuery("ＦＡＲＭＩＮＡ"), "farmina"); // 전각
  assert.equal(normalizeQuery("Ｎ＆Ｄ"), "n&d"); // 전각 &
  assert.equal(normalizeQuery("파\u200B미\u200C나\u200D\uFEFF"), "파미나");
  assert.equal(normalizeQuery("파미나".normalize("NFD")), "파미나".normalize("NFC"));
  assert.equal(normalizeQuery("파　미나"), "파미나"); // 전각 공백
  assert.equal(normalizeQuery(null), "");
  assert.equal(normalizeQuery(undefined), "");
});

test("띄어쓰기·대소문자를 무시한다", () => {
  const r = row("S1", { name: "[사입][파미나] N&D 캣 Pumpkin 1.5kg" });
  assert.ok(matchesQuery(r, "pumpkin"));
  assert.ok(matchesQuery(r, "PUMP KIN"));
  assert.ok(matchesQuery(r, "캣pumpkin"));
  assert.ok(matchesQuery(r, " 캣  Pump "));
  assert.ok(!matchesQuery(r, "독"));
});

test("null 칸은 건너뛰고, 다른 칸(바코드·상품코드·SKU·공급사·구성)에서 찾는다", () => {
  const r = row("WK-0042", { name: "바삭 큐브", barcode: "8809123456789", product_code: "P00012", supplier: "파미나", component: null });
  assert.ok(matchesQuery(r, "8809123"));
  assert.ok(matchesQuery(r, "p00012"));
  assert.ok(matchesQuery(r, "wk-0042"));
  assert.ok(matchesQuery(r, "파미나"));
  assert.ok(!matchesQuery(r, "null")); // null 이 글자 "null" 로 섞이지 않는다
  assert.ok(!matchesQuery(row("EMPTY"), "x"));
  // 바코드가 숫자로 와도 글자로 찾는다
  assert.ok(matchesQuery(row("NUM", { barcode: 8809123456789 }), "880912"));
});

test("칸 경계를 넘는 일치는 없다", () => {
  const r = row("S", { name: "ab", bare_name: null, barcode: "cd" });
  assert.ok(!matchesQuery(r, "abcd"));
  assert.ok(matchesQuery(r, "ab"));
});

test("「&」: 반각·전각·띄어쓰기 섞여도 같다", () => {
  const r = row("ND", { name: "파미나 N & D 오션" });
  assert.ok(matchesQuery(r, "N&D"));
  assert.ok(matchesQuery(r, "Ｎ＆Ｄ"));
  assert.ok(matchesQuery(r, "n &d"));
  assert.ok(!matchesQuery(r, "N+D"));
});

test("NFC/NFD 섞임: 데이터가 NFD 여도, 검색어가 NFD 여도 찾는다", () => {
  const nfd = row("NFD", { name: "고네이티브 연어".normalize("NFD") });
  const nfc = row("NFC", { name: "고네이티브 연어".normalize("NFC") });
  for (const q of ["네이티브", "네이티브".normalize("NFD")]) {
    assert.deepEqual(skus(filterByQuery([nfd, nfc], q)), ["NFD", "NFC"], q.length);
  }
});

test("폭 없는 공백(U+200B)이 데이터·검색어 어디에 있어도 찾는다", () => {
  const r = row("ZW", { name: "에너젯\u200B바" });
  assert.ok(matchesQuery(r, "에너젯바"));
  assert.ok(matchesQuery(row("ZW2", { name: "에너젯바" }), "에너\u200B젯바"));
  assert.ok(matchesQuery(row("BOM", { name: "\uFEFF냠냠" }), "냠냠"));
  assert.ok(matchesQuery(row("WJ", { name: "퓨" + String.fromCharCode(0x2060) + "레" }), "퓨레"));
  assert.ok(matchesQuery(row("SHY", { name: "바" + String.fromCharCode(0x00ad) + "삭" }), "바삭"));
});

test("하이픈은 지우지 않는다(오메가-3 과 오메가3 은 다르다)", () => {
  assert.ok(matchesQuery(row("H", { name: "오메가-3" }), "오메가-3"));
  assert.ok(!matchesQuery(row("H2", { name: "오메가3" }), "오메가-3"));
});

test("전각 문자: 데이터·검색어 어느 쪽이 전각이어도 찾는다", () => {
  assert.ok(matchesQuery(row("FW", { name: "ＶＥＴＬＩＦＥ 레날 ２kg" }), "vetlife 레날 2"));
  assert.ok(matchesQuery(row("HW", { name: "Vetlife Renal 2kg" }), "ｒｅｎａｌ２"));
});

test("정규화하면 빈 검색어(공백·폭 없는 공백뿐)는 거르지 않는다", () => {
  const rows = [row("A", { name: "a" }), row("B", { name: "b" })];
  for (const q of ["", "   ", "\u200B", "　\uFEFF"]) {
    assert.equal(filterByQuery(rows, q), rows, JSON.stringify(q));
    assert.ok(matchesQuery(rows[0], q));
  }
});

test("filterByQuery 는 순서를 지키고, 카드 필터와 동시에 걸 수 있다", () => {
  const rows = [
    row("SOLD_FA", { name: "파미나 A", status: "soldout", base_status: "soldout", group: "act" }),
    row("OK_FA", { name: "파미나 B", status: "ok", base_status: "ok", group: "ok" }),
    row("SOLD_GO", { name: "고네이티브 C", status: "soldout", base_status: "soldout", group: "act" }),
    row("LATE_FA", { name: "파미나 D", status: "late", base_status: "soldout", group: "act" }),
  ];
  assert.deepEqual(skus(filterByQuery(rows, "파미나")), ["SOLD_FA", "OK_FA", "LATE_FA"]);
  const both = filterByQuery(filterByCard(rows, "soldout"), "파미나");
  assert.deepEqual(skus(both), ["SOLD_FA", "LATE_FA"]);
  // 순서를 바꿔 걸어도 같다
  assert.deepEqual(skus(filterByCard(filterByQuery(rows, "파미나"), "soldout")), skus(both));
});

test("보류 행: 검색만 하면 잡히고, 카드 필터와 같이 걸면 카드 숫자처럼 빠진다", () => {
  const rows = [
    row("HELD", { name: "오리젠 캣 보류", status: "soldout", base_status: "soldout", held: true, group: "hold" }),
    row("LIVE", { name: "오리젠 캣 판매", status: "soldout", base_status: "soldout", held: false, group: "act" }),
  ];
  assert.deepEqual(skus(filterByQuery(rows, "오리젠")), ["HELD", "LIVE"]);
  assert.deepEqual(skus(filterByQuery(filterByCard(rows, "soldout"), "오리젠")), ["LIVE"]);
});

test("같은 행을 여러 번 찾아도 결과가 같다(행별 캐시)", () => {
  const r = row("C", { name: "캐시 확인" });
  assert.ok(matchesQuery(r, "캐시"));
  assert.ok(matchesQuery(r, "확인"));
  assert.ok(!matchesQuery(r, "없음"));
});

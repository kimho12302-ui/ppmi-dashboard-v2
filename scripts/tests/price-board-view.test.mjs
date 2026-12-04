// npm test
// 「가격」 보기 시안 B 화면 분류(src/lib/price-board-view.ts): 비교·한 곳·판매처 없음, 「고칠 것」 순서, 표에 보이는 묶음 줄, 열 고르기.
// 자료는 buildBoard 로 만든 작은 합성 판매처 상품(판정은 서버 값 그대로 쓰는지 본다).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBoard } from "../../src/lib/price-board-core.ts";
import { cellStatus, classifyBoard, idleReason, productView, reasonSummary, shortLabel, shownCompare, storeGroupName, usedColumns } from "../../src/lib/price-board-view.ts";

const COLS = { ss: ["smartstore", "ironpet", null], seller: ["coupang", "A01", "seller"], rg: ["coupang", "A01", "rocket_growth"], shop1: ["cafe24", "shop1", null], shop2: ["cafe24", "shop2", null] };
let seq = 0;
/** 판매처 상품 한 줄 + 연결 한 줄 */
function item(col, product_key, bundle_qty, sale_price, over = {}) {
  const [channel, store, sales_type] = COLS[col];
  const id = String(++seq);
  const row = {
    snap_date: "2026-12-04", channel, store, sales_type: sales_type ?? "normal", product_id: id, option_id: "", product_name: `${product_key} ${bundle_qty ?? "세트"}`,
    option_name: null, list_price: null, sale_price, customer_price: null, discount_note: null, status: "SALE", on_sale: true, bundle_qty: null,
    stock: 10, item_winner: null, auto_pricing: null, seller_code: null, barcode: null, url: `https://example.test/${id}`, brand: "너티", ...over,
  };
  const map = { channel, store, product_id: id, option_id: "", product_key, sku_no: null, bundle_qty, confirmed: true };
  return { row, map };
}
function board(items) {
  return buildBoard({
    rows: items.map((i) => i.row), maps: items.map((i) => i.map), products: [], changes: [], suggest: () => null,
    productTab: () => ({ brand: "nutty", supplier: "너티" }),
  });
}
const label = (k) => ({ "smartstore:ironpet": "스마트스토어", "coupang:seller": "쿠팡 판매자배송", "coupang:rocket_growth": "쿠팡 로켓그로스", "cafe24:shop1": "카페24 아이언펫몰", "cafe24:shop2": "카페24 2번 몰" })[k] ?? k;

test("세 갈래: 판매처 2곳 이상 비교되는 제품 · 한 곳만 · 판매 중인 대표 칸 없음(품절·세트)", () => {
  const b = board([
    item("seller", "에너젯바", 1, 8900), item("shop2", "에너젯바", 1, 25000),
    item("rg", "단호박", 1, 9000),
    item("ss", "닭가슴살", 1, 5000, { stock: 0 }),
    item("shop1", "사운드 세트", null, 36000),
  ]);
  const v = classifyBoard(b.groups, b.columns.map((c) => c.key));
  assert.deepEqual(v.compare.map((p) => p.group.product_key), ["에너젯바"]);
  assert.deepEqual(v.single.map((p) => p.group.product_key), ["단호박"]);
  assert.deepEqual(v.none.map((p) => p.group.product_key).sort(), ["닭가슴살", "사운드 세트"].sort());
  // 세트로 판매 중인 제품을 「판매처 없음」 목록에 넣어도 실제 상태를 적는다
  const set = v.none.find((p) => p.group.product_key === "사운드 세트");
  assert.match(idleReason(set), /세트로 판매 중.*36,000원부터/);
  assert.equal(idleReason(v.none.find((p) => p.group.product_key === "닭가슴살")), "품절");
});

test("「고칠 것」: 경보 난 묶음만, 개당 차이 금액 큰 순(같으면 %), 동률 최저·최고 판매처를 모은다", () => {
  const b = board([
    // 껌: 쿠팡 두 곳 9,900, 카페24 두 몰 19,000 → 차이 9,100원(91.9%)
    item("seller", "껌", 1, 9900), item("rg", "껌", 1, 9900), item("shop1", "껌", 1, 19000), item("shop2", "껌", 1, 19000),
    // 퓨레: 5,900 vs 16,000 → 10,100원(171.2%)
    item("seller", "퓨레", 1, 5900), item("shop2", "퓨레", 1, 16000),
    // 사료 ×2: 개당 50,000 vs 60,000 → 10,000원(20%), ×1 은 차이 없음 → 접힌 묶음
    item("ss", "사료", 1, 50000), item("shop1", "사료", 1, 50000), item("ss", "사료", 2, 100000), item("shop1", "사료", 2, 120000),
    // 단호박: 10% 차이는 경보 아님
    item("shop1", "단호박", 1, 10000), item("shop2", "단호박", 1, 11000),
  ]);
  const v = classifyBoard(b.groups, b.columns.map((c) => c.key));
  assert.deepEqual(v.fixes.map((f) => [f.product_key, f.bundle_qty, f.diff_won]), [["퓨레", 1, 10100], ["사료", 2, 10000], ["껌", 1, 9100]]);
  const gum = v.fixes.find((f) => f.product_key === "껌");
  assert.equal(storeGroupName(gum.dear_columns, label), "카페24 두 몰");
  assert.equal(storeGroupName(gum.cheap_columns, label), "쿠팡 두 곳");
  assert.equal(gum.diff_pct, 91.9);
  const feed = v.fixes.find((f) => f.product_key === "사료");
  assert.equal(feed.folded, true, "×1 이 표에 보이는 줄이라 ×2 는 접힌 묶음");
  const feedView = v.compare.find((p) => p.group.product_key === "사료");
  assert.deepEqual(feedView.hidden_alert.map((r) => r.row.bundle_qty), [2]);
  // 비교 제품은 줄 차이 가장 큰 순
  assert.deepEqual(v.compare.map((p) => p.group.product_key), ["퓨레", "껌", "사료", "단호박"]);
});

test("칸 표시: 비싼 칸만 dear + 최저 대비 %, 최저 칸은 표시 없음", () => {
  const b = board([item("seller", "에너젯바", 1, 8900), item("shop1", "에너젯바", 1, 12500), item("shop2", "에너젯바", 1, 25000)]);
  const p = productView(b.groups[0], b.columns.map((c) => c.key));
  const by = Object.fromEntries(p.base.sells.map((s) => [s.column, s]));
  assert.equal(by["coupang:seller"].dear, false);
  assert.equal(by["coupang:seller"].over_pct, null);
  assert.equal(by["cafe24:shop1"].over_pct, 40.4);
  assert.equal(by["cafe24:shop2"].over_pct, 180.9);
});

test("표에 늘 보이는 줄: ×1, ×1 이 판매 안 하면 대표 칸 있는 가장 작은 묶음", () => {
  const b = board([
    item("ss", "껌", 1, 9900, { on_sale: false, status: "SUSPENSION" }), item("ss", "껌", 2, 15900), item("rg", "껌", 2, 15000), item("rg", "껌", 3, 21000),
  ]);
  const p = productView(b.groups[0], b.columns.map((c) => c.key));
  assert.equal(p.base.row.bundle_qty, 2);
  assert.deepEqual(p.rest.map((r) => r.row.bundle_qty), [1, 3], "판매 안 하는 ×1 도 접힌 묶음에 남아 연결 풀기에 닿는다");
});

test("표 열: 대표 칸이 있는 판매처만, 원래 순서", () => {
  const b = board([item("shop2", "A", 1, 1000), item("seller", "A", 1, 1000), item("ss", "B", 1, 1000, { stock: 0 })]);
  const v = classifyBoard(b.groups, b.columns.map((c) => c.key));
  assert.deepEqual(usedColumns(b.columns, v.compare).map((c) => c.key), ["coupang:seller", "cafe24:shop2"]);
});

test("판매처 이름 줄이기", () => {
  assert.equal(shortLabel("cafe24:shop2", "카페24 2번 몰"), "2번 몰");
  assert.equal(shortLabel("coupang:rocket_growth", "쿠팡 로켓그로스"), "로켓그로스");
  assert.equal(storeGroupName(["coupang:seller", "cafe24:shop1"], label), "쿠팡 판매자·아이언펫몰");
  assert.equal(storeGroupName(["coupang:seller"], label), "쿠팡 판매자배송");
});

test("「한 곳」은 제품 전체 판매처 수: 묶음마다 판매처가 갈리면 비교 표로", () => {
  const b = board([item("ss", "사료", 1, 50000), item("rg", "사료", 2, 98000), item("ss", "간식", 1, 3000), item("ss", "간식", 2, 5800)]);
  const v = classifyBoard(b.groups, b.columns.map((c) => c.key));
  assert.deepEqual(v.compare.map((p) => p.group.product_key), ["사료"]);
  assert.equal(v.compare[0].store_count, 2);
  assert.deepEqual(v.single.map((p) => p.group.product_key), ["간식"]);
  assert.equal(v.fixes.length, 0, "같은 묶음끼리 비교가 없으니 고칠 것은 없다");
});

test("「차이 N% 이상만」: 고칠 것이 0이면 켜져 있어도 전체", () => {
  const b = board([item("shop1", "단호박", 1, 10000), item("shop2", "단호박", 1, 11000), item("seller", "껌", 1, 9900), item("shop2", "껌", 1, 19000)]);
  const v = classifyBoard(b.groups, b.columns.map((c) => c.key));
  assert.deepEqual(shownCompare(v.compare, true, v.fixes.length).map((p) => p.group.product_key), ["껌"]);
  assert.equal(shownCompare(v.compare, true, 0).length, 2);
  assert.equal(shownCompare(v.compare, false, v.fixes.length).length, 2);
});

test("표 칸 상태: 연결 없음(null) · 0원? · 품절 · 판매 중지 · 세트", () => {
  const b = board([
    item("ss", "A", 1, 1000), item("seller", "A", 1, 0), item("rg", "A", 1, 1000, { stock: 0 }), item("shop1", "A", 1, 1000, { on_sale: false, status: "판매중지" }),
    item("shop2", "B", null, 30000),
  ]);
  const a = b.groups.find((g) => g.product_key === "A").rows[0];
  assert.equal(cellStatus(a, "smartstore:ironpet"), null, "대표 칸이 있으면 숫자를 그린다");
  assert.equal(cellStatus(a, "cafe24:shop2"), null, "연결 없음은 빈칸");
  assert.deepEqual([cellStatus(a, "coupang:seller").text, cellStatus(a, "coupang:seller").warn], ["0원?", true]);
  assert.equal(cellStatus(a, "coupang:rocket_growth").text, "품절");
  assert.equal(cellStatus(a, "cafe24:shop1").text, "판매 중지");
  const set = b.groups.find((g) => g.product_key === "B").rows[0];
  assert.equal(cellStatus(set, "cafe24:shop2").text, "세트");
  assert.equal(reasonSummary(["품절", "판매 중지", "품절"]), "품절 2 · 판매 중지 1");
});

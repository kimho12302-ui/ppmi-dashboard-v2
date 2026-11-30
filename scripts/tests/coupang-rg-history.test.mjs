// npm test  (= node --test scripts/tests/*.test.mjs)
// 쿠팡 옵션 상세 그래프 계산(src/lib/coupang-rg-history.ts)과 쿠팡 옵션별 표 정렬(src/lib/inventory.ts).
// 실례는 2026-11-30 DB 의 껌 2박스(96117368113)·바삭 1세트(96238816047) 기록을 줄인 것.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRgOptionChart, optionSeries, productSeries, rgArrivals, resolveSaleParts, splitRgSales, dateRange,
} from "../../src/lib/coupang-rg-history.ts";
import { summarizeCoupangRg, isRgWatch, isLiveSuspended } from "../../src/lib/inventory.ts";
import { buildComponentIndex } from "../../src/lib/product-components.ts";

const GUM2 = "96117368113";
const done1 = { shipmentId: "1121627248294625280", status: "STOWING", stowed: 30, requested: 30, inProgress: 0, expected: "2026-11-12" };
const pend2 = { shipmentId: "1128529405014982656", status: "INIT_COMPLETED", stowed: 0, requested: 30, inProgress: 30, expected: "2026-12-05" };
const done2 = { ...pend2, status: "STOWING", stowed: 30, inProgress: 0 };
const gum = (date, orderable, inbounds, o = {}) => ({ date, vendor_item_id: Number(GUM2), sale_suspended: false, orderable, inbounds, sales_30d: 54,
  product_name: "[2박스] 너티 하루루틴 스트레스제로껌", option_name: "2개 덴탈껌 225g", ...o });
const GUM_ROWS = [
  gum("2026-11-10", 49, [done1]),
  gum("2026-11-23", 31, []),
  gum("2026-11-25", 29, [pend2]),
  gum("2026-11-26", 29, [pend2]),
  gum("2026-11-27", 58, [done2]),
  gum("2026-11-30", 0, [done2], { sale_suspended: true }), // 09:42 판매중지로 0, 09:58 풀린 뒤 55
];

test("입고 도착: 진행 중 → 끝으로 바뀐 첫 아침 기록 날, 첫 기록일부터 끝나 있던 입고는 안 그림", () => {
  const a = rgArrivals(GUM_ROWS, "2026-11-10");
  assert.deepEqual([...a], [["2026-11-27", 30]]);
  // 첫 기록일 뒤에 처음 나타나 이미 끝나 있던 입고는 그 날로 센다
  const b = rgArrivals([{ date: "2026-11-10", inbounds: [] }, { date: "2026-11-13", inbounds: [{ ...done2, shipmentId: "x" }] }], "2026-11-10");
  assert.deepEqual([...b], [["2026-11-13", 30]]);
});

test("옵션 재고: 기록 없는 날·판매중지 0 은 전날 재고 − 전날 판매, 판매 원장 뒤 판매는 null", () => {
  const days = dateRange("2026-11-26", "2026-11-30");
  const sold = new Map([["2026-11-26", 1], ["2026-11-27", 2], ["2026-11-28", 0], ["2026-11-29", 1]]);
  const s = optionSeries(days, GUM_ROWS, sold, "2026-11-29", rgArrivals(GUM_ROWS, "2026-11-10"));
  assert.deepEqual(s.map((p) => [p.date, p.stock, p.est, p.susp, p.zero, p.arrived, p.sold]), [
    ["2026-11-26", 29, false, false, false, 0, 1],
    ["2026-11-27", 58, false, false, false, 30, 2],
    ["2026-11-28", 56, true, false, false, 0, 0],
    ["2026-11-29", 56, true, false, false, 0, 1],
    ["2026-11-30", 55, true, true, false, 0, null], // 판매중지 0 을 재고로 안 그림, 추정 55
  ]);
  // 0 아래로 안 내려가고, 판매중지 아닌 0 기록은 zero
  const z = optionSeries(["2026-11-01", "2026-11-02", "2026-11-03"], [{ date: "2026-11-01", vendor_item_id: 1, sale_suspended: false, orderable: 2 },
    { date: "2026-11-03", vendor_item_id: 1, sale_suspended: false, orderable: 0 }], new Map([["2026-11-01", 5]]), "2026-11-03", new Map());
  assert.deepEqual(z.map((p) => [p.stock, p.est, p.zero]), [[2, false, false], [0, true, false], [0, false, true]]);
});

test("제품 재고(봉): 옵션 재고 × 묶음 수 합, 판매중지 빨간 줄은 30일 판매가 있던 옵션만", () => {
  const p = (stock, o = {}) => ({ date: "d", sold: 0, stock, est: false, susp: false, zero: false, arrived: 0, ...o });
  const s = productSeries(["d"], [
    { qty: 2, live: true, series: [p(55, { est: true, susp: true, arrived: 1 })] },
    { qty: 3, live: true, series: [p(24)] },
    { qty: 1, live: false, series: [p(null, { susp: true })] }, // 죽은 판매중지 등록
  ], new Map([["d", 7]]), "d");
  assert.deepEqual(s[0], { date: "d", sold: 7, stock: 182, est: true, susp: true, zero: false, arrived: 2 });
  const dead = productSeries(["d"], [{ qty: 1, live: false, series: [p(0, { susp: true })] }], undefined, null);
  assert.equal(dead[0].susp, false);
  assert.equal(dead[0].sold, null);
});

test("판매 → 옵션: 판매 구성표 (품목, 묶음), 이름에 숫자 없는 판매 상품은 같은 단가 최다 묶음으로", () => {
  const pc = {
    "냠 단호박": [{ component: "냠 단호박", qty: 1 }],
    "냠 단호박_낱개": [{ component: "냠 단호박", qty: 2 }],
    "스트레스제로껌": [{ component: "스트레스제로껌", qty: 1 }],
    "바삭! 닭가슴살 * 4개": [{ component: "바삭 닭가슴살", qty: 4 }],
    "바삭 닭가슴살 3개": [{ component: "바삭 닭가슴살", qty: 3 }],
  };
  const sale = (product, quantity, revenue, date = "2026-11-20") => ({ date, product, quantity, revenue });
  const rows = [
    sale("냠 단호박", 2, 19800), sale("냠 단호박", 1, 16900), sale("냠 단호박_낱개", 3, 50700),
    sale("스트레스제로껌", 2, 19800),
    sale("바삭! 닭가슴살 * 4개", 1, 22900), sale("바삭 닭가슴살 3개", 5, 114500), // 4개 이름은 숫자가 있어 단가로 안 바꿈
  ];
  const r = resolveSaleParts(rows, (p) => pc[p]);
  assert.deepEqual(r.map((x) => x.map((p) => p.qty)), [[1], [2], [2], [1], [4], [3]]);
  const options = [
    { vendor_item_id: "N1", parts: [{ component: "냠 단호박", qty: 1 }], sales_30d: 31 },
    { vendor_item_id: "N2", parts: [{ component: "냠 단호박", qty: 2 }], sales_30d: 63 },
    { vendor_item_id: "G1", parts: [{ component: "스트레스제로껌", qty: 1 }], sales_30d: 74 },
    { vendor_item_id: "G1old", parts: [{ component: "스트레스 제로껌", qty: 1 }], sales_30d: null }, // 같은 묶음의 죽은 등록
    { vendor_item_id: "B4", parts: [{ component: "바삭 닭가슴살", qty: 4 }], sales_30d: 30 },
  ];
  const s = splitRgSales([...rows, sale("모르는 상품", 9, 0)], (p) => pc[p], options);
  assert.equal(s.byOption.get("N1").get("2026-11-20"), 2);
  assert.equal(s.byOption.get("N2").get("2026-11-20"), 4);
  assert.equal(s.byOption.get("G1").get("2026-11-20"), 2); // 판매 있는 옵션에 붙임
  assert.equal(s.byOption.get("G1old"), undefined);
  assert.equal(s.byComponent.get("냠단호박").get("2026-11-20"), 2 + 2 + 6);
  assert.deepEqual(s.unmatched.map((u) => [u.product, u.qty]), [["바삭 닭가슴살 3개", 5], ["모르는 상품", 9]]);
  assert.deepEqual(s.ambiguous, []);
});

test("판매 → 옵션: 판매 구성표에 띄어쓰기만 다른 두 철자 줄이 있어도 한 번만 센다(실제 색인 경로)", () => {
  const index = buildComponentIndex([
    { brand: "nutty", sale_product: "스트레스 제로 껌", component: "스트레스제로껌", qty: 1, price_share: 1 },
    { brand: "nutty", sale_product: "스트레스제로껌", component: "스트레스제로껌", qty: 1, price_share: 1 },
  ], { warn: () => {} });
  const partsOf = (p) => index.get("nutty", p);
  const rows = [{ date: "2026-11-20", product: "스트레스제로껌", quantity: 2, revenue: 19800 }, { date: "2026-11-20", product: "스트레스 제로 껌", quantity: 1, revenue: 9900 }];
  assert.deepEqual(resolveSaleParts(rows, partsOf), [[{ component: "스트레스제로껌", qty: 1 }], [{ component: "스트레스제로껌", qty: 1 }]]);
  const s = splitRgSales(rows, partsOf, [{ vendor_item_id: "G1", parts: [{ component: "스트레스제로껌", qty: 1 }], sales_30d: 74 }]);
  assert.equal(s.byOption.get("G1").get("2026-11-20"), 3);
  assert.equal(s.byComponent.get("스트레스제로껌").get("2026-11-20"), 3);
});

test("옵션 그래프 응답: 껌 2박스 11-27 입고 +30, 11-30 판매중지 추정, 제품 단위는 봉", () => {
  const BOX3 = { date: "2026-11-30", vendor_item_id: 96120876984, sale_suspended: false, orderable: 24, inbounds: [], sales_30d: 95 };
  const c = buildRgOptionChart({
    rows: [...GUM_ROWS, BOX3],
    map: [{ vendor_item_id: GUM2, qty: 2, component: "스트레스제로껌" }, { vendor_item_id: 96120876984, qty: 3, component: "스트레스제로껌" }],
    sales: [{ date: "2026-11-27", product: "스트레스제로껌 2개", quantity: 3, revenue: 47700 }, { date: "2026-11-28", product: "스트레스제로껌 3개", quantity: 1, revenue: 22900 }],
    sales_through: "2026-11-29",
    partsOf: (p) => ({ "스트레스제로껌 2개": [{ component: "스트레스제로껌", qty: 2 }], "스트레스제로껌 3개": [{ component: "스트레스제로껌", qty: 3 }] })[p],
  }, GUM2, "2026-11-26", "2026-11-30");
  assert.equal(c.name, "[2박스] 너티 하루루틴 스트레스제로껌 / 2개 덴탈껌 225g");
  assert.deepEqual(c.option.map((p) => p.stock), [29, 58, 55, 55, 55]);
  assert.equal(c.option[1].arrived, 30);
  assert.equal(c.option[4].susp, true);
  assert.equal(c.product.options, 2);
  assert.deepEqual(c.product.series.map((p) => p.arrived), [0, 60, 0, 0, 0]);
  assert.deepEqual(c.product.series.map((p) => p.sold), [0, 6, 3, 0, null]);
  assert.equal(c.product.series[4].stock, 55 * 2 + 24 * 3);
  assert.equal(buildRgOptionChart({ rows: GUM_ROWS, map: [], sales: [], sales_through: null, partsOf: () => undefined }, "1", "2026-11-26", "2026-11-30"), null);
});

test("쿠팡 옵션별 표: 30일 판매 있던 판매중지는 맨 위 묶음(남은 날 없음이라 품절임박 뒤), 남은 날은 null", () => {
  const row = (vid, o) => ({ date: "2026-11-30", vendor_item_id: vid, sale_suspended: false, inbound: 0, product_name: `p${vid}`, option_name: "o", ...o });
  const s = summarizeCoupangRg([
    row(1, { orderable: 0, sale_suspended: true, sales_30d: 54 }), // 껌 2박스: 판매중지(살아 있음)
    row(2, { orderable: 1, sales_30d: 88 }), // 바삭 1세트: 남은 날 0.3일
    row(3, { orderable: 30, sales_30d: 30 }), // 정상
    row(4, { orderable: 0, sale_suspended: true, sales_30d: null }), // 죽은 판매중지
    row(5, { orderable: 4, sales_30d: 30 }), // 품절임박 4일
  ], [], "2026-11-30");
  assert.deepEqual(s.options.map((o) => o.vendor_item_id), ["2", "5", "1", "3", "4"]);
  const gum2 = s.options.find((o) => o.vendor_item_id === "1");
  assert.equal(gum2.status, "suspended");
  assert.equal(gum2.runway, null); // 쿠팡이 준 0 으로 「0일」을 만들지 않음
  assert.equal(isLiveSuspended(gum2), true);
  assert.deepEqual(s.options.map(isRgWatch), [true, true, true, false, false]);
});

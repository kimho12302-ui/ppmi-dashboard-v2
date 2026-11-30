// npm test  (= node --test scripts/tests/*.test.mjs)
// 판매 구성표 색인(src/lib/product-components.ts). 띄어쓰기만 다른 두 철자 줄이 한 키로 겹칠 때 (2026-11-30).
// 실례는 DB product_components 의 「스트레스 제로 껌」(manual)·「스트레스제로껌」(auto),
// 「마그네타 미니」(auto)·「마그네타미니」(manual).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildComponentIndex, expandSales, singleComponentOf, isMultiComponent,
} from "../../src/lib/product-components.ts";

const GUM_ROWS = [
  { brand: "nutty", sale_product: "스트레스 제로 껌", component: "스트레스제로껌", qty: 1, price_share: 1, source: "manual" },
  { brand: "nutty", sale_product: "스트레스제로껌", component: "스트레스제로껌", qty: 1, price_share: 1, source: "auto" },
];

const quiet = () => {};

test("같은 조각의 두 철자 줄: 한 번만 센다(수량 1배, 매출 전액, 구매자 그대로)", () => {
  const index = buildComponentIndex(GUM_ROWS, { warn: quiet });
  assert.equal(index.size, 1);
  assert.deepEqual(index.get("nutty", "스트레스제로껌"), [{ component: "스트레스제로껌", qty: 1, share: 1, primary: true }]);
  assert.deepEqual(index.get("nutty", "스트레스 제로 껌"), index.get("nutty", "스트레스제로껌"));
  const out = expandSales([{ brand: "nutty", product: "스트레스제로껌", quantity: 1, revenue: 9900, buyers: 1 }], index);
  assert.equal(out.length, 1);
  assert.equal(out[0].product, "스트레스제로껌");
  assert.equal(out[0].quantity, 1);
  assert.equal(out[0].revenue, 9900);
  assert.equal(out[0].buyers, 1);
  assert.equal(out[0].sale_product, "스트레스제로껌");
});

test("같은 조각의 두 철자 줄: 한 품목 묶음으로 판정(세트 아님)", () => {
  const index = buildComponentIndex(GUM_ROWS, { warn: quiet });
  assert.equal(singleComponentOf(index, "nutty", "스트레스제로껌"), "스트레스제로껌");
  assert.equal(isMultiComponent(index, "nutty", "스트레스 제로 껌"), false);
});

test("품목 이름 띄어쓰기만 다르면 같은 조각으로 보고, 행 순서와 상관없이 같은 줄을 고른다", () => {
  const rows = [
    { brand: "saip", sale_product: "마그네타 미니", component: "마그네타 미니", qty: 1, price_share: 1, source: "auto" },
    { brand: "saip", sale_product: "마그네타미니", component: "마그네타미니", qty: 1, price_share: 1, source: "manual" },
  ];
  const a = buildComponentIndex(rows, { warn: quiet }).get("saip", "마그네타미니");
  const b = buildComponentIndex([...rows].reverse(), { warn: quiet }).get("saip", "마그네타미니");
  assert.equal(a.length, 1);
  assert.deepEqual(a, b);
});

test("두 철자가 같은 세트: 세트 한 벌만", () => {
  const rows = [
    { brand: "balancelab", sale_product: "뉴트리션 + 종이결과지", component: "큐모발검사 뉴트리션", qty: 1, price_share: 0.9 },
    { brand: "balancelab", sale_product: "뉴트리션 + 종이결과지", component: "종이결과지", qty: 1, price_share: 0.1 },
    { brand: "balancelab", sale_product: "뉴트리션+종이결과지", component: "큐모발검사 뉴트리션", qty: 1, price_share: 0.9 },
    { brand: "balancelab", sale_product: "뉴트리션+종이결과지", component: "종이결과지", qty: 1, price_share: 0.1 },
  ];
  const warns = [];
  const index = buildComponentIndex(rows, { warn: (m) => warns.push(m) });
  const parts = index.get("balancelab", "뉴트리션 + 종이결과지");
  assert.deepEqual(parts.map((p) => [p.component, p.qty, p.primary]), [["큐모발검사 뉴트리션", 1, true], ["종이결과지", 1, false]]);
  const out = expandSales([{ brand: "balancelab", product: "뉴트리션+종이결과지", quantity: 2, revenue: 100000 }], index);
  assert.deepEqual(out.map((r) => [r.product, r.quantity, r.revenue]), [["큐모발검사 뉴트리션", 2, 90000], ["종이결과지", 2, 10000]]);
  assert.deepEqual(warns, []);
  assert.deepEqual(index.conflicts, []);
});

test("두 철자의 조각이 다르면 예전처럼 전부 쌓고 충돌로 남긴다", () => {
  const rows = [
    { brand: "nutty", sale_product: "냠 2개", component: "냠 단호박", qty: 2, price_share: 1 },
    { brand: "nutty", sale_product: "냠2개", component: "냠 단호박", qty: 1, price_share: 1 },
  ];
  const warns = [];
  const index = buildComponentIndex(rows, { warn: (m) => warns.push(m) });
  assert.equal(index.get("nutty", "냠 2개").length, 2);
  assert.equal(warns.length, 1);
  assert.deepEqual(index.conflicts, ["nutty|냠2개"]);
  const reversed = buildComponentIndex([...rows].reverse(), { warn: quiet });
  assert.deepEqual(reversed.get("nutty", "냠 2개"), index.get("nutty", "냠 2개"));
});

test("겹치지 않는 표는 예전과 같다", () => {
  const index = buildComponentIndex([
    { brand: "nutty", sale_product: "스트레스제로껌 2개", component: "스트레스제로껌", qty: 2, price_share: 1 },
  ], { warn: quiet });
  const out = expandSales([{ brand: "nutty", product: "스트레스 제로껌 2개", quantity: 3, revenue: 30000 }], index);
  assert.deepEqual(out.map((r) => [r.product, r.quantity, r.revenue]), [["스트레스제로껌", 6, 30000]]);
  assert.deepEqual(index.conflicts, []);
});

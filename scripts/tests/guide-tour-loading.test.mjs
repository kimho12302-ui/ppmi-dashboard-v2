// npm test  (= node --test scripts/tests/*.test.mjs)
// 가이드 투어 「화면을 불러오는 중」 판단(2026-12-08, 재고 「시트처럼」 검수 M4). 한 보기에서만 있는 단계(optional)는 세지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { tourStillLoading } from "../../src/lib/guides/tour-loading.ts";
import inventory from "../../src/lib/guides/screens/inventory.ts";

const step = (target, optional) => ({ target, title: target, body: "", ...(optional ? { optional: true } : {}) });

test("보이는 단계가 절반 미만이면 불러오는 중, optional 은 세지 않는다", () => {
  const steps = [step(""), step("a"), step("b"), step("c", true), step("d", true), step("e", true)];
  assert.equal(tourStillLoading(steps, (t) => t === "a"), false); // a·b 중 1개 = 절반
  assert.equal(tourStillLoading(steps, () => false), true);
  assert.equal(tourStillLoading([step(""), step("x", true)], () => false), false);
});

test("재고 가이드: 시트 보기(행 0개 포함)·가격 보기는 다 그린 화면, 데이터 오기 전은 불러오는 중", () => {
  const shown = (set) => (t) => set.includes(t);
  const sheetNoRows = ["inventory-freshness", "inventory-cards", "inventory-value-card", "inventory-tabs", "inventory-view", "inventory-sheet", "shell-manual"];
  assert.equal(tourStillLoading(inventory.tour, shown(sheetNoRows)), false);
  const price = ["inventory-freshness", "inventory-tabs", "inventory-view", "shell-manual"];
  assert.equal(tourStillLoading(inventory.tour, shown(price)), false);
  assert.equal(tourStillLoading(inventory.tour, shown(["shell-manual"])), true);
});

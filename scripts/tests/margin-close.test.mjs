// npm test. 월 확정 마진(src/lib/margin-close.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { closeNote, compareClose, fromLedger, toLedger, validateCloseRows } from "../../src/lib/margin-close.ts";

const close = (over = {}) => ({
  month: "2026-11", brand: "saip", net: 1000000, cost: 600000, fee: 50000, benefit: 20000, ship_in: 30000, ship_cost: 70000, storage: 20000, ads: 120000,
  profit: 150000, uncosted_net: 0, uncosted_ads: 0, note: null, ...over,
});
const check = (r) => validateCloseRows(r, "2027-01-10");

test("끝난 달만, 항목 합이 이익과 맞을 때만 받는다", () => {
  assert.equal(check([close({ month: "2026-12" })]).ok, true);
  assert.equal(check([close({ month: "2027-01" })]).ok, false);
  assert.equal(check([close({ profit: 151000 })]).ok, false);
  assert.equal(check([close(), close()]).ok, false);
  assert.equal(check([close({ note: "가".repeat(201) })]).ok, false);
});

test("원장에 비용은 음수로 넣고, 읽을 때 화면 부호와 빈칸이 그대로 돌아온다", () => {
  const c = close({ storage: null, profit: 170000 });
  const l = toLedger(c);
  assert.equal(l.reduce((s, r) => s + r.amount_excl_vat, 0), 170000);
  assert.equal(l.find((r) => r.item === "cogs").amount_excl_vat, -600000);
  assert.equal(l.some((r) => r.item === "pack_storage"), false);
  const back = fromLedger(l, 170000);
  assert.deepEqual([back.net, back.items.cost, back.items.ship_in, back.items.storage], [1000000, 600000, 30000, null]);
});

test("항목별 이익 영향의 합이 이익 차이와 같다", () => {
  const a = fromLedger(toLedger(close()), 150000);
  const e = { net: 1000000, items: { cost: 600000, fee: 55000, benefit: 18000, ship_in: 31000, ship_cost: 95000, storage: null, ads: 118000 }, profit: 145000 };
  const lines = compareClose([e], [a]);
  const profit = lines.find((x) => x.key === "profit");
  assert.equal(profit.effect, 5000);
  assert.equal(lines.filter((x) => x.key !== "profit").reduce((s, x) => s + (x.effect ?? 0), 0), 5000);
  assert.equal(lines.find((x) => x.key === "ship_cost").effect, 25000);
  assert.equal(lines.find((x) => x.key === "storage").estimate, null);
  assert.ok(Object.is(lines.find((x) => x.key === "cost").effect, 0));
});

test("원장에 칸이 없는 원가 모르는 매출은 메모에 남긴다", () => {
  assert.equal(closeNote(close({ uncosted_net: 1000, uncosted_ads: 200, note: "일부 추정" })), "원가 모르는 매출 1,000원과 그 광고비 200원은 넣지 않음 · 일부 추정");
  assert.equal(closeNote(close()), null);
});

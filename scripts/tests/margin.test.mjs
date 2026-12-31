// npm test. 이익(일별 매출 보고 마진과 같은 기준, src/lib/margin.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMargin, marginNotes, sumMargin, validateMarginRows } from "../../src/lib/margin.ts";

const row = (date, brand, over = {}) => ({
  date, brand, revenue: 110000, net: 100000, cost: 50000, fee: 6000, benefit: 1000, ship_in: 3000, ship_cost: 8000, storage: 2000, ads: 10000,
  profit: 26000, uncosted_net: 0, uncosted_ads: 0, estimated: false, held: false, ...over,
});
const check = (rows) => validateMarginRows(rows, "2027-01-05");

test("적재: 항목을 더하고 뺀 값이 이익과 맞아야 받는다", () => {
  assert.equal(check([row("2027-01-04", "saip")]).ok, true);
  assert.equal(check([row("2027-01-04", "saip", { profit: 26008 })]).ok, true);
  assert.match(check([row("2027-01-04", "saip", { profit: 27000 })]).details[0], /profit 과 다름/);
  // 묶인 칸은 null 로 적으면 받고, 안 적으면 거절한다
  const bundled = row("2027-01-04", "ironpet", { cost: 66000, fee: null, benefit: null, ship_in: null, ship_cost: null, storage: null, profit: 24000 });
  assert.equal(check([bundled]).ok, true);
  const gone = { ...bundled }; delete gone.fee;
  assert.equal(check([gone]).ok, false);
});

test("적재: 오늘 날짜, 모르는 칸, 겹친 줄은 거절", () => {
  assert.equal(check([row("2027-01-05", "saip")]).ok, false);
  assert.equal(check([row("2027-01-04", "saip", { memo: "x" })]).ok, false);
  assert.equal(check([row("2027-01-04", "saip"), row("2027-01-04", "saip")]).ok, false);
  assert.equal(check([row("2027-01-04", "pet")]).ok, false);
  assert.equal(check([]).ok, false);
});

test("합산: 자료가 없으면 0 이 아니라 null, 빠진 날을 브랜드별로 센다", () => {
  const rows = [row("2026-12-08", "nutty"), row("2026-12-08", "saip", { profit: -4000, ads: 40000, estimated: true })];
  const act = [{ brand: "nutty", date: "2026-12-01" }, { brand: "nutty", date: "2026-12-03" }, { brand: "nutty", date: "2026-12-03" }, { brand: "nutty", date: "2026-12-08" }, { brand: "saip", date: "2026-12-08" }];
  const m = buildMargin(rows, act);
  assert.equal(m.total.profit, 22000);
  assert.equal(m.total.rate, 11);
  assert.deepEqual(m.total.missing, [{ brand: "nutty", from: "2026-12-01", to: "2026-12-03", days: 2 }]);
  assert.equal(m.brands.saip.profit, -4000);
  assert.equal(m.brands.balancelab, undefined);
  assert.deepEqual(marginNotes(m.total, () => "너티"), ["너티 12/1~12/3 중 2일 이익 자료 없음", "수수료·적립 일부는 추정 비율"]);
  const none = sumMargin([], [{ brand: "nutty", date: "2026-09-01" }]);
  assert.deepEqual([none.profit, none.rate, none.missing.length], [null, null, 1]);
});

test("달별로 나누면 더한 값이 전체와 같다", () => {
  const m = buildMargin([row("2026-11-30", "saip"), row("2026-12-01", "saip")], []);
  assert.deepEqual(m.months.map((x) => [x.month, x.sum.profit]), [["2026-11", 26000], ["2026-12", 26000]]);
  assert.equal(m.total.profit, 52000);
});

test("실제 하루 값 모양: 사입은 모든 항목, 너티는 받은 배송비·보관비가 없음", () => {
  const saip = row("2026-12-28", "saip", { revenue: 2018500, net: 1835000, cost: 1265636, fee: 91450, benefit: 40819, ship_in: 71141, ship_cost: 107415, storage: 21969, ads: 91998, profit: 286855, estimated: true });
  const nutty = row("2026-12-28", "nutty", { revenue: 515191, net: 468355, cost: 202615, fee: 48341, benefit: 15367, ship_in: null, ship_cost: 84375, storage: null, ads: 87678, profit: 29977, estimated: true, held: true });
  assert.equal(check([saip, nutty]).ok, true);
  const m = buildMargin([saip, nutty], []);
  assert.deepEqual([m.brands.nutty.items.ship_in, m.brands.nutty.items.storage, m.total.items.ship_in, m.total.held], [null, null, 71141, 1]);
});

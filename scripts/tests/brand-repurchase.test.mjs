// npm test. 사입 재구매율·아이언펫 재검사율(src/lib/brand-repurchase.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { REPURCHASE_SPEC, repurchaseHeadline, repurchaseLines, validateRepurchaseRows } from "../../src/lib/brand-repurchase.ts";

const row = (brand, month, channel, customers, over = {}) => ({
  brand, cohort_month: `${month}-01`, channel, customers,
  eligible_30: customers, repeat_30: 0, eligible_60: customers, repeat_60: 0, eligible_90: customers, repeat_90: 0, eligible_180: 0, repeat_180: 0,
  as_of: "2026-12-30", ...over,
});
const good = () => [row("saip", "2026-01", "smartstore", 100, { repeat_90: 13 }), row("ironpet", "2026-01", "all", 20)];

test("큰 숫자: 관찰이 끝난 고객만 분모, 합으로 나눈다", () => {
  const rows = [row("saip", "2026-01", "smartstore", 100, { repeat_90: 10 }), row("saip", "2026-04", "cafe24", 300, { eligible_90: 100, repeat_90: 30 }), row("saip", "2026-12", "smartstore", 50, { eligible_90: 0 })];
  const h = repurchaseHeadline(rows, "all", REPURCHASE_SPEC.saip);
  assert.deepEqual([h.eligible, h.repeat, h.rate, h.to, h.verdict], [200, 40, 20, "2026-04-01", null]);
  assert.equal(repurchaseHeadline(rows, "smartstore", REPURCHASE_SPEC.saip).rate, 10);
});

test("아이언펫은 180일과 목표 30%로 판단", () => {
  const at = (eligible, repeat) => repurchaseHeadline([row("ironpet", "2026-01", "all", eligible, { eligible_180: eligible, repeat_180: repeat })], "all", REPURCHASE_SPEC.ironpet);
  assert.equal(at(40, 1).verdict, "missed");
  assert.equal(at(5, 1).verdict, "pending");
  assert.equal(at(0, 0).rate, null);
  assert.deepEqual([at(4, 0).rate, at(4, 0).verdict, at(4, 0).eligible], [null, null, 4]);
});

test("표: 기록이 빠진 칸을 관찰 중이나 0%로 적지 않는다", () => {
  const [dec, may, jan] = repurchaseLines([
    row("saip", "2026-01", "smartstore", 40, { repeat_90: 4 }),
    row("saip", "2026-05", "smartstore", 40, { eligible_90: 0, eligible_60: 10 }),
    row("saip", "2026-12", "smartstore", 40, { eligible_30: 0, eligible_60: 0, eligible_90: 0 }),
  ], "all", REPURCHASE_SPEC.saip);
  assert.deepEqual([jan.cells[90].state, jan.cells[90].rate], ["done", 10]);
  assert.deepEqual([may.cells[90].state, may.cells[90].rate, may.cells[60].state, may.cells[60].small], ["gap", null, "gap", true]);
  assert.equal(dec.cells[30].state, "watching");
});

test("적재 검사: 모르는 칸·잘린 요청·틀린 수는 통째로 거절하고 값을 오류에 싣지 않는다", () => {
  const today = "2026-12-31", ok = (rows) => validateRepurchaseRows(rows, today).ok;
  assert.equal(ok(good()), true);
  const leak = validateRepurchaseRows([{ ...good()[0], phone: "010-0000-0000" }, good()[1]], today);
  assert.equal(leak.ok, false);
  assert.doesNotMatch(JSON.stringify(leak), /010/);
  const change = (over) => [{ ...good()[0], ...over }, good()[1]];
  for (const bad of [
    [], null, [good()[0]], [good()[1]], [...good(), good()[0]], change({ brand: "nutty" }), change({ channel: "all" }), change({ channel: "coupang" }),
    change({ cohort_month: "2026-01-02" }), change({ as_of: "2027-01-01" }), change({ as_of: "2026-12-29" }), change({ customers: "100" }),
    change({ repeat_90: 101 }), change({ eligible_60: 90 }), change({ eligible_30: 101 }),
  ]) assert.equal(ok(bad), false);
});

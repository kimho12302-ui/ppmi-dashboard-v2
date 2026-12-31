// npm test. 밸런스랩 재검사율(src/lib/bl-retest.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { cohortLines, countSupplements, headline, isSettled, settledOn, validateRetestRows, wilson } from "../../src/lib/bl-retest.ts";

const row = (month, group, customers, r180, over = {}) => ({
  cohort_month: `${month}-01`, seller_group: group, customers, retest_30: 0, retest_90: 0, retest_180: r180,
  retest_30_ex14: 0, retest_90_ex14: 0, retest_180_ex14: r180, as_of: "2026-12-30", ...over,
});

test("180일 확정은 그 달 마지막 날 기준", () => {
  assert.equal(settledOn("2026-06-01", 180), "2026-12-27");
  assert.equal(isSettled("2026-06-01", 180, "2026-12-26"), false);
  assert.equal(isSettled("2026-06-01", 180, "2026-12-27"), true);
  assert.equal(settledOn("2028-02-01", 30), "2028-03-30");
});

test("머리 숫자는 월별 비율의 평균이 아니라 합으로 나눈 값, 관찰 중인 달은 뺀다", () => {
  const rows = [row("2026-01", "gonggu", 300, 3), row("2026-05", "smartstore", 100, 5), row("2026-07", "gonggu", 94, 1)];
  const h = headline(rows, "all");
  assert.deepEqual([h.customers, h.retested, h.rate], [400, 8, 2]);
  assert.equal(h.to, "2026-05-01");
  assert.equal(h.verdict, "missed");
  assert.equal(headline(rows, "smartstore").rate, 5);
  assert.equal(headline([rows[2]], "all").rate, null);
});

test("윌슨 구간과 목표 판단 보류", () => {
  const w = wilson(18, 810);
  assert.deepEqual([w.low.toFixed(1), w.high.toFixed(1)], ["1.4", "3.5"]);
  assert.equal(wilson(0, 0), null);
  assert.equal(headline([row("2026-01", "gonggu", 20, 5)], "all").verdict, "pending");
  assert.equal(headline([row("2026-01", "gonggu", 100, 60)], "all").verdict, "reached");
});

test("표: 30명 미만은 비율 없음, 관찰 중인 칸은 비율 없음, 판매처를 합치면 둘을 더한다", () => {
  const lines = cohortLines([row("2026-01", "gonggu", 20, 1), row("2026-01", "smartstore", 20, 1), row("2026-10", "gonggu", 50, 1)], "all");
  assert.deepEqual(lines.map((l) => l.month), ["2026-10-01", "2026-01-01"]);
  assert.equal(lines[1].cells[180].rate, 5);
  assert.equal(lines[0].cells[180].rate, null);
  assert.equal(lines[0].cells[30].settled, true);
  const small = cohortLines([row("2026-01", "gonggu", 20, 1)], "gonggu")[0].cells[180];
  assert.deepEqual([small.small, small.rate, small.count], [true, null, 1]);
});

test("적재 검사: 모르는 칸·틀린 크기 순서·겹친 줄은 통째로 거절하고 값을 오류에 싣지 않는다", () => {
  const today = "2026-12-31";
  assert.equal(validateRetestRows([row("2026-01", "gonggu", 10, 1), row("2026-01", "smartstore", 5, 0)], today).ok, true);
  const leak = validateRetestRows([row("2026-01", "gonggu", 10, 1, { buyer_mobile: "010-0000-0000" })], today);
  assert.equal(leak.ok, false);
  assert.doesNotMatch(JSON.stringify(leak), /010/);
  for (const bad of [
    [], null, [row("2026-01", "gonggu", 10, 1)], [row("2026-01", "gonggu", 1, 2)], [row("2026-01", "wadiz", 10, 1)], [row("2026-01", "gonggu", 10, 1, { cohort_month: "2026-01-02" })],
    [row("2026-01", "gonggu", 10, 1, { as_of: "2027-01-01" })], [row("2026-01", "gonggu", 10, 1, { customers: "10" })],
    [row("2026-01", "gonggu", 10, 1), row("2026-01", "gonggu", 10, 1)], [row("2026-01", "gonggu", 10, 1, { retest_180_ex14: 2 })],
    [row("2026-01", "gonggu", 10, 1), row("2026-02", "gonggu", 10, 1, { as_of: "2026-12-29" })],
  ]) assert.equal(validateRetestRows(bad, today).ok, false);
});

test("영양제: 단품과 검사 묶음을 합치지 않는다", () => {
  const l = (date, saleQuantity, exam, supplement) => ({ date, saleQuantity, exam, supplement });
  assert.deepEqual(countSupplements([l("2026-12-01", 2, 0, 2), l("2026-12-02", 1, 1, 1), l("2026-12-03", 3, 3, 0), l("2026-01-01", 9, 9, 9)], "2026-12-01", "2026-12-31"),
    { single: 2, bundle: 1, exam: 4 });
});

// npm test. 월말 예상(src/lib/month-projection.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { monthEndLine, projectMonthEnd } from "../../src/lib/month-projection.ts";

const p = (over = {}) => ({ month: "2026-12", brand: "all", minJudgeDays: 7, daysInMonth: 31, salesDays: 20, salesDaysRemaining: 11, paceStatus: "behind", target: { revenue: 6200 }, actual: { gonggu: 0 }, remaining: { dailyAvgRevenue: 100 }, ...over });
const fmt = (v) => `${v}원`;

test("하루 평균 × 그 달 날 수, 초반이거나 평균이 0이면 말하지 않는다", () => {
  assert.equal(projectMonthEnd({ daysInMonth: 31, paceStatus: "behind", dailyAvg: 100 }), 3100);
  assert.equal(projectMonthEnd({ daysInMonth: 31, paceStatus: "early", dailyAvg: 100 }), null);
  assert.equal(projectMonthEnd({ daysInMonth: 31, paceStatus: "n/a", dailyAvg: 0 }), null);
});

test("Overview 한 줄: 목표가 없으면 비율을 빼고, 공구가 있으면 적고, 달이 끝났으면 내지 않는다", () => {
  assert.equal(monthEndLine(p(), fmt), "이 속도면 12월 말 매출 3100원 (목표의 50%) · 판매 20일치 하루 평균 기준");
  assert.equal(monthEndLine(p({ target: { revenue: 0 }, actual: { gonggu: 5 } }), fmt), "이 속도면 12월 말 매출 3100원 · 판매 20일치 하루 평균 기준, 공구 포함");
  assert.equal(monthEndLine(p({ salesDaysRemaining: 0 }), fmt), null);
  assert.equal(monthEndLine(p({ paceStatus: "early" }), fmt), null);
  assert.equal(monthEndLine(p({ paceStatus: "n/a", target: { revenue: 0 }, salesDays: 2 }), fmt), null);
});

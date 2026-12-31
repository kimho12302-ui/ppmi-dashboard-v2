// npm test  (= node --test scripts/tests/*.test.mjs)
// src/lib/dashboard-health.ts coupangDailyLagIssue: 쿠팡 키워드 묶음이 원본보다 늦은 날을 「대시보드 상태」에 주의로 띄운다(2026-11-13)
import { test } from "node:test";
import assert from "node:assert/strict";
import { coupangDailyLagIssue, buildDashboardHealth } from "../../src/lib/dashboard-health.ts";

test("늦은 날이 없거나 점검을 못 했으면 이슈 없음", () => {
  assert.equal(coupangDailyLagIssue(null), null);
  assert.equal(coupangDailyLagIssue(undefined), null);
  assert.equal(coupangDailyLagIssue([]), null);
});

test("늦은 날이 있으면 주의, 날짜 정렬·6일 넘으면 줄여 적고 다시 묶는 SQL 을 안내", () => {
  const i = coupangDailyLagIssue(["2026-11-12", "2026-11-03", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08"]);
  assert.equal(i.level, "warn");
  assert.equal(i.title, "쿠팡 키워드 묶음이 원본보다 늦은 날 6일");
  assert.equal(i.since, "2026-11-03");
  assert.match(i.cause, /2026-11-03, 2026-11-05, 2026-11-06, 2026-11-07, 2026-11-08 외 1일/);
  assert.match(i.action, /coupang_keyword_daily_refresh\(array\['2026-11-03',.*'2026-11-12'\]::date\[\]\)/);
});

test("buildDashboardHealth 가 이슈로 넣는다", () => {
  const base = { sources: [], collectors: [], referenceDate: "2026-11-12", today: "2026-11-13", heartbeatNotes: [], ops: [], nowMs: Date.parse("2026-11-13T00:00:00Z") };
  const h = buildDashboardHealth({ ...base, coupangDailyLag: ["2026-11-12"] });
  assert.ok(h.issues.some((x) => x.key === "coupang-keyword-daily-lag"));
  assert.ok(!buildDashboardHealth(base).issues.some((x) => x.key === "coupang-keyword-daily-lag"));
});

// 2026-12-03 사입 발주 기록(saip-order-lines)은 크론에 붙기 전까지 실행 유예 8일(src/lib/collector-grace.ts RUN_GRACE_DAYS, 검수 H2)
test("실행 중단 기준일: 기본 2일, 발주 기록은 8일", async () => {
  const { staleRunCutoffOf, RUN_GRACE_DAYS } = await import("../../src/lib/collector-grace.ts");
  assert.equal(staleRunCutoffOf("wekeep-inventory", "2026-12-03"), "2026-12-01");
  assert.equal(staleRunCutoffOf("saip-order-lines", "2026-12-03"), "2026-11-25");
  assert.equal(RUN_GRACE_DAYS["saip-order-lines"], 8);
});

// 2026-12-31 실패 0개일 때의 메모 「all ok」 를 실패한 단계 이름으로 읽어 늘 「단계 실패」 가 떴다
test("daily-sync 메모: all ok 는 정상, 단계 이름은 실패", () => {
  const health = (note) => buildDashboardHealth({ sources: [], collectors: [], referenceDate: "2026-12-30", today: "2026-12-31",
    heartbeatNotes: [{ source: "workflow", note, last_run: "2026-12-31T00:36:25Z" }], ops: [], nowMs: Date.parse("2026-12-31T01:00:00Z") });
  assert.equal(health("all ok").dailySync.level, "ok");
  assert.ok(!health("all ok").issues.some((x) => x.key === "daily-sync"));
  assert.equal(health("네이버 SA, GA4 퍼널").dailySync.note, "실패 단계: 네이버 SA, GA4 퍼널");
});

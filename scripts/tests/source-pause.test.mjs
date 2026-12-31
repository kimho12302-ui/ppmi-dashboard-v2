// npm test  (= node --test scripts/tests/*.test.mjs)
import { test } from "node:test";
import assert from "node:assert/strict";
import { isPaused, healthWhilePaused } from "../../src/lib/source-pause.ts";
import { classifyAdName } from "../../src/lib/bl-pnl.ts";

const meta = { since: "2026-12-29", note: "", resumeOnData: true };

test("멈춘 소스: 멈춘 날 이후 데이터가 없으면 미운영, 들어오면 저절로 풀린다", () => {
  assert.equal(isPaused(meta, "2026-12-28"), true);
  assert.equal(isPaused(meta, null), true);
  assert.equal(isPaused(meta, "2026-12-29"), false);
  assert.equal(isPaused(meta, "2027-01-10"), false);
});

test("resumeOnData 가 없으면 0원 행이 들어와도 미운영 그대로, 목록에 없으면 운영 중", () => {
  assert.equal(isPaused({ since: "2026-10-06", note: "" }, "2026-12-30"), true);
  assert.equal(isPaused(undefined, null), false);
});

test("멈춘 동안 「데이터 정지」만 정상으로 보고, 실패·실행 중단은 숨기지 않는다", () => {
  assert.equal(healthWhilePaused("frozen", true), "running");
  assert.equal(healthWhilePaused("frozen", false), "frozen");
  assert.equal(healthWhilePaused("failing", true), "failing");
  assert.equal(healthWhilePaused("stopped", true), "stopped");
});

test("손익 광고 분류: 밸런스랩 계정의 S99.벌크·99.브랜드·메디넥스는 밸런스랩 광고비", () => {
  assert.equal(classifyAdName("S99.벌크"), "generic");
  assert.equal(classifyAdName("99.브랜드"), "generic");
  assert.equal(classifyAdName("P10.메디넥스"), "supplement");
  assert.equal(classifyAdName("S10.메디넥스"), "supplement");
  for (const n of ["S99.사입_벌크", "2023_아이언펫", "와이에스환경기술연구소", "한국반려동물안전인증센터", "수은세상"]) assert.equal(classifyAdName(n), "excluded");
  assert.equal(classifyAdName("S02_큐모발검사_중금속"), "heavy");
});

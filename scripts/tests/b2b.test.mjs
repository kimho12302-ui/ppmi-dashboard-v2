// npm test. 시험분석·펫세이프 문의와 광고비 계산(src/lib/b2b.ts, 2026-12-31)
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyB2bCampaign, parseInquiry, recentMonths, summarizeB2b } from "../../src/lib/b2b.ts";
import { GROUP_CAMPAIGNS } from "../../src/lib/add-keywords.ts";

test("캠페인 이름으로 두 사업만 고르고 밸런스랩·펫·다른 그룹사 캠페인은 뺀다", () => {
  assert.equal(classifyB2bCampaign("와이에스환경기술연구소"), "testing");
  assert.equal(classifyB2bCampaign("한국반려동물안전인증센터"), "petsafe");
  for (const n of ["S99.벌크", "수은세상", "P10.메디넥스", "밸런스랩스토어", "P01.큐모발검사", "아이언펫", "", null]) {
    assert.equal(classifyB2bCampaign(n), null, String(n));
  }
  assert.deepEqual(GROUP_CAMPAIGNS.map(classifyB2bCampaign), ["testing", "petsafe", null, null]);
});

test("입력 검사: 앞날·없는 날짜·빈칸·소수·음수·모르는 사업은 막고 0건은 받는다", () => {
  const t = "2026-12-31";
  const ok = { date: "2026-12-30", service: "petsafe", count: 0 };
  assert.deepEqual(parseInquiry(ok, t), { ok: true, row: ok });
  for (const bad of [{ date: "2027-01-01" }, { date: "2026-02-31" }, { count: "" }, { count: "3" }, { count: null }, { count: 1.5 }, { count: -1 }, { count: 1000 }, { service: "balancelab" }]) {
    assert.equal(parseInquiry({ ...ok, ...bad }, t).ok, false, JSON.stringify(bad));
  }
  assert.equal(parseInquiry(null, t).ok, false);
});

test("최근 달: 해를 넘겨도 이어진다", () => {
  assert.deepEqual(recentMonths("2027-02", 4), ["2027-02", "2027-01", "2026-12", "2026-11"]);
});

test("월 합계: 입력 없음과 0건, 수집 없음과 0원을 가른다", () => {
  const [dec, nov] = summarizeB2b(["2026-12", "2026-11"], [
    { date: "2026-12-01", service: "petsafe", count: 2 },
    { date: "2026-12-09", service: "petsafe", count: 3 },
    { date: "2026-11-05", service: "testing", count: 0 },
    { date: "2026-10-05", service: "testing", count: 9 },
  ], [
    { date: "2026-12-01", campaign: "와이에스환경기술연구소", cost: "1000", clicks: 2 },
    { date: "2026-12-02", campaign: "와이에스환경기술연구소", cost: 500, clicks: 1 },
    { date: "2026-12-02", campaign: "S99.벌크", cost: 9999, clicks: 9 },
    { date: "2026-11-02", campaign: "한국반려동물안전인증센터", cost: 0, clicks: 0 },
  ]);
  assert.deepEqual(dec.cells.petsafe, { inquiries: 5, daysEntered: 2, cost: null, clicks: null });
  assert.deepEqual(dec.cells.testing, { inquiries: null, daysEntered: 0, cost: 1500, clicks: 3 });
  assert.deepEqual(nov.cells.testing, { inquiries: 0, daysEntered: 1, cost: null, clicks: null });
  assert.deepEqual(nov.cells.petsafe, { inquiries: null, daysEntered: 0, cost: 0, clicks: 0 });
});

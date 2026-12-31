// npm test. 시험분석·펫세이프 문의와 광고비 계산(src/lib/b2b.ts, 2026-12-31)
import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyB2bCampaign, monthsThrough, parseInquiries, summarizeB2b } from "../../src/lib/b2b.ts";
import { GROUP_CAMPAIGNS } from "../../src/lib/add-keywords.ts";

test("캠페인 이름으로 두 사업만 고르고 밸런스랩·펫·다른 그룹사 캠페인은 뺀다", () => {
  assert.equal(classifyB2bCampaign("와이에스환경기술연구소"), "testing");
  assert.equal(classifyB2bCampaign("한국반려동물안전인증센터"), "petsafe");
  for (const n of ["S99.벌크", "수은세상", "P10.메디넥스", "밸런스랩스토어", "P01.큐모발검사", "아이언펫", "", null]) {
    assert.equal(classifyB2bCampaign(n), null, String(n));
  }
  assert.deepEqual(GROUP_CAMPAIGNS.map(classifyB2bCampaign), ["testing", "petsafe", null, null]);
});

test("입력 검사: 앞 달·없는 달·빈칸·소수·음수·모르는 사업은 막고 0건과 지우기(null)는 받는다", () => {
  const t = "2026-12";
  const one = (e, service = "petsafe") => parseInquiries({ service, entries: [{ month: "2026-11", count: 0, note: null, ...e }] }, t);
  assert.deepEqual(one({ note: "  게시판만 " }), { ok: true, service: "petsafe", entries: [{ month: "2026-11", count: 0, note: "게시판만" }] });
  assert.deepEqual(one({ count: null }).entries, [{ month: "2026-11", count: null, note: null }]);
  for (const bad of [{ month: "2027-01" }, { month: "2025-12" }, { month: "2026-13" }, { month: null }, { count: "" }, { count: "3" }, { count: undefined }, { count: 1.5 }, { count: -1 }, { count: 1000 }, { note: "가".repeat(41) }]) {
    assert.equal(one(bad).ok, false, JSON.stringify(bad));
  }
  assert.equal(one({}, "balancelab").ok, false);
  const e = { month: "2026-11", count: 1 };
  assert.equal(parseInquiries({ service: "testing", entries: [e, e] }, t).ok, false);
  assert.equal(parseInquiries({ service: "testing", entries: [] }, t).ok, false);
  assert.equal(parseInquiries(null, t).ok, false);
});

test("달 목록: 2026년 1월부터, 해를 넘겨도 이어지고 최근이 앞", () => {
  const m = monthsThrough("2027-02");
  assert.equal(m.length, 14);
  assert.deepEqual([m[0], m[1], m[2], m[13]], ["2027-02", "2027-01", "2026-12", "2026-01"]);
});

test("월 요약: 입력 없음과 0건, 수집 없음과 0원을 가르고 손 입력이 자동 값보다 먼저다", () => {
  const row = (month, service, source, count, note = null) => ({ month, service, source, count, note });
  const rows = [
    row("2026-12", "petsafe", "auto", 4), row("2026-12", "petsafe", "manual", 5, "신청서만"),
    row("2026-11", "petsafe", "auto", 3), row("2026-11", "testing", "manual", 0), row("2025-10", "testing", "manual", 9),
  ];
  const ads = [
    { date: "2026-12-01", campaign: "와이에스환경기술연구소", cost: "1000", clicks: 2 },
    { date: "2026-12-02", campaign: "와이에스환경기술연구소", cost: 500, clicks: 1 },
    { date: "2026-12-02", campaign: "S99.벌크", cost: 9999, clicks: 9 },
    { date: "2026-11-02", campaign: "한국반려동물안전인증센터", cost: 0, clicks: 0 },
  ];
  for (const inquiries of [rows, [...rows].reverse()]) {
    const [dec, nov] = summarizeB2b(["2026-12", "2026-11"], inquiries, ads);
    assert.deepEqual(dec.cells.petsafe, { inquiries: 5, source: "manual", note: "신청서만", cost: null, clicks: null });
    assert.deepEqual(dec.cells.testing, { inquiries: null, source: null, note: null, cost: 1500, clicks: 3 });
    assert.deepEqual(nov.cells.testing, { inquiries: 0, source: "manual", note: null, cost: null, clicks: null });
    assert.deepEqual(nov.cells.petsafe, { inquiries: 3, source: "auto", note: null, cost: 0, clicks: 0 });
  }
});

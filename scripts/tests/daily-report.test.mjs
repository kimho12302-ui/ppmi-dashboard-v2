// npm test. 텔레그램 일일 보고(src/lib/daily-report.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDailyReport } from "../../src/lib/daily-report.ts";

const base = {
  date: "2026-12-30", salesThrough: "2026-12-30", brandLabels: { balancelab: "밸런스랩", nutty: "너티" },
  sales: [
    { date: "2026-12-01", brand: "nutty", channel: "cafe24", revenue: 1000, orders: 1 },
    { date: "2026-12-29", brand: "nutty", channel: "cafe24", revenue: 200000, orders: 2 },
    { date: "2026-12-30", brand: "nutty", channel: "cafe24", revenue: 100000, orders: 3 },
    { date: "2026-12-30", brand: "balancelab", channel: "smartstore", revenue: 300000, orders: 4 },
  ],
  // 형식 A 공구: 스마트스토어 행에 섞여 들어온 셀러 매출
  blProducts: [{ date: "2026-12-30", channel: "smartstore", lineup: "셀러", product: "검사", revenue: 100000, quantity: 1 }],
  ads: [
    { channel: "meta", brand: "nutty", spend: 100000 },
    { channel: "ga4_google", brand: "nutty", spend: 999999 },
  ],
};

test("공구를 뺀 자체매출, 전일 대비, GA4 를 뺀 ROAS, 이달 누계", () => {
  const r = buildDailyReport(base);
  assert.equal(r.revenue, 300000);
  assert.match(r.text, /자체매출<\/b>: ₩300,000 \(전일 대비 \+50\.0%\)/);
  assert.match(r.text, /광고비: ₩100,000/);
  assert.match(r.text, /3\.00x/);
  assert.match(r.text, /공구\(밸런스랩\): ₩100,000/);
  assert.match(r.text, /이달 누계\(12-30까지\): ₩501,000/);
});

test("원장이 아직 안 들어온 날은 0원이 아니라 미집계", () => {
  const r = buildDailyReport({ ...base, salesThrough: "2026-12-29", sales: base.sales.filter((s) => s.date < base.date), blProducts: [] });
  assert.equal(r.revenue, null);
  assert.match(r.text, /자체매출<\/b>: 미집계 \(판매 원장 12-29까지\)/);
  assert.match(r.text, /주문수: 미집계/);
  assert.doesNotMatch(r.text, /₩0|0건|-100/);
  assert.match(r.text, /이달 누계\(12-29까지\): ₩201,000/);
});

test("공구가 섞인 날의 주문수와 뒤처진 브랜드를 적는다", () => {
  const r = buildDailyReport({ ...base, brandThrough: { nutty: "2026-12-30", ironpet: "2026-12-27", saip: "2026-10-01" } });
  assert.match(r.text, /주문수: 7건 \(공구 주문 포함\)/);
  assert.match(r.text, /끝난 브랜드: ironpet 12-27 \(/);
  assert.doesNotMatch(buildDailyReport({ ...base, blProducts: [] }).text, /공구/);
});

test("전날 매출이 0이면 증감률을 내지 않는다", () => {
  const r = buildDailyReport({ ...base, sales: base.sales.filter((s) => s.date !== "2026-12-29") });
  assert.match(r.text, /전일 대비 -\)/);
});

test("원장이 이달에 아직 없으면 누계도 미집계", () => {
  const r = buildDailyReport({ ...base, date: "2026-12-01", salesThrough: "2026-11-29", sales: [], blProducts: [], ads: [] });
  assert.match(r.text, /이달 누계: 미집계/);
});

// npm test. 매체 신고 ROAS(src/lib/conversion-tracking.ts): 측정 안 되는 줄은 분자·분모에서 같이 뺀다
import { test } from "node:test";
import assert from "node:assert/strict";
import { reportedAdsByChannel, sumReportedAds, unmeasuredReason } from "../../src/lib/conversion-tracking.ts";

const row = (channel, brand, spend, conversion_value, conversions = 1) => ({ channel, brand, spend, conversion_value, conversions });

test("밸런스랩 메타·네이버는 광고비에만 남고 ROAS·전환에서 빠진다", () => {
  const r = sumReportedAds([row("meta", "nutty", 100, 300), row("meta", "balancelab", 900, 0), row("naver_search", "balancelab", 100, 99999)]);
  assert.equal(r.spend, 1100);
  assert.equal(r.measuredSpend, 100);
  assert.equal(r.measuredConversions, 1);
  assert.equal(r.roas, 3);
  assert.deepEqual(r.excludedBrands, ["balancelab"]);
  assert.equal(r.reasons.length, 2);
});

test("측정되는 줄이 없으면 null, 측정되는데 매출 0이면 0", () => {
  assert.equal(sumReportedAds([row("meta", "balancelab", 100, 0)]).roas, null);
  assert.equal(sumReportedAds([row("meta", "nutty", 100, 0)]).roas, 0);
  assert.equal(sumReportedAds([]).roas, 0);
});

test("매체별로 가르고 GA4 는 세지 않는다. 구글은 밸런스랩도 측정된다", () => {
  const list = reportedAdsByChannel([row("google_search", "balancelab", 100, 200), row("ga4_google", "nutty", 500, 1), row("naver_shopping", "balancelab", 50, 70)]);
  assert.deepEqual(list.map((c) => [c.channel, c.roas]), [["google_search", 2], ["naver_shopping", null]]);
  assert.equal(unmeasuredReason("google_search", "balancelab"), null);
});

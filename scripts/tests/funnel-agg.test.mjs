// npm test. 퍼널 판매처 나누기(src/lib/funnel-agg.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { funnelStoreOf } from "../../src/lib/funnel-agg.ts";

test("정확히 그 판매처만 센다. 공구·기타는 스마트스토어가 아니다", () => {
  assert.equal(funnelStoreOf("smartstore"), "smartstore");
  assert.equal(funnelStoreOf("cafe24"), "cafe24");
  assert.equal(funnelStoreOf("coupang"), "coupang");
  for (const ch of ["공구", "공구_셀러", "smartstore_gonggu", "ably", "", null, undefined]) assert.equal(funnelStoreOf(ch), null);
});

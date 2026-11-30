// npm test. 2026-12-01 중복 정리(2차)에서 한 곳으로 모은 상수가 예전 사본과 같은 값을 내는지 고정한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FALLBACK_COLOR, BRAND_COLORS, CHANNEL_COLORS, BRAND_NAMES, brandColor, channelColor } from "../../src/lib/types.ts";
import { BRAND_LABEL } from "../../src/lib/inventory.ts";

test("FALLBACK_COLOR: 화면 곳곳의 `|| \"#6b7280\"` 사본과 같은 회색", () => {
  assert.equal(FALLBACK_COLOR, "#6b7280");
  // 예전 `BRAND_COLORS[k] || "#6b7280"`, `CHANNEL_COLORS[k] || "#6b7280"` 와 같은 값
  for (const k of [...Object.keys(BRAND_COLORS), "unknown", ""]) assert.equal(brandColor(k), BRAND_COLORS[k] || "#6b7280", k);
  for (const k of [...Object.keys(CHANNEL_COLORS), "unknown", ""]) assert.equal(channelColor(k), CHANNEL_COLORS[k] || "#6b7280", k);
});

test("재고 BRAND_LABEL: 브랜드 이름은 BRAND_NAMES 와 같다(inventory.ts 는 import 없는 파일이라 사본을 대조로 묶는다)", () => {
  for (const k of ["nutty", "saip", "ironpet"]) assert.equal(BRAND_LABEL[k], BRAND_NAMES[k], k);
  assert.equal(BRAND_LABEL.other, "기타");
  assert.deepEqual(Object.keys(BRAND_LABEL).sort(), ["ironpet", "nutty", "other", "saip"]);
});

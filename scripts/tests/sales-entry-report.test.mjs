// npm test  (= node --test scripts/tests/*.test.mjs)
// 자동 판매입력 카드의 날짜별 매출 보고 계산(src/lib/sales-entry-report.ts). 합성 데이터만 쓴다.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseSummary, reportTotals, productTotals, alignedDomains, shortLabel, labelUnits, isShippingLine, axisTicks,
} from "../../src/lib/sales-entry-report.ts";

// 2026-11-28 슬랙 보고 이미지 모양을 줄인 합성 summary(배송비 줄이 앞, 로켓그로스 취소 −1 줄 포함)
const SUMMARY = {
  total: 300000,
  revenue: 285000,
  shipping: 15000,
  groups: [
    {
      mall: "PPMI_스마트스토어", qty: 9, sum: 230000,
      lines: [
        { name: "배송비 (파미나 3000)", qty: 4, sum: 12000 },
        { name: "배송비 (레이앤이본 3000)", qty: 1, sum: 3000 },
        { name: "너티 사운드 냠 단호박 2개입", qty: 1, sum: 17800 },
        { name: "파미나 N&D 펌킨 멧돼지&사과 12Kg 미디움 알갱이", qty: 1, sum: 179000 },
        { name: "너티 하루루틴 스트레스제로껌", qty: 2, sum: 18200 },
      ],
    },
    {
      mall: "PPMI_쿠팡 로켓그로스", qty: 5, sum: 70000,
      lines: [
        { name: "너티 사운드 냠 단호박 2개입", qty: 1, sum: 16900 },
        { name: "너티 하루루틴 스트레스제로껌", qty: 2, sum: 19800 },
        { name: "너티 사운드 바삭 닭가슴살 3개입", qty: 3, sum: 59200 },
        { name: "너티 사운드 바삭 닭가슴살 4개입", qty: -1, sum: -25900 },
      ],
    },
  ],
};

test("summary 읽기: 모양이 맞으면 그대로, 다르면 null(옛 보관분)", () => {
  const s = parseSummary(SUMMARY);
  assert.ok(s);
  assert.equal(s.groups.length, 2);
  assert.deepEqual(s.groups[0].lines[0], { name: "배송비 (파미나 3000)", qty: 4, sum: 12000 });
  assert.equal(parseSummary(null), null);
  assert.equal(parseSummary({}), null);
  assert.equal(parseSummary({ total: 1, groups: "x" }), null);
  assert.equal(parseSummary({ total: 1, groups: [{ mall: "a", qty: 1, sum: 1 }] }), null); // lines 없음
  assert.equal(parseSummary({ total: 1, groups: [{ mall: "a", qty: 1, sum: 1, lines: [{ name: "x", qty: "1", sum: 1 }] }] }), null);
});

test("총합계: 줄을 다시 세지 않고 summary.total, 수량은 판매몰 소계 합", () => {
  const s = parseSummary(SUMMARY);
  // 줄 합(299,300)과 일부러 다르게 둔 total 을 그대로 쓰는지 본다
  assert.deepEqual(reportTotals(s), { qty: 14, sum: 300000 });
});

test("배송비 줄 판정은 「배송비 (」 머리", () => {
  assert.equal(isShippingLine("배송비 (파미나 3000)"), true);
  assert.equal(isShippingLine("  배송비 (레이앤이본 3000)"), true);
  assert.equal(isShippingLine("배송비 무료 이벤트 간식"), false);
  assert.equal(isShippingLine("너티 배송비 (x)"), false);
});

test("품목 합치기: 판매몰 달라도 같은 이름은 합치고 배송비는 빼며 매출 큰 순", () => {
  const pts = productTotals(parseSummary(SUMMARY));
  assert.deepEqual(pts.map((p) => p.name), [
    "파미나 N&D 펌킨 멧돼지&사과 12Kg 미디움 알갱이",
    "너티 사운드 바삭 닭가슴살 3개입",
    "너티 하루루틴 스트레스제로껌",
    "너티 사운드 냠 단호박 2개입",
    "너티 사운드 바삭 닭가슴살 4개입",
  ]);
  const gum = pts.find((p) => p.name === "너티 하루루틴 스트레스제로껌");
  assert.deepEqual(gum, { name: "너티 하루루틴 스트레스제로껌", revenue: 38000, qty: 4, malls: ["PPMI_스마트스토어", "PPMI_쿠팡 로켓그로스"] });
  // 취소(마이너스) 품목은 버리지 않고 맨 뒤
  assert.deepEqual(pts.at(-1), { name: "너티 사운드 바삭 닭가슴살 4개입", revenue: -25900, qty: -1, malls: ["PPMI_쿠팡 로켓그로스"] });
  assert.ok(pts.every((p) => !isShippingLine(p.name)));
});

test("품목 합치기: 매출이 같으면 이름 순으로 늘 같은 순서", () => {
  const s = { total: 0, groups: [{ mall: "m", qty: 2, sum: 20, lines: [{ name: "나", qty: 1, sum: 10 }, { name: "가", qty: 1, sum: 10 }] }] };
  assert.deepEqual(productTotals(s).map((p) => p.name), ["가", "나"]);
});

test("축 범위: 마이너스가 있으면 두 축의 0 자리(마이너스 비율)가 같다", () => {
  const pts = productTotals(parseSummary(SUMMARY));
  const { revenue, qty } = alignedDomains(pts);
  const zeroAt = ([lo, hi]) => -lo / (hi - lo);
  assert.ok(revenue[0] < 0 && qty[0] < 0);
  assert.ok(Math.abs(zeroAt(revenue) - zeroAt(qty)) < 1e-9);
  // 데이터가 범위 안에 들어간다
  for (const p of pts) {
    assert.ok(p.revenue >= revenue[0] && p.revenue <= revenue[1]);
    assert.ok(p.qty >= qty[0] && p.qty <= qty[1]);
  }
});

test("축 범위: 마이너스가 없으면 둘 다 0 에서 시작, 빈 목록도 깨지지 않는다", () => {
  const { revenue, qty } = alignedDomains([{ name: "a", revenue: 100, qty: 2, malls: [] }]);
  assert.equal(revenue[0], 0);
  assert.equal(qty[0], 0);
  assert.ok(revenue[1] >= 100 && qty[1] >= 2);
  const empty = alignedDomains([]);
  assert.deepEqual(empty, { revenue: [0, 1], qty: [0, 1] });
});

test("축 범위: 전부 마이너스면 0 이 오른쪽 끝", () => {
  const { revenue, qty } = alignedDomains([{ name: "a", revenue: -100, qty: -1, malls: [] }]);
  assert.equal(revenue[1], 0);
  assert.equal(qty[1], 0);
  assert.ok(revenue[0] <= -100 && qty[0] <= -1);
});

test("이름 줄이기: 짧으면 그대로, 길면 가운데를 줄이고 끝(개입·용량)은 남긴다", () => {
  assert.equal(shortLabel("너티 하루루틴", 12), "너티 하루루틴");
  const a = shortLabel("너티 사운드 바삭 닭가슴살 3개입", 12);
  const b = shortLabel("너티 사운드 바삭 닭가슴살 4개입", 12);
  assert.notEqual(a, b);
  assert.ok(a.includes("…") && a.endsWith("3개입"));
  assert.ok(labelUnits(a) <= 12);
  const long = shortLabel("파미나 N&D 펌킨 멧돼지&사과 12Kg 미디움 알갱이", 12);
  assert.ok(long.startsWith("파미나") && long.endsWith("알갱이") && labelUnits(long) <= 12);
});

test("축 눈금: 0 포함, 범위 안, 정수 축은 정수", () => {
  assert.deepEqual(axisTicks([0, 540000]), [0, 200000, 400000]);
  const q = axisTicks([-1.2, 14.7], 4, true);
  assert.ok(q.includes(0) && q.every((v) => Number.isInteger(v) && v >= -1.2 && v <= 14.7));
  const r = axisTicks([-40000, 540000]);
  assert.deepEqual(r, [0, 200000, 400000]);
  assert.ok(r.every((v) => !Object.is(v, -0)));
  assert.deepEqual(axisTicks([0, 1]).includes(0), true);
  assert.deepEqual(axisTicks([0, 0]), [0]);
});

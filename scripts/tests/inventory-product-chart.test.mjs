// npm test  (= node --test scripts/tests/*.test.mjs)
// 재고 화면 「제품별」 상세 그래프 계산(src/lib/inventory-product-chart.ts).
// 실례는 2026-12-02 DB 의 펌킨 독 멧돼지&사과(03791618164604) 11-20 ~ 12-01 기록을 줄인 것.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildProductChart, forecastSpan, orderDailyRate, runsOf, stockKind, stockoutInfo, unsellableOf, wekeepSideStock, MIN_STOCK_DAYS, RATE_DAYS, RATE_DAYS_WIDE,
} from "../../src/lib/inventory-product-chart.ts";
import { fillDailySeries, RUNWAY_AXIS_DAYS } from "../../src/lib/inventory.ts";

const day = (ymd, o = {}) => ({
  ymd, sku_no: "S", shipin_qty: 0, shipout_qty: 0, return_shipin_qty: 0, faulty_shipin_qty: 0, damage_shipin_qty: 0, center_qty: 0, ...o,
});
// 11-20 시작 1 출고 1 → 11-21~24 행 없음(마감 0 이어 그림) → 11-25 행 있음 시작 0(반품 1) → 11-26 시작 1 출고 1
// → 11-27~29 행 없음 → 11-30 시작 0 입고 40 → 12-01 시작 40 출고 2
const ROWS = [
  day("2026-11-20", { center_qty: 1, shipout_qty: 1 }),
  day("2026-11-25", { center_qty: 0, return_shipin_qty: 1 }),
  day("2026-11-26", { center_qty: 1, shipout_qty: 1 }),
  day("2026-11-30", { center_qty: 0, shipin_qty: 40 }),
  day("2026-12-01", { center_qty: 40, shipout_qty: 2 }),
];
const SERIES = fillDailySeries(ROWS, "2026-11-20", "2026-12-01");

test("막대 상태: 행 있고 0 만 품절 기록, 행 없는 날은 0 이어도 이어 그림", () => {
  assert.equal(stockKind({ hasRow: true, start: 5 }), "record");
  assert.equal(stockKind({ hasRow: true, start: 0 }), "zero");
  assert.equal(stockKind({ hasRow: false, start: 0 }), "carried");
  assert.equal(stockKind({ hasRow: false, start: 7 }), "carried");
  const kinds = Object.fromEntries(buildProductChart(SERIES, { asOf: null, stock: 0, perDay: 0, maxDays: 30 }).map((p) => [p.date.slice(5), p.kind]));
  assert.equal(kinds["11-20"], "record");
  assert.equal(kinds["11-22"], "carried"); // 이어 그린 0 은 품절이 아니다
  assert.equal(kinds["11-25"], "zero");
  assert.equal(kinds["11-28"], "carried");
  assert.equal(kinds["11-30"], "zero");
  assert.equal(kinds["12-01"], "record");
});

test("기간 첫날 앞에 행이 없으면(앞 7일도 빈 상품) 0 이어 그림, 품절 아님", () => {
  const s = fillDailySeries([day("2026-11-25", { center_qty: 3 })], "2026-11-20", "2026-11-26");
  const pts = buildProductChart(s, { asOf: null, stock: 0, perDay: 0, maxDays: 30 });
  assert.deepEqual(pts.slice(0, 5).map((p) => [p.stock, p.kind]), Array(5).fill([0, "carried"]));
  assert.equal(pts[5].kind, "record");
  assert.equal(pts[6].kind, "carried");
  assert.equal(pts[6].stock, 3);
});

test("빠진 날 없음, 출고 없는 날 0, 입고 ▲ 높이 = 그날·다음 날 시작 재고 중 큰 쪽", () => {
  const pts = buildProductChart(SERIES, { asOf: null, stock: 0, perDay: 0, maxDays: 30 });
  assert.equal(pts.length, 12);
  assert.equal(pts.find((p) => p.date === "2026-11-23").shipout, 0);
  const in30 = pts.find((p) => p.date === "2026-11-30");
  assert.equal(in30.shipin, 40);
  assert.equal(in30.arrivalY, 40);
  assert.equal(pts.filter((p) => p.arrivalY !== null).length, 1); // 반품만 있는 날(11-25)에는 ▲ 없음
  assert.equal(pts.every((p) => p.forecast === null), true);
});

test("예상: 오늘(스냅샷 날)부터 forecastLine 그대로, 어제와 오늘 사이 빈 날은 채움", () => {
  const pts = buildProductChart(SERIES, { asOf: "2026-12-02", stock: 38, perDay: 1.5, maxDays: 30 });
  const fut = pts.filter((p) => p.forecast !== null);
  assert.equal(fut[0].date, "2026-12-02");
  assert.equal(fut[0].forecast, 38);
  assert.equal(fut[0].stock, null);
  assert.equal(fut[0].shipout, null);
  assert.equal(fut.at(-1).forecast, 0); // ceil(38/1.5)=26일째 0
  assert.equal(fut.length, 27);
  // 스냅샷이 이틀 뒤면 그 사이 하루를 빈 날로
  const gap = buildProductChart(SERIES, { asOf: "2026-12-03", stock: 10, perDay: 5, maxDays: 30 });
  const dates = gap.map((p) => p.date);
  assert.ok(dates.includes("2026-12-02"));
  assert.equal(gap.find((p) => p.date === "2026-12-02").forecast, null);
  // 축 끝: maxDays 에서 멈춤
  const long = buildProductChart(SERIES, { asOf: "2026-12-02", stock: 1000, perDay: 1, maxDays: 30 });
  assert.equal(long.filter((p) => p.forecast !== null).length, 31);
  // 속도 0·재고 0 이면 예상 없음
  assert.equal(buildProductChart(SERIES, { asOf: "2026-12-02", stock: 0, perDay: 2, maxDays: 30 }).length, 12);
  assert.equal(buildProductChart(SERIES, { asOf: "2026-12-02", stock: 9, perDay: 0, maxDays: 30 }).length, 12);
});

test("예상 구간 길이: 기간 길이(최소 30), 120 넘지 않음", () => {
  assert.equal(forecastSpan(30, RUNWAY_AXIS_DAYS), 30);
  assert.equal(forecastSpan(90, RUNWAY_AXIS_DAYS), 90);
  assert.equal(forecastSpan(335, RUNWAY_AXIS_DAYS), 120);
  assert.equal(forecastSpan(7, RUNWAY_AXIS_DAYS), 30);
});

// ── 발주서 기준 하루 판매: settings/collectors/bin/saip_order.py daily_rate() 와 같은 숫자 ──
// 날짜별 한 벌: today 하루 전부터 n 일, 시작 재고·출고를 함수로
const days = (today, n, f) => Array.from({ length: n }, (_, k) => {
  const i = n - k; // i 일 전
  const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - i);
  return { date: d.toISOString().slice(0, 10), ...f(i) };
});
const TODAY = "2026-12-02";

test("발주서 기준 상수: 56일 · 120일 · 10일", () => {
  assert.equal(RATE_DAYS, 56);
  assert.equal(RATE_DAYS_WIDE, 120);
  assert.equal(MIN_STOCK_DAYS, 10);
});

test("하루 판매: 최근 56일 중 재고 있던 날만 평균(재고 0 이고 출고 0 인 날은 뺌)", () => {
  // 1~20일 전: 재고 10, 출고 2 · 21~56일 전: 재고 0, 출고 0(품절 기간) · 57일 넘게: 재고 50 출고 9(56일에 이미 10일 넘어 안 봄)
  const s = days(TODAY, 180, (i) => (i <= 20 ? { start: 10, shipout: 2 } : i <= 56 ? { start: 0, shipout: 0 } : { start: 50, shipout: 9 }));
  assert.deepEqual(orderDailyRate(s, TODAY, 0), { rate: 2, days: 20, window: 56, total: 40 });
});

test("하루 판매: 시작 재고 0 이어도 그날 출고가 있으면 센다(같은 날 입고 후 출고)", () => {
  const s = days(TODAY, 180, (i) => (i <= 12 ? { start: 0, shipout: 3 } : { start: 0, shipout: 0 }));
  assert.deepEqual(orderDailyRate(s, TODAY, 0), { rate: 3, days: 12, window: 56, total: 36 });
});

test("하루 판매: 56일 안에 재고 있던 날 10일 미만이면 120일로 넓힘", () => {
  // 1~5일 전 재고 4 출고 1, 6~80일 전 재고 0, 81~90일 전 재고 30 출고 6 → 120일에서 15일, (5×1 + 10×6) ÷ 15
  const s = days(TODAY, 180, (i) => (i <= 5 ? { start: 4, shipout: 1 } : i <= 80 ? { start: 0, shipout: 0 } : i <= 90 ? { start: 30, shipout: 6 } : { start: 0, shipout: 0 }));
  const r = orderDailyRate(s, TODAY, 0);
  assert.equal(r.window, 120);
  assert.equal(r.days, 15);
  assert.equal(r.rate, 65 / 15);
});

test("하루 판매: 120일에도 10일 미만이면 판단 불가, 121일 전 기록은 안 본다", () => {
  const s = days(TODAY, 180, (i) => (i <= 9 || i === 121 ? { start: 5, shipout: 1 } : { start: 0, shipout: 0 }));
  assert.deepEqual(orderDailyRate(s, TODAY, 0), { rate: null, days: 0, window: null, total: 0 });
  // 오늘(0일 전) 기록은 세지 않는다
  const t = [...days(TODAY, 180, () => ({ start: 0, shipout: 0 })), { date: TODAY, start: 9, shipout: 9 }];
  assert.equal(orderDailyRate(t, TODAY, 0).rate, null);
});

test("하루 판매: 불량만 남은 상품은 못 파는 양을 날마다 빼서 재고 없던 날로 본다(11-30 검수 사례)", () => {
  // 1~40일 전 시작 재고 1(불량 1개), 출고 0 · 41~56일 전 재고 6 출고 1
  const s = days(TODAY, 180, (i) => (i <= 40 ? { start: 1, shipout: 0 } : i <= 56 ? { start: 6, shipout: 1 } : { start: 0, shipout: 0 }));
  assert.deepEqual(orderDailyRate(s, TODAY, 0), { rate: 16 / 56, days: 56, window: 56, total: 16 }); // 빼지 않으면 느린 상품처럼 보임
  assert.deepEqual(orderDailyRate(s, TODAY, 1), { rate: 1, days: 16, window: 56, total: 16 });
  assert.equal(unsellableOf({ total_stock: 1, available: 0, faulty: 1, reserve: 0 }), 1);
  assert.equal(unsellableOf({ total_stock: 13, available: 10, faulty: 0, reserve: 1 }), 3); // 총재고 − 가용 쪽이 크면 그쪽
  assert.equal(unsellableOf({ total_stock: 10, available: 10, faulty: 2, reserve: 1 }), 3); // 하자 + 유보 쪽이 크면 그쪽
  assert.equal(unsellableOf({ total_stock: 0, available: 0, faulty: 0, reserve: 0 }), 0);
});

test("못 파는 양: 너티는 총재고에 쿠팡 재고가 섞여 하자 + 유보만(껌: 총재고 1204 − 가용 825 = 379 아님)", () => {
  const gum = { brand: "nutty", total_stock: 1204, available: 825, faulty: 7, reserve: 3 };
  assert.equal(unsellableOf(gum), 10);
  assert.equal(unsellableOf({ ...gum, brand: "saip" }), 379); // 사입은 발주서 식 그대로
  // 위킵 시작 재고 300 인 날: 379 를 빼면 재고 없던 날로 빠지지만 10 을 빼면 센다
  const s = days(TODAY, 180, (i) => (i <= 30 ? { start: 300, shipout: 0 } : i <= 56 ? { start: 900, shipout: 10 } : { start: 0, shipout: 0 }));
  assert.deepEqual(orderDailyRate(s, TODAY, unsellableOf(gum)), { rate: 260 / 56, days: 56, window: 56, total: 260 });
  assert.deepEqual(orderDailyRate(s, TODAY, unsellableOf({ ...gum, brand: "saip" })), { rate: 10, days: 26, window: 56, total: 260 });
});

// 표 행(computeInventory)이 가진 값만 읽는다. 새 계산 없음
const speed = (o = {}) => ({ from: "2026-10-07", to: "2026-12-01", days: 21, total: 177, perDay: 177 / 21, window: 56, unknown: false, unsellable: 0, series_total: 400, ...o });
const base = {
  status: "order", total_stock: 53, available: 53, transit: null, internal: null, coupang: null, coupang_rg: null, coupang_per_day: null,
  coupang_speed_basis: null, speed: speed(), runway: 53 / (177 / 21), runway_wekeep: 53 / (177 / 21), runway_coupang: null, stockout_date: "2026-12-08",
};

test("예상 소진: 위킵 쪽이면 위킵 쪽 재고 ÷ 표의 하루 출고(재고 있던 날 평균), 날짜는 표 소진 칸", () => {
  const s1 = stockoutInfo(base, 28);
  assert.equal(s1.kind, "date");
  assert.equal(s1.side, "wekeep");
  assert.equal(s1.date, "2026-12-08");
  assert.equal(s1.stock, 53);
  assert.equal(s1.perDay, 177 / 21);
  assert.equal(s1.days, 21);
  assert.equal(s1.window, 56);
  assert.equal(s1.other, null);
  assert.equal(stockoutInfo({ ...base, transit: 4, internal: 3 }, 28).stock, 60); // 가용 + 이동 + 내부(판정과 같은 합)
  assert.equal(wekeepSideStock({ available: 10, transit: 3, internal: null }), 13);
});

test("예상 소진: 쿠팡 쪽이 짧으면 쿠팡 판매 가능 ÷ 쿠팡 하루 판매(판정과 같은 쪽), 위킵 쪽 사정은 따로", () => {
  const r = {
    ...base, total_stock: 1204, available: 825, coupang: 379, coupang_rg: { orderable_active: 379 }, coupang_per_day: 24.2,
    coupang_speed_basis: "wing30", runway_wekeep: 27.4, runway_coupang: 15.66, runway: 15.66, stockout_date: "2026-12-17",
  };
  const s1 = stockoutInfo(r, 28);
  assert.equal(s1.side, "coupang");
  assert.equal(s1.stock, 379);
  assert.equal(s1.perDay, 24.2);
  assert.equal(s1.basis, "로켓그로스 30일 판매 ÷ 재고 있던 날");
  assert.equal(s1.date, "2026-12-17");
  assert.deepEqual(s1.other, { side: "wekeep", runway: 27.4, unknown: false });
  assert.equal(stockoutInfo({ ...r, runway_wekeep: 15.66 }, 28).side, "coupang"); // 같으면 쿠팡 쪽
  assert.equal(stockoutInfo({ ...r, coupang_rg: null, coupang_speed_basis: "sales" }, 28).basis, "판매 원장 쿠팡 28일");
  // 위킵 쪽이 판단 불가(180일 안에 출고는 있었음)면 그렇게 적는다
  const unk = stockoutInfo({ ...r, runway_wekeep: null, speed: speed({ unknown: true, perDay: 0, days: 0, series_total: 9 }) }, 28);
  assert.deepEqual(unk.other, { side: "wekeep", runway: null, unknown: true });
});

test("예상 소진: 재고 0 · 판단 불가 · 출고 0(재고 있던 날 / 180일)", () => {
  assert.deepEqual(stockoutInfo({ ...base, total_stock: 0, runway: 0, runway_wekeep: 0 }, 28), { kind: "empty" });
  assert.deepEqual(stockoutInfo({ ...base, status: "unknown", runway: null, runway_wekeep: null, speed: speed({ unknown: true, perDay: 0, days: 0 }) }, 28), { kind: "unknown" });
  assert.deepEqual(stockoutInfo({ ...base, status: "nomove", runway: null, runway_wekeep: null, speed: speed({ perDay: 0, total: 0 }) }, 28), { kind: "nosale", days: 21, wide: false });
  assert.deepEqual(stockoutInfo({ ...base, status: "nomove", runway: null, runway_wekeep: null, speed: speed({ unknown: true, perDay: 0, days: 0, series_total: 0 }) }, 28), { kind: "nosale", days: 0, wide: true });
});

test("바닥 줄 구간 묶기: 이어진 날은 한 구간, 끊기면 새 구간", () => {
  const pts = buildProductChart(SERIES, { asOf: null, stock: 0, perDay: 0, maxDays: 30 });
  assert.deepEqual(runsOf(pts, (p) => p.kind === "zero"), [{ x1: "2026-11-25", x2: "2026-11-25" }, { x1: "2026-11-30", x2: "2026-11-30" }]);
  assert.deepEqual(runsOf(pts, (p) => p.kind === "carried" && p.stock === 0),
    [{ x1: "2026-11-21", x2: "2026-11-24" }, { x1: "2026-11-27", x2: "2026-11-29" }]);
  assert.deepEqual(runsOf([], () => true), []);
});

test("입고 ▲ 높이: 위킵이 입고를 그날 시작 재고에 이미 넣은 날(껌 09-05)도 막대 위, 마지막 날은 시작 + 입고", () => {
  const s = fillDailySeries([
    day("2026-09-04", { center_qty: 381 }),
    day("2026-09-05", { center_qty: 3117, shipin_qty: 2736 }),
    day("2026-09-06", { center_qty: 3117, shipout_qty: 3 }),
    day("2026-09-07", { center_qty: 3114, shipin_qty: 10 }),
  ], "2026-09-04", "2026-09-07");
  const pts = buildProductChart(s, { asOf: null, stock: 0, perDay: 0, maxDays: 30 });
  assert.equal(pts[1].arrivalY, 3117);
  assert.equal(pts[3].arrivalY, 3124);
});

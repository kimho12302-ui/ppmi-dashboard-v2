// npm test  (= node --test scripts/tests/*.test.mjs)
// 재고 상세 그래프 「발주 때 예상 vs 실제」 계산(src/lib/inventory-order-compare.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  actualRate, arrivalEvents, buildCompareRows, buildOrderCompare, diffPct, isOrderTarget, latestBatchLines, orderEvents, planLines,
} from "../../src/lib/inventory-order-compare.ts";
import { addDays, dateRange, fillDailySeries, orderSpeed } from "../../src/lib/inventory.ts";

const day = (ymd, o = {}) => ({
  ymd, sku_no: "S", shipin_qty: 0, shipout_qty: 0, return_shipin_qty: 0, faulty_shipin_qty: 0, damage_shipin_qty: 0, center_qty: 0, ...o,
});
/** from ~ to 날마다 행: 시작 재고 = 앞날 마감, 출고 perDay. 입고는 arrivals { 날짜: 수량 } */
function steady(from, to, start, perDay, arrivals = {}) {
  const rows = [];
  let stock = start;
  for (const d of dateRange(from, to)) {
    const out = Math.min(stock, perDay);
    const inQty = arrivals[d] ?? 0;
    rows.push(day(d, { center_qty: stock, shipout_qty: out, shipin_qty: inQty }));
    stock = stock - out + inQty;
  }
  return rows;
}
const line = (o) => ({ supplier: "파미나", order_date: "2026-03-01", line_key: "PND1", sku_no: "S", qty: 10, source_file: "a.xlsx", read_at: "2026-12-03T00:00:00Z", ...o });

test("공급사마다 가장 최근 묶음 줄만(회신 판에서 빠진 옛 줄은 거름)", () => {
  const lines = [
    line({ line_key: "A", read_at: "2026-12-01T00:00:00Z" }),
    line({ line_key: "B", read_at: "2026-12-03T00:00:00Z" }),
    line({ supplier: "고네이티브", line_key: "치킨 4kg", read_at: "2026-11-01T00:00:00Z" }),
  ];
  const kept = latestBatchLines(lines, { 파미나: "2026-12-03T00:00:00+00:00", 고네이티브: "2026-11-01T00:00:00.000Z" });
  assert.deepEqual(kept.map((l) => l.line_key), ["B", "치킨 4kg"]);
  assert.deepEqual(latestBatchLines(lines, {}), []);
});

test("발주 이벤트: 같은 날 여러 줄은 수량 합, 기간 밖은 뺌", () => {
  const ev = orderEvents([
    line({ order_date: "2026-03-01", qty: 10, source_file: "a.xlsx" }),
    line({ order_date: "2026-03-01", qty: 5, line_key: "PND2", source_file: "a.xlsx" }),
    line({ order_date: "2026-03-01", qty: 2, supplier: "고네이티브", line_key: "치킨 4kg", source_file: "g.xlsx" }),
    line({ order_date: "2026-02-01", qty: 9 }),
  ], "2026-02-15", "2026-03-31");
  assert.equal(ev.length, 1);
  assert.equal(ev[0].qty, 17);
  assert.deepEqual(ev[0].suppliers, ["파미나", "고네이티브"]);
  assert.deepEqual(ev[0].files, ["a.xlsx", "g.xlsx"]);
});

test("입고 이벤트: 사이 2일 이하는 한 건(첫날, 수량 합)", () => {
  const s = [
    { date: "2026-03-01", shipin: 10 }, { date: "2026-03-02", shipin: 0 }, { date: "2026-03-03", shipin: 5 },
    { date: "2026-03-04", shipin: 0 }, { date: "2026-03-05", shipin: 0 }, { date: "2026-03-06", shipin: 0 }, { date: "2026-03-07", shipin: 7 },
  ];
  const ev = arrivalEvents(s);
  assert.deepEqual(ev.map((e) => [e.date, e.through, e.qty]), [["2026-03-01", "2026-03-03", 15], ["2026-03-07", "2026-03-07", 7]]);
});

test("실제 하루: 재고 있던 날만(재고 0 구간은 빼고), 못 파는 양을 뺀 재고로 판단", () => {
  const series = [
    { date: "2026-03-02", start: 5, shipout: 2 },
    { date: "2026-03-03", start: 0, shipout: 0 }, // 품절, 안 셈
    { date: "2026-03-04", start: 1, shipout: 0 }, // 못 파는 1 이면 팔 재고 0 → 안 셈
    { date: "2026-03-05", start: 0, shipout: 3 }, // 그날 들어온 것에서 출고 → 셈
  ];
  assert.deepEqual(actualRate(series, "2026-03-02", "2026-03-05", 1), { rate: 2.5, days: 2, total: 5 });
  assert.deepEqual(actualRate(series, "2026-03-06", "2026-03-05", 0), { rate: null, days: 0, total: 0 });
});

test("예상 하루 = 그 발주일을 오늘로 둔 발주서 식(그날 이후 기록은 안 섞임)", () => {
  // 1~2월 하루 2개, 3월부터 하루 5개
  const rows = [...steady("2026-01-01", "2026-02-28", 500, 2), ...steady("2026-03-01", "2026-04-30", 400, 5)];
  const series = fillDailySeries(rows.filter((r) => r.ymd >= "2026-02-22"), "2026-03-01", "2026-04-30");
  const out = buildCompareRows({ rows, series, events: orderEvents([line({ order_date: "2026-03-01" })], "2026-03-01", "2026-04-30"), to: "2026-04-30", unsellable: 0 });
  assert.equal(out.length, 1);
  assert.equal(out[0].expected, orderSpeed(rows, "2026-03-01", 0).perDay);
  assert.equal(out[0].expected, 2); // 3월 이후 5개는 안 섞임
  assert.equal(out[0].actual, 5);
  assert.equal(out[0].ongoing, true);
  assert.equal(out[0].actualFrom, "2026-03-02");
  assert.equal(out[0].actualTo, "2026-04-30");
  assert.equal(out[0].diffPct, 150);
  assert.equal(out[0].startStock, 400);
});

test("발주 사이 입고: 실제 구간은 다음 발주 전날까지, 점선은 입고를 더하지 않고 다음 발주 날까지", () => {
  const rows = steady("2026-01-01", "2026-04-30", 300, 3, { "2026-03-10": 200 });
  const series = fillDailySeries(rows.filter((r) => r.ymd >= "2026-02-22"), "2026-03-01", "2026-04-30");
  const ev = orderEvents([line({ order_date: "2026-03-01" }), line({ order_date: "2026-03-20" })], "2026-03-01", "2026-04-30");
  const out = buildCompareRows({ rows, series, events: ev, to: "2026-04-30", unsellable: 0 });
  assert.equal(out.length, 2);
  assert.equal(out[0].actualTo, "2026-03-19");
  assert.equal(out[0].ongoing, false);
  assert.equal(out[0].planTo, "2026-03-20");
  const plan = planLines(out);
  const start = out[0].startStock;
  // 입고(03-10 +200) 다음 날에도 점선은 출발 재고 − 하루 × 일수 그대로
  assert.equal(plan.get("2026-03-11").plan0, Math.round((start - out[0].expected * 10) * 10) / 10);
  // 두 구간은 다른 키(한 선으로 붙지 않게), 03-20 은 둘 다 있음
  assert.ok(plan.get("2026-03-20").plan0 !== undefined && plan.get("2026-03-20").plan1 !== undefined);
  assert.equal(plan.get("2026-03-21").plan0, undefined);
});

test("재고 0 구간: 점선은 0 에서 멈춤, 실제 하루는 재고 있던 날만", () => {
  // 3-01 아침 10개, 하루 5개 → 3-03 부터 0 이 이어짐(4월 15일 입고 50)
  const rows = [...steady("2026-01-01", "2026-02-28", 400, 4), ...steady("2026-03-01", "2026-04-30", 10, 5, { "2026-04-15": 50 })];
  const series = fillDailySeries(rows.filter((r) => r.ymd >= "2026-02-22"), "2026-03-01", "2026-04-30");
  const out = buildCompareRows({ rows, series, events: orderEvents([line({ order_date: "2026-03-01" })], "2026-03-01", "2026-04-30"), to: "2026-04-30", unsellable: 0 });
  const r = out[0];
  assert.equal(r.startStock, 10);
  assert.equal(r.expected, 4);
  const plan = planLines(out);
  assert.equal(plan.get("2026-03-03").plan0, 2);
  assert.equal(plan.get("2026-03-04").plan0, 0);
  assert.equal(plan.get("2026-03-05"), undefined); // 0 에서 멈춤
  // 실제: 03-02(시작 5, 출고 5) 만 + 04-16 부터 재고 있음. 0 이던 날은 안 셈
  const withStock = series.filter((p) => p.date >= "2026-03-02" && (p.start > 0 || p.shipout > 0));
  assert.equal(r.actualDays, withStock.length);
  assert.ok(r.actualDays < 60 - 1);
});

test("다음 발주 없음: 마지막은 기간 끝까지 진행 중", () => {
  const rows = steady("2026-01-01", "2026-04-30", 900, 2);
  const series = fillDailySeries(rows.filter((r) => r.ymd >= "2026-03-24"), "2026-04-01", "2026-04-30");
  const out = buildCompareRows({ rows, series, events: orderEvents([line({ order_date: "2026-04-10" })], "2026-04-01", "2026-04-30"), to: "2026-04-30", unsellable: 0 });
  assert.equal(out[0].ongoing, true);
  assert.equal(out[0].planTo, "2026-04-30");
  assert.equal(out[0].actualTo, "2026-04-30");
});

test("발주일이 위킵 기록 없는 날: 출발 재고는 이어 그린 값, 이어 그림 표시", () => {
  // 3-05 ~ 3-09 행 없음(재고·움직임 없음) → 3-07 발주
  const rows = [...steady("2026-01-01", "2026-03-04", 300, 2), ...steady("2026-03-10", "2026-04-30", 178, 2)];
  const series = fillDailySeries(rows.filter((r) => r.ymd >= "2026-02-22"), "2026-03-01", "2026-04-30");
  const out = buildCompareRows({ rows, series, events: orderEvents([line({ order_date: "2026-03-07" })], "2026-03-01", "2026-04-30"), to: "2026-04-30", unsellable: 0 });
  assert.equal(out[0].startCarried, true);
  assert.equal(out[0].startStock, series.find((p) => p.date === "2026-03-07").start);
  assert.equal(out[0].startStock, 300 - 2 * 63); // 1-01 ~ 3-04 63일 출고 뒤 마감을 이어 그림
});

test("예상 판단 불가(앞 기록 부족): 차이 「-」, 점선 없음", () => {
  const rows = steady("2026-03-01", "2026-04-30", 300, 3);
  const series = fillDailySeries(rows, "2026-03-01", "2026-04-30");
  const out = buildCompareRows({ rows, series, events: orderEvents([line({ order_date: "2026-03-03" })], "2026-03-01", "2026-04-30"), to: "2026-04-30", unsellable: 0 });
  assert.equal(out[0].expected, null);
  assert.equal(out[0].diffPct, null);
  assert.equal(planLines(out).size, 0);
  assert.equal(diffPct(0, 3), null);
  assert.equal(diffPct(4, null), null);
  assert.equal(diffPct(4, 3), -25);
});

test("입고 기준: 출발 재고 = 입고 반영 수준(다음 날 아침 재고), 발주 줄이 없거나 표가 없으면 입고 기준", () => {
  const rows = steady("2026-01-01", "2026-04-30", 100, 2, { "2026-03-10": 80 });
  const series = fillDailySeries(rows.filter((r) => r.ymd >= "2026-02-22"), "2026-03-01", "2026-04-30");
  const base = { rows, series, from: "2026-03-01", to: "2026-04-30", unsellable: 0 };
  const miss = buildOrderCompare({ ...base, status: "missing", lines: [] });
  assert.equal(miss.basis, "arrival");
  assert.equal(miss.rows.length, 1);
  const next = series.find((p) => p.date === "2026-03-11").start;
  assert.equal(miss.rows[0].startStock, next);
  assert.equal(miss.rows[0].qty, 80);
  const ok = buildOrderCompare({ ...base, status: "ok", lines: [line({ order_date: "2026-03-05" })] });
  assert.equal(ok.basis, "order");
  assert.deepEqual(ok.rows.map((r) => r.date), ["2026-03-05"]);
  // 줄은 있는데 기간 밖이면 발주 기준 0건(입고로 바꾸지 않음)
  const out = buildOrderCompare({ ...base, status: "ok", lines: [line({ order_date: "2026-01-05" })] });
  assert.equal(out.basis, "order");
  assert.equal(out.rows.length, 0);
});

test("발주서 대상 상품: 사입 파미나·벳라이프·고네이티브만", () => {
  assert.equal(isOrderTarget({ brand: "saip", supplier: "파미나" }), true);
  assert.equal(isOrderTarget({ brand: "saip", supplier: "고네이티브" }), true);
  assert.equal(isOrderTarget({ brand: "saip", supplier: "오리젠" }), false);
  assert.equal(isOrderTarget({ brand: "nutty", supplier: "너티" }), false);
  assert.equal(isOrderTarget({ brand: "saip", supplier: null }), false);
  assert.equal(addDays("2026-03-01", 1), "2026-03-02");
});

test("화면 고르기: 발주서 대상은 표 없음·못 읽음이면 회색 한 줄, 그 밖은 입고 기준", async () => {
  const { compareView } = await import("../../src/lib/inventory-order-compare.ts");
  const farmina = { brand: "saip", supplier: "파미나" };
  const nutty = { brand: "nutty", supplier: "너티" };
  const arrival = { orders_status: "missing", basis: "arrival", rows: [] };
  assert.equal(compareView(farmina, null).kind, "hidden");
  assert.equal(compareView(farmina, arrival).kind, "note");
  assert.match(compareView(farmina, arrival).text, /발주 기록 표 없음/);
  assert.match(compareView(farmina, { ...arrival, orders_status: "error" }).text, /읽지 못했습니다/);
  const n = compareView(nutty, arrival);
  assert.equal(n.kind, "show");
  assert.equal(n.label, "입고 기준");
  const f = compareView(farmina, { orders_status: "ok", basis: "arrival", rows: [] });
  assert.equal(f.kind, "show");
  assert.match(f.note, /줄이 없어/);
  assert.equal(compareView(farmina, { orders_status: "ok", basis: "order", rows: [] }).label, "발주 기준");
});

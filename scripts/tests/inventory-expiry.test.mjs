// npm test. 재고 화면 유통기한(src/lib/inventory-expiry.ts, 2026-12-02): 바코드 매칭 · 대표 날짜 · 색 · 재확인 경계를 고정한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addMonths, attachExpiry, barcodeKey, expiryTone, expiryToneText, isAfterExisting, monthsLeft, needsRecheck, parseExpiryLedger,
  summarizeExpiry, unmatchedLedger, EXPIRY_LEDGER_KEY, normalizeDate, oldStockAhead, lotFifo, buildShipoutHistory, fifoText, lotLine,
} from "../../src/lib/inventory-expiry.ts";
import { isInternalKnowledgeKey } from "../../src/lib/review-cs-links.ts";
import { mergeDailyRows } from "../../src/lib/inventory.ts";

const TODAY = "2026-12-02";
const NEXT = "다음 출고분(지금 위킵 재고 0)";
const AFTER = "입고 예정 · 기존 재고 13개 먼저 출고";
const row = (o) => ({ barcode: "8010276036520", name: "[사입][파미나]오션 독 대구&오렌지", expiry: "2027-12-15", checked_at: "2026-12-01",
  source: "공급사 명세서(입고 예정분)", location: AFTER, qty: "40", memo: "", ...o });

test("바코드 키: 공백·끝 .0·앞 0 을 떼어 같은 상품으로 맞춘다", () => {
  assert.equal(barcodeKey(" 8010276036520 "), "8010276036520");
  assert.equal(barcodeKey(8010276036520), "8010276036520");
  assert.equal(barcodeKey("8010276036520.0"), "8010276036520");
  assert.equal(barcodeKey("0012345678905"), barcodeKey("12345678905"));
  assert.equal(barcodeKey(""), null);
  assert.equal(barcodeKey(null), null);
  assert.equal(barcodeKey("0"), null);
});

test("위치 문구: 「기존 재고 N개 먼저 출고」만 입고분, 「다음 출고분」·모르는 문구·빈칸은 지금 출고분", () => {
  assert.equal(isAfterExisting(AFTER), true);
  assert.equal(isAfterExisting("입고 예정 · 기존 재고 105개 먼저 출고"), true);
  assert.equal(isAfterExisting(NEXT), false);
  assert.equal(isAfterExisting("위킵 확인"), false);
  assert.equal(isAfterExisting(null), false);
});

test("원장 읽기: 바코드·날짜 없는 줄은 버리고, 한 바코드의 줄은 모은다", () => {
  const l = parseExpiryLedger({ pulled_at: "2026-12-02T10:17:34+09:00", rows: [
    row({}), row({ expiry: "2027-06-01", location: NEXT }), row({ barcode: "" }), row({ expiry: "2027-02-31" }), row({ expiry: null }), "깨진 줄",
  ] });
  assert.equal(l.pulled_at, "2026-12-02T10:17:34+09:00");
  assert.equal(l.rows, 2);
  assert.equal(l.skipped, 4);
  assert.equal(l.byBarcode.get("8010276036520").length, 2);
  assert.equal(parseExpiryLedger(null).rows, 0);
  assert.equal(parseExpiryLedger({ rows: "x" }).rows, 0);
  // 확인일이 날짜가 아니면 없음으로 → 재확인
  const bad = parseExpiryLedger({ rows: [row({ checked_at: "어제" })] });
  assert.equal(bad.byBarcode.get("8010276036520")[0].checked_at, null);
});

test("대표 날짜: 지금 출고분 중 가장 빠른 것, 입고분은 따로", () => {
  const lots = parseExpiryLedger({ rows: [
    row({ expiry: "2027-12-15", location: AFTER }),
    row({ expiry: "2027-09-01", location: "위킵 확인", source: "위킵 확인", checked_at: "2026-11-20" }),
    row({ expiry: "2027-08-01", location: NEXT }),
    row({ expiry: "2027-10-01", location: AFTER }),
  ] }).byBarcode.get("8010276036520");
  const e = summarizeExpiry(lots, TODAY);
  assert.equal(e.primary.expiry, "2027-08-01");
  assert.equal(e.incoming.expiry, "2027-10-01");
  assert.deepEqual(e.lots.map((l) => l.expiry), ["2027-08-01", "2027-09-01", "2027-10-01", "2027-12-15"]);
  assert.equal(e.tone, "normal");
  assert.equal(e.months_left, 7);
  assert.equal(e.recheck, false);
});

test("입고분만 있으면 대표 날짜 없음(기존 재고 날짜 모름), 입고분은 보이고 색은 안 매김", () => {
  const e = summarizeExpiry(parseExpiryLedger({ rows: [row({})] }).byBarcode.get("8010276036520"), TODAY);
  assert.equal(e.primary, null);
  assert.equal(e.incoming.expiry, "2027-12-15");
  assert.equal(e.tone, null);
  assert.equal(e.months_left, null);
  assert.equal(expiryToneText(e), "");
  // 재확인은 보이는 날짜(입고분) 확인일로 본다
  assert.equal(e.recheck, false);
  assert.equal(summarizeExpiry([], TODAY), null);
  assert.equal(summarizeExpiry(undefined, TODAY), null);
});

test("달 더하기: 말일 보정", () => {
  assert.equal(addMonths("2026-11-30", 3), "2027-02-28");
  assert.equal(addMonths("2026-12-02", 3), "2027-03-02");
  assert.equal(addMonths("2026-12-02", 6), "2027-06-02");
  assert.equal(addMonths("2026-01-31", 1), "2026-02-28");
  assert.equal(addMonths("2026-03-15", -3), "2025-12-15");
});

test("색 경계: 정확히 3개월 뒤까지 임박, 정확히 6개월 뒤까지 주황, 지난 날은 지남", () => {
  assert.equal(expiryTone("2026-12-01", TODAY), "past");
  assert.equal(expiryTone(TODAY, TODAY), "soon");
  assert.equal(expiryTone("2027-03-02", TODAY), "soon");
  assert.equal(expiryTone("2027-03-03", TODAY), "warn");
  assert.equal(expiryTone("2027-06-02", TODAY), "warn");
  assert.equal(expiryTone("2027-06-03", TODAY), "normal");
});

test("남은 달: 다 찬 달만 세고, 지난 날은 음수", () => {
  assert.equal(monthsLeft("2027-03-01", TODAY), 2);
  assert.equal(monthsLeft("2027-03-02", TODAY), 3);
  assert.equal(monthsLeft(TODAY, TODAY), 0);
  assert.equal(monthsLeft("2026-11-20", TODAY), -1);
  assert.equal(monthsLeft("2026-10-01", TODAY), -3);
  assert.equal(expiryToneText({ tone: "soon", months_left: 2 }), "임박");
  assert.equal(expiryToneText({ tone: "warn", months_left: 4 }), "남은 4개월");
  assert.equal(expiryToneText({ tone: "normal", months_left: 12 }), "남은 12개월");
  assert.equal(expiryToneText({ tone: "past", months_left: -1 }), "지남");
});

test("재확인: 확인일에서 30일 넘으면, 정확히 30일은 아직 아님, 확인일 없음은 재확인", () => {
  assert.equal(needsRecheck("2026-11-02", TODAY), false); // 30일
  assert.equal(needsRecheck("2026-11-01", TODAY), true); // 31일
  assert.equal(needsRecheck(null, TODAY), true);
  const e = summarizeExpiry(parseExpiryLedger({ rows: [row({ location: NEXT, checked_at: "2026-10-01", expiry: "2027-02-01" })] }).byBarcode.get("8010276036520"), TODAY);
  assert.equal(e.recheck, true);
  assert.equal(e.tone, "soon");
});

test("재고 행에 붙이기: 바코드가 맞는 행만, 원본 행은 그대로, 원장 없으면 전부 null", () => {
  const ledger = parseExpiryLedger({ rows: [row({ location: NEXT }), row({ barcode: "999", name: "재고에 없는 상품" })] });
  const rows = [{ sku_no: "A", barcode: "8010276036520.0" }, { sku_no: "B", barcode: null }, { sku_no: "C", barcode: "111" }];
  const out = attachExpiry(rows, ledger, TODAY);
  assert.equal(out[0].expiry.primary.expiry, "2027-12-15");
  assert.equal(out[1].expiry, null);
  assert.equal(out[2].expiry, null);
  assert.equal("expiry" in rows[0], false);
  assert.deepEqual(attachExpiry(rows, null, TODAY).map((r) => r.expiry), [null, null, null]);
  assert.deepEqual(unmatchedLedger(rows, ledger), ["재고에 없는 상품"]);
});

test("내부 key(밑줄 시작)는 「바로 물어보기」 상품 목록에서 빠진다", () => {
  assert.equal(EXPIRY_LEDGER_KEY, "_expiry_ledger");
  assert.equal(isInternalKnowledgeKey(EXPIRY_LEDGER_KEY), true);
  assert.equal(isInternalKnowledgeKey("[스마트스토어] 파미나 N&D 캣 (123)"), false);
  assert.equal(isInternalKnowledgeKey("파미나 N&D 캣"), false);
});

test("유통기한: 사람이 적은 날짜 형식을 ISO 로 읽는다(12-02)", () => {
  assert.equal(normalizeDate("2027.05.11"), "2027-05-11");
  assert.equal(normalizeDate("2027/5/1"), "2027-05-01");
  assert.equal(normalizeDate("2027-5-11"), "2027-05-11");
  assert.equal(normalizeDate("27-05-11"), "27-05-11");
  const led = parseExpiryLedger({ rows: [row({ expiry: "2027.12.15" }), row({ barcode: "1", expiry: "2027-05" })] });
  assert.equal(led.rows, 1); assert.equal(led.skipped, 1);
});
test("유통기한: 기존 재고 먼저 입고분은 가용 0이면 지금 출고분으로 올리고 재확인(12-02)", () => {
  const lots = parseExpiryLedger({ rows: [row({ location: "입고 예정 · 기존 재고 13개 먼저 출고", checked_at: "2026-12-01" })] }).byBarcode.get("8010276036520");
  const left = summarizeExpiry(lots, TODAY, 13);
  assert.equal(left.primary, null); assert.ok(left.incoming);
  const gone = summarizeExpiry(lots, TODAY, 0);
  assert.ok(gone.primary); assert.equal(gone.incoming, null); assert.equal(gone.recheck, true);
});

// ── 선입선출로 올리기(2026-12-08 김호 「고쳐」, 같은 날 검수 반영) ──
// 기존 재고 13개 먼저(확인 12-01, 입고 예정)인 입고분. 기록 창은 2026-06-01 부터.
// ship([[날짜, 출고, 반품, 입고]], 입고일): 「입고 예정」 줄은 입고 기록이 있어야 올라가므로 기본으로 12-02 입고 40개를 넣는다(null 이면 안 넣음)
const FROM = "2026-06-01";
const lots13 = () => parseExpiryLedger({ rows: [row({})] }).byBarcode.get("8010276036520");
const ship = (rows, arrival = "2026-12-02") => [
  ...rows.map(([ymd, qty, ret = 0, shipin = 0]) => ({ ymd, qty, ret, shipin })),
  ...(arrival ? [{ ymd: arrival, qty: 0, ret: 0, shipin: 40 }] : []),
];

test("선입선출: 위치 문구의 N 읽기(쉼표·0개·입고됨 줄), 숫자 없음·「○개」 둘 이상은 null", () => {
  assert.equal(oldStockAhead("입고 예정 · 기존 재고 13개 먼저 출고"), 13);
  assert.equal(oldStockAhead("입고됨(12-04) · 기존 재고 8개 먼저 출고"), 8);
  assert.equal(oldStockAhead("입고 예정 · 기존 재고 1,005개 먼저 출고"), 1005);
  assert.equal(oldStockAhead("기존 재고 0개 먼저 출고"), 0);
  assert.equal(oldStockAhead("기존 재고 먼저 출고"), null);
  assert.equal(oldStockAhead("기존 재고 ,개 먼저 출고"), null);
  assert.equal(oldStockAhead("기존 재고 몇 개 먼저 출고"), null);
  assert.equal(oldStockAhead("기존 재고 5개 + 입고 40개 먼저 출고"), null);
  assert.equal(oldStockAhead("다음 출고분(지금 위킵 재고 0)"), null);
  assert.equal(oldStockAhead("입고됨(11-30)"), null);
  assert.equal(oldStockAhead(null), null);
});

test("선입선출: 출고 합이 N 미만이면 입고분 그대로, 남은 약 n개", () => {
  const e = summarizeExpiry(lots13(), TODAY, 30, { from: FROM, shipouts: ship([["2026-11-30", 50], ["2026-12-01", 4], ["2026-12-02", 8]]) });
  assert.equal(e.primary, null);
  assert.equal(e.incoming.expiry, "2027-12-15");
  // 확인일(12-01) 출고는 안 세고 다음 날부터: 12-02 의 8개만
  assert.deepEqual(e.incoming.fifo, { ahead: 13, since: "2026-12-02", shipped: 8, returned: 0, arrived: true, blocked: false, done: false });
  assert.equal(fifoText(e.incoming), "옛 재고 남은 약 5개");
  assert.match(lotLine(e.lots[0]), /입고분\(기존 재고 먼저\) · 옛 재고 남은 약 5개/);
  assert.equal(e.recheck, false);
  assert.equal(e.promoted, null);
});

test("선입선출: 출고 합이 N 과 같으면 다 나간 것(지금 출고분, 추정), 이유 글자", () => {
  const e = summarizeExpiry(lots13(), TODAY, 30, { from: FROM, shipouts: ship([["2026-12-02", 5], ["2026-12-03", 8]]) });
  assert.equal(e.primary.expiry, "2027-12-15");
  assert.equal(e.incoming, null);
  assert.equal(e.tone, "normal");
  assert.equal(e.months_left, 12);
  assert.equal(e.promoted, "fifo");
  // 가용 0 규칙과 달리 재확인을 강제하지 않는다(이유가 로트 줄에 보임). 확인일 12-01 이라 재확인 아님
  assert.equal(e.recheck, false);
  assert.equal(fifoText(e.primary), "옛 재고 13개 출고 끝(12-02~ 출고 13개)");
  assert.match(lotLine(e.primary), /^2027-12-15 · 지금 출고분\(선입선출\) · 옛 재고 13개 출고 끝\(12-02~ 출고 13개\) · /);
});

test("선입선출: 출고 합이 N 보다 많으면 지금 출고분", () => {
  const e = summarizeExpiry(lots13(), TODAY, 30, { from: FROM, shipouts: ship([["2026-12-02", 20]]) });
  assert.equal(e.primary.expiry, "2027-12-15");
  assert.equal(e.primary.fifo.shipped, 20);
  assert.equal(e.primary.fifo.done, true);
});

test("선입선출: 반품은 출고에서 뺀다(H1, 출고 13·반품 2 → 안 올림)", () => {
  const e = summarizeExpiry(lots13(), TODAY, 30, { from: FROM, shipouts: ship([["2026-12-02", 13, 2]]) });
  assert.equal(e.primary, null);
  assert.equal(e.incoming.fifo.returned, 2);
  assert.equal(fifoText(e.incoming), "옛 재고 남은 약 2개");
  const more = summarizeExpiry(lots13(), TODAY, 30, { from: FROM, shipouts: ship([["2026-12-02", 13, 2], ["2026-12-03", 2]]) });
  assert.equal(more.primary.expiry, "2027-12-15");
  assert.equal(fifoText(more.primary), "옛 재고 13개 출고 끝(12-02~ 출고 15개·반품 2개)");
});

test("선입선출: 「입고 예정」 줄은 확인일 다음 날 이후 입고 기록이 있어야 올린다(M2), 「입고됨」 줄은 입고 기록 없이도", () => {
  const none = summarizeExpiry(lots13(), TODAY, 30, { from: FROM, shipouts: ship([["2026-12-02", 20]], null) });
  assert.equal(none.primary, null);
  assert.equal(none.incoming.fifo.arrived, false);
  assert.equal(fifoText(none.incoming), "입고 기록 아직 없음(옛 재고 남은 약 0개)");
  // 확인일 당일 입고는 확인 전 입고일 수 있어 안 센다
  const sameDay = summarizeExpiry(lots13(), TODAY, 30, { from: FROM, shipouts: ship([["2026-12-02", 20]], "2026-12-01") });
  assert.equal(sameDay.primary, null);
  // 입고 기록이 없어도 가용 0 규칙은 그대로
  assert.equal(summarizeExpiry(lots13(), TODAY, 0, { from: FROM, shipouts: ship([["2026-12-02", 20]], null) }).primary.expiry, "2027-12-15");
  const received = parseExpiryLedger({ rows: [row({ location: "입고됨(11-30) · 기존 재고 13개 먼저 출고" })] }).byBarcode.get("8010276036520");
  const r = summarizeExpiry(received, TODAY, 30, { from: FROM, shipouts: ship([["2026-12-02", 13]], null) });
  assert.equal(r.primary.expiry, "2027-12-15");
  assert.equal(r.primary.fifo.arrived, null);
});

test("선입선출: 확인일 당일·그 전 출고는 안 세고(그날 마감 값으로 적은 줄, 12-08 실데이터), 다음 날부터 센다", () => {
  const sameDay = summarizeExpiry(lots13(), TODAY, 30, { from: FROM, shipouts: ship([["2026-12-01", 13]]) });
  assert.equal(sameDay.primary, null);
  assert.equal(sameDay.incoming.fifo.shipped, 0);
  assert.equal(fifoText(sameDay.incoming), "옛 재고 남은 약 13개");
  const dayBefore = summarizeExpiry(lots13(), TODAY, 30, { from: FROM, shipouts: ship([["2026-11-30", 13]]) });
  assert.equal(dayBefore.primary, null);
  const nextDay = summarizeExpiry(lots13(), TODAY, 30, { from: FROM, shipouts: ship([["2026-12-02", 13]]) });
  assert.equal(nextDay.primary.expiry, "2027-12-15");
});

test("선입선출: 확인일이 기록 창 밖이면 모름(전 동작: 입고분 그대로)", () => {
  // 세기 시작하는 날(12-02)이 기록 시작(12-03)보다 앞
  const e = summarizeExpiry(lots13(), TODAY, 30, { from: "2026-12-03", shipouts: ship([["2026-12-03", 100]], "2026-12-03") });
  assert.equal(e.primary, null);
  assert.equal(e.incoming.fifo, null);
  assert.equal(fifoText(e.incoming), "");
  assert.equal(lotFifo({ after_existing: true, location: AFTER, checked_at: "2026-12-01" }, [], "2026-12-02").shipped, 0);
  assert.equal(lotFifo({ after_existing: true, location: AFTER, checked_at: "2026-12-01" }, [], "2026-12-03"), null);
});

test("선입선출: N 을 못 읽거나 확인일이 없거나 출고 기록을 안 주면 모름", () => {
  const noN = parseExpiryLedger({ rows: [row({ location: "입고 예정 · 기존 재고 먼저 출고" })] }).byBarcode.get("8010276036520");
  const e1 = summarizeExpiry(noN, TODAY, 30, { from: FROM, shipouts: ship([["2026-12-02", 500]]) });
  assert.equal(e1.primary, null); assert.equal(e1.incoming.fifo, null);
  const noDate = parseExpiryLedger({ rows: [row({ checked_at: "" })] }).byBarcode.get("8010276036520");
  const e2 = summarizeExpiry(noDate, TODAY, 30, { from: FROM, shipouts: ship([["2026-12-02", 500]]) });
  assert.equal(e2.primary, null); assert.equal(e2.incoming.fifo, null);
  const e3 = summarizeExpiry(lots13(), TODAY, 30);
  assert.equal(e3.primary, null); assert.equal(e3.incoming.fifo, null);
  // 지금 출고분 로트에는 판정을 붙이지 않는다
  const now = summarizeExpiry(parseExpiryLedger({ rows: [row({ location: NEXT })] }).byBarcode.get("8010276036520"), TODAY, 30, { from: FROM, shipouts: [] });
  assert.equal(now.primary.fifo, null);
  assert.equal(now.promoted, null);
});

test("선입선출: 가용 0 규칙은 그대로(출고가 모자라도 올리고 재확인, 추정 아님)", () => {
  const e = summarizeExpiry(lots13(), TODAY, 0, { from: FROM, shipouts: ship([["2026-12-02", 2]]) });
  assert.equal(e.primary.expiry, "2027-12-15");
  assert.equal(e.incoming, null);
  assert.equal(e.recheck, true);
  assert.equal(e.primary.fifo.done, false);
  assert.equal(e.promoted, "stock0");
});

test("선입선출: 올린 로트도 확인일 30일 넘으면 재확인 배지(M4)", () => {
  const lots = parseExpiryLedger({ rows: [row({ checked_at: "2026-11-01" })] }).byBarcode.get("8010276036520");
  const e = summarizeExpiry(lots, TODAY, 30, { from: FROM, shipouts: ship([["2026-11-05", 13]], "2026-11-03") });
  assert.equal(e.promoted, "fifo");
  assert.equal(e.recheck, true); // 11-01 → 12-02 = 31일
  const e30 = summarizeExpiry(parseExpiryLedger({ rows: [row({ checked_at: "2026-11-02" })] }).byBarcode.get("8010276036520"), TODAY, 30,
    { from: FROM, shipouts: ship([["2026-11-05", 13]], "2026-11-03") });
  assert.equal(e30.recheck, false); // 정확히 30일
});

test("선입선출: 입고분 로트가 여럿이면 로트마다 판정, 앞 로트가 먼저 끝나야 뒤 로트를 올린다", () => {
  const lots = parseExpiryLedger({ rows: [
    row({ expiry: "2027-06-01", location: "입고됨(12-04) · 기존 재고 8개 먼저 출고", checked_at: "2026-12-04" }),
    row({ expiry: "2027-12-15", location: "입고 예정 · 기존 재고 30개 먼저 출고", checked_at: "2026-12-05" }),
  ] }).byBarcode.get("8010276036520");
  const today = "2026-12-08";
  // 12-05 부터 9개(8개 넘음), 12-06 부터 9개(30개 안 됨). 12-03·12-04 출고는 어느 쪽에도 안 셈
  const e = summarizeExpiry(lots, today, 40, { from: FROM, shipouts: ship([["2026-12-03", 50], ["2026-12-04", 1], ["2026-12-06", 9]], "2026-12-06") });
  assert.equal(e.primary.expiry, "2027-06-01");
  assert.equal(e.incoming.expiry, "2027-12-15");
  assert.equal(fifoText(e.primary), "옛 재고 8개 출고 끝(12-05~ 출고 9개)");
  assert.equal(fifoText(e.incoming), "옛 재고 남은 약 21개");
  // 둘 다 다 나가면 둘 다 지금 출고분, 가장 빠른 날짜가 대표
  const both = summarizeExpiry(lots, today, 40, { from: FROM, shipouts: ship([["2026-12-06", 30]], "2026-12-06") });
  assert.equal(both.primary.expiry, "2027-06-01");
  assert.equal(both.incoming, null);
});

test("선입선출: 확인일이 더 이른 입고분이 안 끝났으면 뒤 로트는 회색 유지(M1, A 12-01·30개, B 12-03·8개, 12-04 출고 9)", () => {
  const lots = parseExpiryLedger({ rows: [
    row({ expiry: "2027-12-15", location: "입고됨(12-01) · 기존 재고 30개 먼저 출고", checked_at: "2026-12-01" }),
    row({ expiry: "2027-06-01", location: "입고됨(12-03) · 기존 재고 8개 먼저 출고", checked_at: "2026-12-03" }),
  ] }).byBarcode.get("8010276036520");
  const e = summarizeExpiry(lots, "2026-12-08", 40, { from: FROM, shipouts: ship([["2026-12-04", 9]], null) });
  assert.equal(e.primary, null);
  assert.equal(e.incoming.expiry, "2027-06-01");
  const b = e.lots.find((l) => l.checked_at === "2026-12-03");
  assert.equal(b.fifo.blocked, true);
  assert.equal(b.fifo.done, false);
  assert.equal(fifoText(b), "앞 입고분이 아직 안 끝남");
  // A 가 끝나면 둘 다 올라간다
  const done = summarizeExpiry(lots, "2026-12-08", 40, { from: FROM, shipouts: ship([["2026-12-04", 30]], null) });
  assert.equal(done.primary.expiry, "2027-06-01");
  assert.equal(done.incoming, null);
  // 앞 로트를 모르면(N 못 읽음) 뒤 로트도 올리지 않는다
  const unknownA = parseExpiryLedger({ rows: [
    row({ expiry: "2027-12-15", location: "입고됨(12-01) · 기존 재고 먼저 출고", checked_at: "2026-12-01" }),
    row({ expiry: "2027-06-01", location: "입고됨(12-03) · 기존 재고 8개 먼저 출고", checked_at: "2026-12-03" }),
  ] }).byBarcode.get("8010276036520");
  assert.equal(summarizeExpiry(unknownA, "2026-12-08", 40, { from: FROM, shipouts: ship([["2026-12-04", 30]], null) }).primary, null);
});

test("선입선출: 재고 행에 붙일 때 sku_no 로 기록을 찾고, 같은 날 두 줄도 더한다", () => {
  const ledger = parseExpiryLedger({ rows: [row({})] });
  const history = buildShipoutHistory([
    { ymd: "2026-12-02", sku_no: "S1", shipout_qty: 7 }, { ymd: "2026-12-02", sku_no: "S1", shipout_qty: 6 },
    { ymd: "2026-12-03", sku_no: "S1", shipout_qty: 0, shipin_qty: 40 },
    { ymd: "2026-12-02", sku_no: "S2", shipout_qty: 99 }, { ymd: "2026-12-04", sku_no: "S1", shipout_qty: 0, return_shipin_qty: 0, shipin_qty: 0 },
  ], FROM);
  assert.equal(history.bySku.get("S1").length, 3);
  const out = attachExpiry([
    { sku_no: "S1", barcode: "8010276036520", available: 30 },
    { sku_no: "S3", barcode: "8010276036520", available: 30 },
    { barcode: "8010276036520", available: 30 },
  ], ledger, TODAY, history);
  assert.equal(out[0].expiry.primary.expiry, "2027-12-15");
  assert.equal(out[0].expiry.promoted, "fifo");
  assert.equal(out[1].expiry.primary, null); // 기록 없음 = 출고 0·입고 없음
  assert.equal(out[1].expiry.incoming.fifo.shipped, 0);
  assert.equal(out[1].expiry.incoming.fifo.arrived, false);
  assert.equal(out[2].expiry.incoming.fifo, null); // sku_no 없음 = 모름
  // history 없이 부르면 12-02 동작 그대로
  assert.equal(attachExpiry([{ sku_no: "S1", barcode: "8010276036520", available: 30 }], ledger, TODAY)[0].expiry.primary, null);
  // 원장 로트는 그대로(새 객체로만 판정이 붙음)
  assert.equal("fifo" in ledger.byBarcode.get("8010276036520")[0], false);
});

test("선입선출: buildShipoutHistory 의 SKU 별 출고·반품·입고 합 = mergeDailyRows 합(M4)", () => {
  const daily = [
    { ymd: "2026-12-01", sku_no: "A", shipin_qty: 0, shipout_qty: 3, return_shipin_qty: 0, faulty_shipin_qty: 0, damage_shipin_qty: 0, center_qty: 10 },
    { ymd: "2026-12-01", sku_no: "A", shipin_qty: 5, shipout_qty: 2, return_shipin_qty: 1, faulty_shipin_qty: 0, damage_shipin_qty: 0, center_qty: 0 },
    { ymd: "2026-12-02", sku_no: "A", shipin_qty: 0, shipout_qty: 4, return_shipin_qty: 0, faulty_shipin_qty: 0, damage_shipin_qty: 0, center_qty: 11 },
    { ymd: "2026-12-02", sku_no: "B", shipin_qty: 0, shipout_qty: 0, return_shipin_qty: 0, faulty_shipin_qty: 0, damage_shipin_qty: 0, center_qty: 7 },
    { ymd: "2026-12-03", sku_no: "B", shipin_qty: 2, shipout_qty: 1, return_shipin_qty: 3, faulty_shipin_qty: 0, damage_shipin_qty: 0, center_qty: 7 },
  ];
  const h = buildShipoutHistory(daily, FROM);
  const merged = mergeDailyRows(daily);
  for (const sku of ["A", "B"]) {
    const days = h.bySku.get(sku);
    const m = merged.filter((r) => r.sku_no === sku);
    assert.equal(days.reduce((a, d) => a + d.qty, 0), m.reduce((a, r) => a + r.shipout_qty, 0));
    assert.equal(days.reduce((a, d) => a + d.ret, 0), m.reduce((a, r) => a + r.return_shipin_qty, 0));
    assert.equal(days.reduce((a, d) => a + d.shipin, 0), m.reduce((a, r) => a + r.shipin_qty, 0));
  }
});

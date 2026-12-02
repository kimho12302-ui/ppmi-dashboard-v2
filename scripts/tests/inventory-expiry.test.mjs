// npm test. 재고 화면 유통기한(src/lib/inventory-expiry.ts, 2026-12-02): 바코드 매칭 · 대표 날짜 · 색 · 재확인 경계를 고정한다.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addMonths, attachExpiry, barcodeKey, expiryTone, expiryToneText, isAfterExisting, monthsLeft, needsRecheck, parseExpiryLedger,
  summarizeExpiry, unmatchedLedger, EXPIRY_LEDGER_KEY, normalizeDate,
} from "../../src/lib/inventory-expiry.ts";
import { isInternalKnowledgeKey } from "../../src/lib/review-cs-links.ts";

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

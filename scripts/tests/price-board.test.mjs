// npm test  (= node --test scripts/tests/*.test.mjs)
// 재고 화면 「가격」 보기 규칙(src/lib/price-board-core.ts · price-board-match.ts)을 시험한다.
// 판매처 상품명은 2026-12-03 수집 실측(볼트 Work/PPMI/projects/마케팅-대시보드/판매가-관리판/수집-2026-12-03/)에서 그대로 옮겼다.
// 위킵 매칭표·판매 구성표·쿠팡 RG 매칭표는 같은 날 DB 일부(fixtures/price-board-catalog.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  validateListingRows, dedupeListingRows, diffSnapshots, latestPerColumn, latestPerListing, buildBoard, summarizeRow, validateMapItems,
  columnKey, discountPct, listingKey, groupForDiff, isOutOfScope, inScopeRows, brandGuess, isStaleColumn, saleState, columnRep, markPromo, droppedSincePrevious, quietHeadline, isPromoName, josaIGa, rowSentence, SPREAD_ALERT_PCT,
} from "../../src/lib/price-board-core.ts";
import {
  buildCatalog, extractBundle, suggestListing, packedSkuFix, NUTTY_UNITS, nuttyComponentsIn, optionKey, nameScore,
  setKey, nuttySetParts, productTab, tabFromText,
} from "../../src/lib/price-board-match.ts";
import { runListingIngest } from "../../src/lib/price-board-ingest.ts";

const fx = JSON.parse(readFileSync(new URL("./fixtures/price-board-catalog.json", import.meta.url), "utf8"));
const catalog = buildCatalog(fx.wekeep_sku_map);
const ctx = { catalog, components: fx.product_components, rgMap: fx.coupang_rg_sku_map };

/** 계약 한 줄 */
const row = (over = {}) => ({
  snap_date: "2026-12-03", channel: "coupang", store: "A01490552", sales_type: "seller", product_id: "100", option_id: "200",
  product_name: "상품", option_name: null, list_price: 10000, sale_price: 9000, customer_price: null, discount_note: null,
  status: "SALE", on_sale: true, bundle_qty: null, stock: 5, item_winner: null, auto_pricing: null, seller_code: null, barcode: null,
  url: null, brand: "너티", ...over,
});
const listing = (product_name, option_name, over = {}) => ({ channel: "coupang", store: "A01490552", product_id: "1", option_id: "x", product_name, option_name, brand: "너티", ...over });

// ── 묶음 수 ──
test("묶음 수: 제목 [N세트]와 옵션 낱개 환산이 같으면 확신 높음", () => {
  const b = extractBundle("[2세트] 너티 사운드 냠~", "16개 고구마 20g", NUTTY_UNITS["냠 단호박"]);
  assert.equal(b.qty, 2);
  assert.equal(b.confidence, "high");
  assert.equal(b.conflict, false);
});
test("묶음 수: 낱개 수 × 낱개 무게를 박스 수로(에너젯바 15개입)", () => {
  assert.equal(extractBundle("너티 하루루틴 에너젯바", "15개 닭가슴살 11g", NUTTY_UNITS["에너젯바"]).qty, 1);
  assert.equal(extractBundle("너티 하루루틴 에너젯바", "45개 닭가슴살 11g", NUTTY_UNITS["에너젯바"]).qty, 3);
  assert.equal(extractBundle("[3개입] 너티 하루루틴 에너젯바", "닭가슴살 11g 45개", NUTTY_UNITS["에너젯바"]).qty, 3);
});
test("묶음 수: 박스 무게와 같은 옵션은 개수 그대로([3세트] 냠 (X) · 3개 160g)", () => {
  const b = extractBundle("[3세트] 너티 사운드 냠~ (X)", "3개 고구마 160g", NUTTY_UNITS["냠 단호박"], 24);
  assert.equal(b.qty, 3);
  assert.equal(b.conflict, false, "수집기 묶음 24(틀린 속성값)는 힌트라 충돌로 안 본다");
});
test("묶음 수: 스마트스토어 「…15개입 330g, 2개」는 끝 개수와 총무게가 맞아 2", () => {
  const b = extractBundle("수제간식 닭가슴살 에너젯바 15개입 330g, 2개", null, NUTTY_UNITS["에너젯바"]);
  assert.equal(b.qty, 2);
  assert.equal(b.confidence, "high");
});
test("묶음 수: 제목이 「로켓배송 중단 (X)」이면 옵션 「2박스」로", () => {
  assert.equal(extractBundle("로켓배송 중단 (X)", "2박스 덴탈껌 225g", NUTTY_UNITS["스트레스제로껌"]).qty, 2);
});
test("묶음 수: 제목 [2박스]와 옵션 1개 × 165g 이 어긋나면 확인 필요(확신 낮음)", () => {
  const b = extractBundle("[2박스] 너티 하루루틴 에너젯바 (X)", "1개 닭가슴살 165g", NUTTY_UNITS["에너젯바"]);
  assert.equal(b.conflict, true);
  assert.equal(b.confidence, "low");
  assert.equal(b.qty, 2, "제목을 따른다");
});
test("묶음 수: 같은 품목 1+1 = 2, 표시 없음 = 1", () => {
  assert.equal(extractBundle("[1+1] 너티 하루루틴 굿모닝퓨레", null, NUTTY_UNITS["굿모닝퓨레"]).qty, 2);
  const one = extractBundle("고네이티브 스몰브리드 청어 12kg", null, null);
  assert.equal(one.qty, 1);
  assert.equal(one.confidence, "medium");
});
test("묶음 수: 옵션 「칩(바삭)3개」처럼 무게 없이 개수만", () => {
  assert.equal(extractBundle("S 너티 사운드 시리즈", "칩(바삭)3개", NUTTY_UNITS["바삭 닭가슴살"]).qty, 3);
});

// ── 제품 제안 ──
test("제안: 너티 별칭(이름에 「너티」가 없어도) 노견 간식 → 냠 ×3", () => {
  const s = suggestListing(listing("부드러운 노견 간식 부드러운 수제 영양간식 8개입 고구마+단호박, 480g, 3개", null, { channel: "smartstore", store: "ironpet", brand: null }), ctx);
  assert.equal(s.product_key, "냠 단호박");
  assert.equal(s.bundle_qty, 3);
  assert.equal(s.sku_no, "51556448638685");
});
test("제안: 스마트스토어 에너젯바 15개입 330g, 2개 → 에너젯바 ×2", () => {
  const s = suggestListing(listing("수제간식 닭가슴살 에너젯바 15개입 330g, 2개", null, { channel: "smartstore", store: "ironpet" }), ctx);
  assert.equal(s.product_key, "에너젯바");
  assert.equal(s.bundle_qty, 2);
});
test("제안: 냠+바삭 섞음 세트는 묶음 수 없음(세트)", () => {
  const s = suggestListing(listing("[1+1] 너티 사운드 냠 바삭 세트 160+80g", "2세트 고구마/닭가슴살 240g", { option_id: "nope" }), ctx);
  assert.equal(s.bundle_qty, null);
  assert.equal(s.sku_no, null);
});
test("제안: 맛보기 세트는 네 품목 이름이 다 있어도 한 SKU", () => {
  assert.deepEqual(nuttyComponentsIn("[맛보기 샘플] 너티 4가지 구성 세트 (냠+퓨레+에너젯바+제로껌)", true), ["4종 맛보기 세트"]);
});
test("제안: 너티 표시가 없는 맛보기 샘플(파미나)은 너티 4종 세트로 붙지 않는다", () => {
  assert.deepEqual(nuttyComponentsIn("[맛보기 샘플] 파미나 N&D 캣 4종", false), []);
  const s = suggestListing(listing("[맛보기 샘플] 파미나 N&D 캣 4종", null, { channel: "smartstore", store: "ironpet", brand: "famina" }), ctx);
  assert.notEqual(s?.product_key, "4종 맛보기 세트");
});
test("제안: 게더 샘플은 고네이티브로 붙지 않는다(모델명 칸이 틀려도 이름 우선)", () => {
  const s = suggestListing(listing("게더 앤드레스 밸리 50g + 비건 프리에이커 치킨 50g", null, { channel: "smartstore", store: "ironpet", brand: null }), ctx);
  assert.ok(s, "제안이 있어야 한다");
  assert.match(s.product_key, /게더/);
});
test("제안: 개·고양이가 다르면 붙지 않고, 맛만 다른 상품(청어 ↔ 대구)도 붙지 않는다", () => {
  const cat = catalog.find((c) => c.key === "오션 캣 청어 오렌지 5kg");
  assert.equal(nameScore("파미나 N&D 오션 캣 대구 오렌지 5kg", cat) < 0.8, true);
  const dog = catalog.find((c) => c.key === "오션 독 대구&오렌지 미니알갱이 100g");
  assert.equal(nameScore("파미나 N&D 오션 캣 대구&오렌지 미니 알갱이 100g", dog), 0);
});
test("제안: 쿠팡 로켓그로스는 매칭표, 판매자배송은 같은 상품·같은 옵션명 형제의 매칭표", () => {
  const rg = { channel: "coupang", store: "A01490552", product_id: "16398441523", option_id: "96117368113", product_name: "[2박스] 너티 하루루틴 스트레스제로껌", option_name: "2개 덴탈껌 225g", brand: "너티" };
  const seller = { ...rg, option_id: "999", option_name: "덴탈껌 2개 225g" };
  const a = suggestListing(rg, ctx);
  assert.equal(a.product_key, "스트레스제로껌");
  assert.equal(a.bundle_qty, 2);
  assert.equal(a.confidence, "high");
  const b = suggestListing(seller, ctx, [rg, seller]);
  assert.equal(b.bundle_qty, 2);
  assert.equal(b.confidence, "medium");
  assert.equal(optionKey("80g 1개 닭가슴살"), optionKey("1개 닭가슴살 80g"));
});
test("제안: 판매자코드는 보조. 이름과 다른 SKU 를 가리키면 이름을 따르고 확신 낮음", () => {
  const s = suggestListing(listing("너티 하루루틴 굿모닝퓨레", "1개 연어 180g", { option_id: "no-rg", seller_code: "P00000CV" }), ctx);
  assert.equal(s.product_key, "굿모닝퓨레");
  assert.equal(s.confidence, "low");
  const byCode = suggestListing(listing("이름 없는 상품", null, { option_id: "no-rg", seller_code: "P00000CV_3", brand: null }), ctx);
  assert.equal(byCode.product_key, "스트레스제로껌");
});
test("제안: 판매 구성표보다 긴 이름 「2개입」에 잘못 붙지 않는다(옵션 45개 = 3)", () => {
  const s = suggestListing(listing("너티 하루루틴 에너젯바", "45개 닭가슴살 11g", { option_id: "no-rg" }), ctx);
  assert.equal(s.product_key, "에너젯바");
  assert.equal(s.bundle_qty, 3);
});
test("제안: 위킵 SKU 자체가 5개 묶음이면 판매처 「5개」를 곱하지 않는다", () => {
  const cat = buildCatalog([{ sku_no: "72569247249746", brand: "saip", supplier: "파미나", product_name: "[사입][파미나]퀴노아 캣 유리너리 오리 50g 5개", component: null }]);
  const s = suggestListing(listing("파미나 N&D 퀴노아 캣 유리너리 오리 크렌베리 캐모마일 50g 5개 고양이 사료", null, { channel: "smartstore", store: "ironpet", brand: null }),
    { catalog: cat, components: [], rgMap: [] });
  assert.equal(s.sku_no, "72569247249746");
  assert.equal(s.bundle_qty, 1);
  assert.equal(packedSkuFix({ product_key: "x", sku_no: "72569247249746", bundle_qty: 2, confidence: "high", basis: [] }, cat).bundle_qty, 2, "다른 수면 그대로");
});
test("제안: 아무것도 못 찾으면 null", () => {
  assert.equal(suggestListing(listing("신규 회원 4만원 웰컴 쿠폰팩!", null, { channel: "cafe24", store: "shop1", brand: null }), ctx), null);
});

// ── 적재 검사 ──
test("적재 검사: 정상 줄, option_id null → 빈 문자열, 모르는 칸은 버림", () => {
  const v = validateListingRows([{ ...row({ option_id: null, list_price: null }), hacker: "x" }]);
  assert.equal(v.ok, true);
  assert.equal(v.value[0].option_id, "");
  assert.equal(v.value[0].list_price, null);
  assert.equal("hacker" in v.value[0], false);
});
test("적재 검사: 숫자 상품번호는 문자열로", () => {
  const v = validateListingRows([row({ product_id: 16398441523, option_id: 96117368113 })]);
  assert.equal(v.value[0].product_id, "16398441523");
  assert.equal(v.value[0].option_id, "96117368113");
});
test("적재 검사: https 가 아닌 주소는 그 칸만 null", () => {
  const v = validateListingRows([row({ url: "http://x" }), row({ option_id: "2", url: "https://smartstore.naver.com/ppmi/products/1" })]);
  assert.equal(v.ok, true);
  assert.equal(v.value[0].url, null);
  assert.match(v.value[1].url, /^https:/);
});
test("적재 검사: 한 줄이라도 틀리면 전부 거절하고 사유", () => {
  const v = validateListingRows([row(), row({ sale_price: null }), row({ channel: "naver" }), row({ snap_date: "2026-02-30" }), row({ url: 5 }), row({ sale_price: -1 }), row({ on_sale: "Y" }), row({ sale_price: "9000" })], "2026-12-03");
  assert.equal(v.ok, false);
  assert.equal(v.details.length, 6, "판매가 null 은 틀린 형식이 아니라 건너뜀");
  assert.match(v.details[0], /^2번 줄: channel/);
  assert.equal(validateListingRows([]).ok, false);
  assert.equal(validateListingRows("x").ok, false);
});
test("중복 정리: 같은 기본키는 뒤 줄이 이긴다", () => {
  const d = dedupeListingRows([row({ sale_price: 1 }), row({ sale_price: 2 }), row({ option_id: "201" })]);
  assert.equal(d.duplicates, 1);
  assert.equal(d.rows.length, 2);
  assert.equal(d.rows.find((r) => r.option_id === "200").sale_price, 2);
});
test("적재 묶음: (판매처, 스토어, 날짜)별", () => {
  const g = groupForDiff([row(), row({ option_id: "2" }), row({ channel: "cafe24", store: "shop1" }), row({ snap_date: "2026-12-02" })]);
  assert.equal(g.length, 3);
});

// ── 바뀐 가격 ──
test("변경 감지: 바뀐 칸만, 새 상품·null 은 아님, dedup_key 고정", () => {
  const prev = [row({ sale_price: 9000, list_price: 10000, customer_price: null }), row({ option_id: "300", sale_price: 5000 })];
  const curr = [row({ sale_price: 8500, list_price: 10000, customer_price: 8000 }), row({ option_id: "300", sale_price: 5000, list_price: null }), row({ option_id: "new" })];
  const ch = diffSnapshots(prev, curr, "2026-12-03");
  assert.equal(ch.length, 1);
  assert.deepEqual({ field: ch[0].field, before: ch[0].before, after: ch[0].after, source: ch[0].source }, { field: "sale_price", before: 9000, after: 8500, source: "detected" });
  assert.equal(ch[0].dedup_key, "detected|2026-12-03|coupang|A01490552|100|200|sale_price");
  assert.deepEqual(diffSnapshots(prev, curr, "2026-12-03").map((c) => c.dedup_key), ch.map((c) => c.dedup_key), "같은 날 다시 적재해도 같은 키");
  assert.equal(diffSnapshots([], curr, "2026-12-03").length, 0, "첫 적재는 이력 없음");
});

// ── 표 ──
test("열별 최신 날짜: 한 판매처가 빠진 날에도 그 판매처 옛 날짜를 쓴다", () => {
  const r = latestPerColumn([row({ snap_date: "2026-12-02" }), row({ snap_date: "2026-12-03" }), row({ channel: "cafe24", store: "shop1", snap_date: "2026-12-01" })]);
  assert.equal(r.rows.length, 2);
  assert.deepEqual(r.dates, { "coupang:seller": "2026-12-03", "cafe24:shop1": "2026-12-01" });
});
test("열별 최신 날짜: 쿠팡 로켓그로스만 오늘 들어와도 판매자배송 열(어제)은 남는다", () => {
  const r = latestPerColumn([
    row({ sales_type: "seller", option_id: "s1", snap_date: "2026-12-02" }),
    row({ sales_type: "rocket_growth", option_id: "r1", snap_date: "2026-12-02" }),
    row({ sales_type: "rocket_growth", option_id: "r1", snap_date: "2026-12-03" }),
  ]);
  assert.deepEqual(r.rows.map((x) => `${x.option_id}@${x.snap_date}`).sort(), ["r1@2026-12-03", "s1@2026-12-02"]);
  assert.deepEqual(r.dates, { "coupang:seller": "2026-12-02", "coupang:rocket_growth": "2026-12-03" });
});
test("변경 감지 직전 값: 상품마다 가장 최근 줄(어제 빠진 판매자배송은 그제 값과 비교)", () => {
  const prev = latestPerListing([
    row({ sales_type: "seller", option_id: "s1", snap_date: "2026-12-01", sale_price: 9900 }),
    row({ sales_type: "rocket_growth", option_id: "r1", snap_date: "2026-12-01", sale_price: 9500 }),
    row({ sales_type: "rocket_growth", option_id: "r1", snap_date: "2026-12-02", sale_price: 9400 }),
  ]);
  const ch = diffSnapshots(prev, [row({ option_id: "s1", sale_price: 8900 }), row({ option_id: "r1", sale_price: 9400 })], "2026-12-03");
  assert.equal(ch.length, 1);
  assert.deepEqual([ch[0].option_id, ch[0].before, ch[0].after], ["s1", 9900, 8900]);
});
test("열 키·할인율·범위 밖·브랜드", () => {
  assert.equal(columnKey({ channel: "coupang", store: "A01490552", sales_type: "rocket_growth" }), "coupang:rocket_growth");
  assert.equal(columnKey({ channel: "coupang", store: "A01490552", sales_type: null }), "coupang:seller");
  assert.equal(columnKey({ channel: "cafe24", store: "shop3" }), "cafe24:shop3");
  assert.equal(discountPct(25000, 8900), 64);
  assert.equal(discountPct(null, 8900), null);
  assert.equal(discountPct(8000, 8900), null);
  assert.equal(isOutOfScope({ channel: "smartstore", store: "balancelab" }), true);
  assert.equal(brandGuess("너티"), "nutty");
});

const map = (r, product_key, bundle_qty, sku_no = null, confirmed = true) =>
  ({ channel: r.channel, store: r.store, product_id: r.product_id, option_id: r.option_id, product_key, sku_no, bundle_qty, confirmed });

test("표: 에너젯바 3개 묶음 개당가(기획 예시 5,610 ~ 9,333)와 차이 경보·마진", () => {
  const rg = row({ sales_type: "rocket_growth", product_id: "e", option_id: "rg3", sale_price: 16830 });
  const ss = row({ channel: "smartstore", store: "ironpet", sales_type: null, product_id: "s3", option_id: "", sale_price: 28000 });
  const stopped = row({ sales_type: "seller", product_id: "e", option_id: "old", sale_price: 75000, on_sale: false });
  const one = row({ channel: "cafe24", store: "shop1", sales_type: null, product_id: "c1", option_id: "", sale_price: 12500 });
  const balancelab = row({ channel: "smartstore", store: "balancelab", product_id: "b", option_id: "" });
  const shop3 = row({ channel: "cafe24", store: "shop3", sales_type: null, product_id: "c1", option_id: "", sale_price: 25000 });
  const unknown = row({ product_id: "u", option_id: "u1", product_name: "너티 하루루틴 에너젯바", option_name: "30개 닭가슴살 11g" });
  const board = buildBoard({
    rows: [rg, ss, stopped, one, balancelab, shop3, unknown],
    maps: [map(rg, "에너젯바", 3, "09474258740421"), map(ss, "에너젯바", 3, "09474258740421"), map(stopped, "에너젯바", 3, "09474258740421"), map(one, "에너젯바", 1, "09474258740421")],
    products: [{ key: "에너젯바", sku_no: "09474258740421", brand: "nutty", supplier: "너티", unit_cost: 3000 }],
    changes: [{ snap_date: "2026-12-03", channel: "coupang", store: "A01490552", product_id: "e", option_id: "rg3", field: "sale_price", before: 18900, after: 16830, source: "detected" }],
    suggest: (r) => suggestListing(r, ctx),
  });
  assert.equal(board.out_of_scope, 2, "밸런스랩과 카페24 3번 몰(안 쓰는 몰, 12-04)은 뺀다");
  assert.deepEqual(board.columns.map((c) => c.key), ["smartstore:ironpet", "coupang:seller", "coupang:rocket_growth", "cafe24:shop1"]);
  assert.ok(!board.unmatched.some((u) => u.store === "shop3"), "3번 몰은 연결 안 된 목록에도 없다");
  assert.ok(!board.groups.some((g) => g.rows.some((r) => Object.keys(r.cells).includes("cafe24:shop3"))), "3번 몰 칸이 없다");
  const empty = buildBoard({ rows: [], maps: [], products: [], changes: [], suggest: () => null });
  assert.ok(empty.columns.every((c) => c.snap_date === null) && empty.columns.length === 4, "수집 없는 열도 그린다(화면 「수집 없음」)");
  const g = board.groups[0];
  assert.equal(g.product_key, "에너젯바");
  assert.deepEqual(g.rows.map((r) => r.bundle_qty), [1, 3]);
  const three = g.rows[1];
  assert.equal(three.cells["coupang:rocket_growth"][0].unit_price, 5610);
  assert.equal(three.cells["smartstore:ironpet"][0].unit_price, 9333);
  assert.equal(three.min_unit, 5610);
  assert.equal(three.max_unit, 9333, "판매중지 75,000 은 최고값에 안 들어간다");
  assert.equal(three.alert, true);
  assert.equal(three.cells["coupang:rocket_growth"][0].flag, "low");
  assert.equal(three.cells["smartstore:ironpet"][0].flag, "high");
  assert.equal(three.cells["coupang:seller"][0].flag, null);
  assert.equal(three.bundle_cost, 9000);
  assert.equal(three.margin_min, 16830 - 9000);
  assert.equal(three.cells["coupang:rocket_growth"][0].last_change.after, 16830);
  assert.equal(three.changes.length, 1);
  assert.equal(g.rows[0].alert, false, "판매처 하나뿐이면 경보 없음");
  assert.equal(board.unmatched.length, 1);
  assert.equal(board.unmatched[0].suggested.product_key, "에너젯바");
  assert.equal(board.unmatched[0].suggested.bundle_qty, 2);
});
test("표: 확인 안 한 연결(confirmed=false)은 연결 확인 필요로, 세트 줄은 맨 아래", () => {
  const a = row({ product_id: "a" });
  const b = row({ product_id: "b" });
  const set = row({ product_id: "s", sale_price: 16900 });
  const board = buildBoard({
    rows: [a, b, set], maps: [map(a, "냠 단호박", 2), map(b, "냠 단호박", 1, null, false), map(set, "냠 단호박", null)],
    products: [], changes: [], suggest: () => null,
  });
  assert.deepEqual(board.groups[0].rows.map((r) => r.bundle_qty), [2, null]);
  assert.equal(board.groups[0].rows[1].cells["coupang:seller"][0].unit_price, null);
  assert.equal(board.unmatched.length, 1);
  assert.equal(board.unmatched[0].pending.confirmed, false);
});
test("줄 요약: 같은 판매처 칸끼리 차이는 경보 아님", () => {
  const c = (column, unit_price, on_sale = true) => ({ column, unit_price, on_sale, state: "판매 중", price_unknown: false });
  assert.equal(summarizeRow([c("x", 100), c("x", 200)]).alert, false);
  assert.equal(summarizeRow([c("x", 100), c("y", 100 * (1 + SPREAD_ALERT_PCT / 100))]).alert, true);
  assert.equal(summarizeRow([c("x", 100), c("y", 114)]).alert, false);
  assert.equal(summarizeRow([c("x", 100, false), c("y", 200)]).alert, false);
});

// ── 연결 쓰기 검사 ──
test("연결 쓰기 검사: 확인·세트·끊기, 잘못된 값", () => {
  const ok = validateMapItems({ items: [
    { channel: "coupang", store: "A01490552", product_id: 1, option_id: 2, product_key: "  에너젯바 ", sku_no: "09474258740421", bundle_qty: 3 },
    { channel: "smartstore", store: "ironpet", product_id: "9", option_id: null, product_key: "냠 바삭 세트", sku_no: null, bundle_qty: null },
    { channel: "cafe24", store: "shop1", product_id: "5", option_id: "", remove: true },
  ] });
  assert.equal(ok.ok, true);
  assert.equal(ok.value[0].product_key, "에너젯바");
  assert.equal(ok.value[0].option_id, "2");
  assert.equal(ok.value[1].bundle_qty, null);
  assert.equal(ok.value[2].remove, true);
  const bad = validateMapItems({ items: [
    { channel: "x", store: "s", product_id: "1", product_key: "a", bundle_qty: 1 },
    { channel: "coupang", store: "s", product_id: "1", option_id: "", product_key: "", bundle_qty: 1 },
    { channel: "coupang", store: "s", product_id: "2", option_id: "", product_key: "a", bundle_qty: 0 },
    { channel: "coupang", store: "s", product_id: "3", option_id: "", product_key: "a", bundle_qty: 1 },
    { channel: "coupang", store: "s", product_id: "3", option_id: "", product_key: "a", bundle_qty: 1 },
  ] });
  assert.equal(bad.ok, false);
  assert.equal(bad.details.length, 4);
  assert.equal(validateMapItems({ items: [] }).ok, false);
  assert.equal(validateMapItems(null).ok, false);
  assert.equal(listingKey({ channel: "a", store: "b", product_id: "c", option_id: "" }), "a|b|c|");
});

// ── 2차(12-03 코드 리뷰 반영) ──
const fxRows = JSON.parse(readFileSync(new URL("./fixtures/price-board-listings.json", import.meta.url), "utf8")).rows;

test("실제 수집 파일(줄인 것) 세 벌이 검사를 통과하고 판매가 없는 줄은 건너뛴다", () => {
  for (const ch of ["smartstore", "coupang", "cafe24"]) {
    const rows = fxRows[ch];
    const v = validateListingRows(rows, "2026-12-03");
    assert.equal(v.ok, true, `${ch}: ${v.ok ? "" : JSON.stringify(v.details)}`);
    const nulls = rows.filter((r) => r.sale_price === null || r.sale_price === undefined).length;
    assert.equal(v.skipped.count, nulls);
    assert.equal(v.value.length, rows.length - nulls);
  }
  assert.ok(fxRows.cafe24.some((r) => r.sale_price === null), "카페24 판매가 null 줄이 fixture 에 있어야 한다");
});
test("검사: 판매가 없는 줄만 오면 거절, 한국 오늘보다 뒤 날짜는 거절", () => {
  assert.equal(validateListingRows([row({ sale_price: null })], "2026-12-03").ok, false);
  const fut = validateListingRows([row({ snap_date: "2026-12-04" })], "2026-12-03");
  assert.equal(fut.ok, false);
  assert.match(fut.details[0], /오늘/);
  assert.equal(validateListingRows([row({ snap_date: "2026-12-03" })], "2026-12-03").ok, true);
});
test("0원 판매가: 못 읽음으로 보고 개당가·마진·비교·변경 이력에서 뺀다", () => {
  const a = row({ product_id: "z", sale_price: 0 });
  const b = row({ channel: "cafe24", store: "shop1", sales_type: null, product_id: "y", option_id: "", sale_price: 9000 });
  const board = buildBoard({ rows: [a, b], maps: [map(a, "에너젯바", 1, "s"), map(b, "에너젯바", 1, "s")],
    products: [{ key: "에너젯바", sku_no: "s", brand: "nutty", supplier: "너티", unit_cost: 3000 }], changes: [], suggest: () => null });
  const r = board.groups[0].rows[0];
  const zero = r.cells["coupang:seller"][0];
  assert.equal(zero.price_unknown, true);
  assert.equal(zero.unit_price, null);
  assert.equal(zero.margin, null);
  assert.equal(r.compare.status, "none", "0원 칸은 비교에서 빠져 판매처 1곳만 남음");
  assert.equal(r.margin_min, 6000);
  assert.equal(diffSnapshots([row({ sale_price: 9000 })], [row({ sale_price: 0 })], "2026-12-03").length, 0);
  assert.equal(diffSnapshots([row({ list_price: 0 })], [row({ list_price: 12000 })], "2026-12-03").length, 0);
});
test("열 읽은 날: 한국 오늘 기준 하루 넘게 지나면 경고(모든 열이 같이 멈춰도)", () => {
  assert.equal(isStaleColumn("2026-12-03", "2026-12-03"), false);
  assert.equal(isStaleColumn("2026-12-02", "2026-12-03"), false);
  assert.equal(isStaleColumn("2026-12-01", "2026-12-03"), true);
  assert.equal(isStaleColumn(null, "2026-12-03"), true);
});
test("차이 경보와 칸 색은 같은 기준(반올림 전, 15% 이상)", () => {
  const c = (column, unit_price) => ({ column, unit_price, on_sale: true, state: "판매 중", price_unknown: false });
  const hi = c("y", 1150);
  const s = summarizeRow([c("x", 1000), hi]);
  assert.equal(s.alert, true);
  assert.equal(s.flags.get(hi), "high");
  const s2 = summarizeRow([c("x", 1000), c("y", 1149)]);
  assert.equal(s2.alert, false);
  assert.equal(s2.flags.size, 0);
});
test("사입 제안: 위킵 이름 낱말이 빠지면(맛만 다름) 확신 낮음", () => {
  const cat = buildCatalog([{ sku_no: "1", brand: "saip", supplier: "파미나", product_name: "[사입][파미나]펌킨 독 돼지고기 사과 석류 미니 알갱이 2.5kg", component: null }]);
  const s = suggestListing(listing("파미나 N&D 펌킨 독 연어 사과 석류 미니 알갱이 2.5kg", null, { channel: "smartstore", store: "ironpet", brand: "famina" }), { catalog: cat, components: [], rgMap: [] });
  assert.ok(s, "0.8 이상이라 제안은 나온다");
  assert.equal(s.confidence, "low");
});
test("사입 제안: 위킵 SKU 가 「5개」 묶음인데 판매처 이름에 5개가 없으면(단품) 확신 낮음", () => {
  const cat = buildCatalog([{ sku_no: "72569247249746", brand: "saip", supplier: "파미나", product_name: "[사입][파미나]퀴노아 캣 유리너리 오리 50g 5개", component: null }]);
  const s = suggestListing(listing("파미나 N&D 퀴노아 캣 유리너리 오리 50g", null, { channel: "smartstore", store: "ironpet", brand: "famina" }), { catalog: cat, components: [], rgMap: [] });
  assert.equal(s.sku_no, "72569247249746");
  assert.equal(s.confidence, "low");
  assert.ok(s.basis.some((b) => /5개 묶음/.test(b)));
});
test("섞음 세트: 판매처가 달라도 같은 구성이면 같은 이름, 구성이 다르면 다른 이름, 선물세트는 구성이 같아도 따로", () => {
  const cafe = suggestListing(listing("S 너티 사운드 시리즈", "양갱(냠) + 칩(바삭)", { channel: "cafe24", store: "shop1", option_id: "a" }), ctx);
  const rg = fx.coupang_rg_sku_map.reduce((m, r) => (m.set(r.vendor_item_id, [...(m.get(r.vendor_item_id) ?? []), r]), m), new Map());
  const setVid = [...rg].find(([, rs]) => rs.length > 1)?.[0];
  const coupang = suggestListing(listing("[1+1] 너티 사운드 냠 바삭 세트 160+80g", "1세트 고구마/닭가슴살 240g", { option_id: String(setVid) }), ctx);
  assert.equal(cafe.bundle_qty, null);
  assert.equal(cafe.product_key, coupang.product_key);
  const two = suggestListing(listing("S 너티 사운드 시리즈", "양갱(냠)2개 + 칩(바삭)2개", { channel: "cafe24", store: "shop1", option_id: "b" }), ctx);
  assert.notEqual(two.product_key, cafe.product_key);
  assert.deepEqual(nuttySetParts("[1+1] 냠 바삭 세트", "2세트 고구마/닭가슴살").parts.map((p) => p.qty), [2, 2]);
  const xmas = suggestListing(listing("너티 크리스마스 선물세트", "단일상품", { option_id: "c" }), ctx);
  const lunar = suggestListing(listing("너티 강아지 설날 선물세트", null, { option_id: "d" }), ctx);
  assert.notEqual(xmas.product_key, lunar.product_key);
  assert.equal(setKey([{ component: "x", qty: 1 }, { component: "y", qty: 2 }], []), "세트 x×1 + y×2");
});
test("브랜드 탭: 세트는 구성 품목 브랜드, 수집기 brand 글자·상품명으로 사입 공급처", () => {
  assert.equal(productTab("세트 냠 단호박×1 + 바삭 닭가슴살×1", catalog, fx.product_components)?.brand, "nutty");
  assert.deepEqual(tabFromText("Farmina(Italy)", "파미나 N&D 오션 캣"), { brand: "saip", supplier: "파미나" });
  assert.deepEqual(tabFromText("famina", null), { brand: "saip", supplier: "파미나" });
  assert.deepEqual(tabFromText("Farmina(Italy)", "파미나 벳라이프 처방식 독 레날 2kg")?.supplier, "파미나", "brand 글자가 먼저");
  assert.deepEqual(tabFromText(null, "파미나 벳라이프 처방식 독 레날 2kg")?.supplier, "벳라이프");
  assert.deepEqual(tabFromText("닥터레이", null), { brand: "saip", supplier: "레이앤이본" });
  assert.equal(tabFromText(null, "신규 회원 웰컴 쿠폰팩"), null);
  const board = buildBoard({ rows: [row({ product_id: "q", brand: "오리젠", product_name: "오리젠 독 퍼피 2kg" })], maps: [], products: [], changes: [],
    suggest: () => null, listingTab: (r) => tabFromText(r.brand, r.product_name) });
  assert.deepEqual(board.unmatched[0].tab, { brand: "saip", supplier: "오리젠" });
});
test("위킵 이름이 같은 SKU 도 합치지 않는다(고네이티브 40g 4종)", () => {
  const four = catalog.filter((c) => /40g/.test(c.names.join(" ")) && c.supplier === "고네이티브");
  assert.equal(four.length, 4);
  assert.equal(new Set(four.map((c) => c.key)).size, 4);
});

// ── 적재 흐름(가짜 DB) ──
function fakePort() {
  const listings = new Map();
  const changes = new Map();
  const calls = [];
  return {
    listings, changes, calls,
    port: {
      previousRows: async (channel, store, since, before) => [...listings.values()].filter((r) => r.channel === channel && r.store === store && r.snap_date >= since && r.snap_date < before),
      upsertListings: async (rows) => { calls.push(["listings", rows[0]?.snap_date]); for (const r of rows) listings.set(`${r.snap_date}|${listingKey(r)}`, r); },
      deleteChangeKeys: async (keys) => { for (const k of keys) changes.delete(k); },
      upsertChanges: async (rows) => { for (const r of rows) changes.set(r.dedup_key, r); },
    },
  };
}
test("적재 흐름: 여러 날짜는 날짜순, 앞 날짜가 뒤 날짜의 직전 값", async () => {
  const f = fakePort();
  const res = await runListingIngest(f.port, [row({ snap_date: "2026-12-03", sale_price: 8000 }), row({ snap_date: "2026-12-02", sale_price: 9000 })], "t");
  assert.deepEqual(f.calls.map((c) => c[1]), ["2026-12-02", "2026-12-03"]);
  assert.equal(res.changes, 1);
  assert.equal([...f.changes.values()][0].before, 9000);
});
test("적재 흐름: 같은 날 고친 값으로 다시 보내면 옛 이력을 지우고 새로 쓴다", async () => {
  const f = fakePort();
  await runListingIngest(f.port, [row({ snap_date: "2026-12-02", sale_price: 9000 })], "t");
  await runListingIngest(f.port, [row({ snap_date: "2026-12-03", sale_price: 8000 })], "t");
  assert.equal(f.changes.size, 1);
  await runListingIngest(f.port, [row({ snap_date: "2026-12-03", sale_price: 9000 })], "t");
  assert.equal(f.changes.size, 0, "값이 원래대로면 이력이 사라진다");
  await runListingIngest(f.port, [row({ snap_date: "2026-12-03", sale_price: 7000 })], "t");
  assert.equal([...f.changes.values()][0].after, 7000);
  assert.equal(f.changes.size, 1);
});
test("적재 흐름: 쿠팡 판매자배송·로켓그로스를 따로 보내도 서로의 이력을 지우지 않는다", async () => {
  const f = fakePort();
  const seller = (p) => row({ sales_type: "seller", option_id: "s", sale_price: p });
  const rg = (p) => row({ sales_type: "rocket_growth", option_id: "r", sale_price: p });
  await runListingIngest(f.port, [{ ...seller(9000), snap_date: "2026-12-02" }, { ...rg(9000), snap_date: "2026-12-02" }], "t");
  await runListingIngest(f.port, [seller(8000)], "t");
  await runListingIngest(f.port, [rg(8500)], "t");
  assert.equal(f.changes.size, 2);
});
test("적재 흐름: 단계 실패는 단계 이름과 함께 던진다", async () => {
  const f = fakePort();
  f.port.upsertListings = async () => { throw { code: "XX", message: "boom" }; };
  await assert.rejects(runListingIngest(f.port, [row()], "t"), (e) => e.step === "가격 저장");
});

// ── 3차(12-03 화면 리뷰 반영) ──
const cc = (column, unit_price, over = {}) => ({ column, unit_price, on_sale: true, state: "판매 중", price_unknown: false, item_winner: null, ...over });
test("비교는 판매처마다 대표값 하나: 같은 판매처 옵션끼리는 색·경보 없음", () => {
  const a1 = cc("x", 100);
  const a2 = cc("x", 200);
  const b = cc("y", 130);
  const s = summarizeRow([a1, a2, b]);
  assert.equal(s.alert, true);
  assert.equal(s.flags.get(a1), "low");
  assert.equal(s.flags.get(b), "high");
  assert.equal(s.flags.has(a2), false, "같은 판매처의 비싼 옵션은 색 없음");
  assert.equal(s.reps.has(a2), false);
  assert.deepEqual([s.compare.cheap_column, s.compare.dear_column, s.compare.diff_won], ["x", "y", 30]);
});
test("비교 대상 없음: 판매 중 판매처가 1곳이면 0% 가 아니라 none, 같으면 same", () => {
  const one = summarizeRow([cc("x", 100), cc("x", 150)]);
  assert.equal(one.compare.status, "none");
  assert.equal(one.spread, null);
  assert.equal(summarizeRow([cc("x", 100), cc("y", 100)]).compare.status, "same");
});
test("쿠팡 로켓그로스 대표값은 위너 우선", () => {
  const cheapLoser = cc("coupang:rocket_growth", 90, { item_winner: false });
  const winner = cc("coupang:rocket_growth", 100, { item_winner: true });
  assert.equal(columnRep([cheapLoser, winner]), winner);
  assert.equal(columnRep([cc("x", 90, { on_sale: false }), cc("x", 100)]).unit_price, 100);
});
test("판매 상태 넷으로 묶기", () => {
  assert.equal(saleState({ status: "승인완료/판매꺼짐/재고0", on_sale: false, stock: 0 }), "품절");
  assert.equal(saleState({ status: "SUSPENSION", on_sale: false, stock: 5 }), "판매 중지");
  assert.equal(saleState({ status: "진열F/판매F", on_sale: false, stock: null }), "판매 중지");
  assert.equal(saleState({ status: "승인반려", on_sale: false, stock: null }), "승인 반려");
  assert.equal(saleState({ status: "SALE", on_sale: true, stock: 3 }), "판매 중");
  assert.equal(saleState({ status: "OUTOFSTOCK", on_sale: true, stock: 0 }), "품절");
});
test("제품 순서: 경보(차이 큰 순) → 판매 중 → 판매 중인 칸 없음", () => {
  const mk = (pid, key, price, column = {}) => row({ product_id: pid, ...column, sale_price: price });
  const rows = [
    mk("a1", "A", 1000), mk("a2", "A", 1200, { channel: "cafe24", store: "shop1", sales_type: null }),
    mk("b1", "B", 1000), mk("b2", "B", 1500, { channel: "cafe24", store: "shop1", sales_type: null }),
    mk("c1", "C", 1000),
    mk("d1", "D", 1000, { on_sale: false }),
  ];
  const keys = { a1: "A", a2: "A", b1: "B", b2: "B", c1: "C", d1: "D" };
  const board = buildBoard({ rows, maps: rows.map((r) => map(r, keys[r.product_id], 1)), products: [], changes: [], suggest: () => null });
  assert.deepEqual(board.groups.map((g) => g.product_key), ["B", "A", "C", "D"]);
  assert.equal(board.groups[0].top_bundle, 1);
  assert.equal(board.groups[3].live, false);
});
test("제안: 한 구성 품목 이름에 위킵 SKU 가 여럿(고네이티브 40g 4종)이면 단일 품목으로 붙이지 않는다", () => {
  const s = suggestListing(listing("[맛보기샘플] 고네이티브독 연어 치킨 오리 청어 40g 4종", null, { channel: "smartstore", store: "ironpet", brand: "고네이티브" }), ctx);
  assert.equal(s.sku_no, null);
  assert.equal(s.bundle_qty, null);
  assert.equal(s.confidence, "low");
});

// ── 4차(실제 카탈로그 모의 반영) ──
test("이벤트·샘플가: 이름(100원딜·샘플·이벤트…)이나 다른 판매처의 10% 미만이면 대표값·경보·마진에서 뺀다", () => {
  const deal = row({ channel: "cafe24", store: "shop1", sales_type: null, product_id: "d", option_id: "", product_name: "[100원딜⏰] 너티 굿모닝 퓨레", sale_price: 100 });
  const ss = row({ channel: "smartstore", store: "ironpet", sales_type: null, product_id: "s", option_id: "", sale_price: 6900 });
  const cp = row({ product_id: "c", sale_price: 5900 });
  const cheapNoName = row({ channel: "cafe24", store: "shop2", sales_type: null, product_id: "x", option_id: "", product_name: "너티 굿모닝퓨레", sale_price: 500 });
  const board = buildBoard({ rows: [deal, ss, cp, cheapNoName], maps: [deal, ss, cp, cheapNoName].map((r) => map(r, "굿모닝퓨레", 1, "g")),
    products: [{ key: "굿모닝퓨레", sku_no: "g", brand: "nutty", supplier: "너티", unit_cost: 3000 }], changes: [], suggest: () => null });
  const r = board.groups[0].rows[0];
  assert.equal(r.cells["cafe24:shop1"][0].promo, true);
  assert.equal(r.cells["cafe24:shop2"][0].promo, true, "다른 판매처 최고 6,900 의 10% 미만");
  assert.equal(r.cells["cafe24:shop1"][0].margin, null);
  assert.deepEqual([r.compare.cheap_column, r.compare.dear_column], ["coupang:seller", "smartstore:ironpet"]);
  assert.equal(r.margin_min, 5900 - 3000, "마진은 대표값 최저 판매가 기준");
  assert.equal(isPromoName("나우 독 프레쉬 굿 그레이비 스몰 (샘플) 40g"), true);
  assert.equal(isPromoName("너티 하루루틴 에너젯바"), false);
  const lowList = markPromo([{ column: "x", product_name: "a", option_name: null, list_price: 25000, sale_price: 100, unit_price: 100, on_sale: true, price_unknown: false }]);
  assert.equal(lowList[0].promo, true, "정상가의 10% 미만");
});
test("진짜 차이(너티몰 정가 25,000 vs 쿠팡 8,900)는 이벤트가 아니라 그대로 경보", () => {
  const a = row({ channel: "cafe24", store: "shop2", sales_type: null, product_id: "n", option_id: "", sale_price: 25000, list_price: 25000 });
  const b = row({ product_id: "c", sale_price: 8900, list_price: 25000 });
  const board = buildBoard({ rows: [a, b], maps: [map(a, "에너젯바", 1), map(b, "에너젯바", 1)], products: [], changes: [], suggest: () => null });
  const r = board.groups[0].rows[0];
  assert.equal(r.alert, true);
  assert.equal(r.compare.diff_pct, 180.9);
});
test("제안: 이벤트·샘플 상품은 확신 낮음", () => {
  const s = suggestListing(listing("[100원딜⏰] 너티 굿모닝 퓨레", null, { channel: "cafe24", store: "shop1", option_id: "e" }), ctx);
  assert.equal(s.product_key, "굿모닝퓨레");
  assert.equal(s.confidence, "low");
  assert.ok(s.basis.some((b) => /이벤트·샘플/.test(b)));
});
test("결론 문장 조사: 받침이면 이, 아니면 가", () => {
  assert.equal(josaIGa("카페24 아이언펫몰"), "이");
  assert.equal(josaIGa("쿠팡 판매자배송"), "이");
  assert.equal(josaIGa("쿠팡 로켓그로스"), "가");
  assert.equal(josaIGa("스마트스토어"), "가");
  assert.equal(josaIGa("ABC"), "가");
  const label = (k) => ({ a: "카페24 너티몰", b: "쿠팡 로켓그로스" })[k];
  const compare = { status: "diff", columns: 2, cheap_column: "b", dear_column: "a", cheap_unit: 8900, dear_unit: 25000, diff_won: 16100, diff_pct: 180.9 };
  assert.equal(rowSentence({ bundle_qty: 1, compare }, label), "×1 카페24 너티몰이 쿠팡 로켓그로스보다 개당 16,100원(180.9%) 비쌈");
  assert.equal(rowSentence({ bundle_qty: 1, compare: { ...compare, dear_column: "b", cheap_column: "a" } }, label).startsWith("×1 쿠팡 로켓그로스가"), true);
});

// ── 5차(2차 코드 리뷰) ──
test("대표값은 화면 상태가 「판매 중」인 칸만(판매 중이지만 재고 0 = 품절은 빠짐)", () => {
  const soldOut = cc("x", 90, { state: "품절" });
  const ok = cc("x", 100);
  assert.equal(columnRep([soldOut, ok]), ok);
  const a = row({ product_id: "a", sale_price: 1000, stock: 0 });
  const b = row({ channel: "cafe24", store: "shop1", sales_type: null, product_id: "b", option_id: "", sale_price: 2000, stock: 5 });
  const board = buildBoard({ rows: [a, b], maps: [map(a, "P", 1), map(b, "P", 1)], products: [], changes: [], suggest: () => null });
  assert.equal(board.groups[0].rows[0].compare.status, "none", "품절 칸이 빠져 판매처 1곳");
  assert.equal(board.groups[0].rows[0].alert, false);
});
test("이름 낱말만(맛보기)으로는 비교에서 빼지 않고 표시만, 「N원딜」·10% 미만은 뺀다", () => {
  const base = { column: "x", option_name: null, list_price: null, on_sale: true, state: "판매 중", price_unknown: false };
  const [taste, other] = markPromo([
    { ...base, product_name: "[맛보기 샘플] 너티 4가지 구성 세트", sale_price: 9900, unit_price: 9900 },
    { ...base, column: "y", product_name: "너티 4종", sale_price: 9900, unit_price: 9900 },
  ]);
  assert.equal(taste.promo ?? false, false);
  assert.equal(taste.promo_hint, true);
  assert.equal(other.promo_hint ?? false, false);
  const [deal] = markPromo([{ ...base, product_name: "[100원딜⏰] 너티 굿모닝 퓨레", sale_price: 100, unit_price: 100 }]);
  assert.equal(deal.promo, true, "가격이 이름에 박힘");
  const [cheapTaste] = markPromo([
    { ...base, product_name: "[맛보기 샘플] 너티 세트", sale_price: 100, unit_price: 100 },
    { ...base, column: "y", product_name: "너티 세트", sale_price: 9900, unit_price: 9900 },
  ]);
  assert.equal(cheapTaste.promo, true, "이름 낱말 + 10% 미만");
});
test("최저가 동률이면 둘 다 파랑", () => {
  const a = cc("x", 100);
  const b = cc("y", 100);
  const c = cc("z", 200);
  const s = summarizeRow([a, b, c]);
  assert.equal(s.flags.get(a), "low");
  assert.equal(s.flags.get(b), "low");
  assert.equal(s.flags.get(c), "high");
});
test("열 안 정렬: 0원·가격 모름 칸은 맨 뒤", () => {
  const zero = row({ product_id: "z", sale_price: 0 });
  const normal = row({ product_id: "n", sale_price: 5000 });
  const board = buildBoard({ rows: [zero, normal], maps: [map(zero, "P", 1), map(normal, "P", 1)], products: [], changes: [], suggest: () => null });
  assert.deepEqual(board.groups[0].rows[0].cells["coupang:seller"].map((c) => c.sale_price), [5000, 0]);
});
test("직전 수집에 있던 상품이 최신에 안 들어온 수(열마다)", () => {
  const d = droppedSincePrevious([
    row({ snap_date: "2026-12-02", option_id: "1" }), row({ snap_date: "2026-12-02", option_id: "2" }), row({ snap_date: "2026-12-03", option_id: "1" }),
    row({ sales_type: "rocket_growth", snap_date: "2026-12-03", option_id: "9" }),
  ]);
  assert.deepEqual(d, { "coupang:seller": { date: "2026-12-03", prev_date: "2026-12-02", missing: 1 } });
});

test("머리줄: 모든 줄이 비교 대상 없음이면 「한 곳에서만 판매」", () => {
  const none = { compare: { status: "none" } };
  assert.equal(quietHeadline({ rows: [none, none] }), "한 곳에서만 판매(비교 대상 없음)");
  assert.equal(quietHeadline({ rows: [none, { compare: { status: "diff" } }] }), "판매처 차이 없음");
});

test("범위 밖 스토어(카페24 3번 몰·밸런스랩)는 수집 누락 경고와 연결 쓰기에서도 빠진다(12-04 리뷰)", () => {
  const r = (store, channel, snap_date, product_id) => ({ channel, store, sales_type: null, product_id, option_id: "", snap_date });
  const all = [r("shop3", "cafe24", "2026-12-03", "a"), r("shop3", "cafe24", "2026-12-03", "b"), r("shop3", "cafe24", "2026-12-04", "a"),
    r("shop1", "cafe24", "2026-12-03", "a"), r("shop1", "cafe24", "2026-12-04", "a")];
  assert.ok("cafe24:shop3" in droppedSincePrevious(all), "거르기 전에는 잡힌다(재현)");
  assert.deepEqual(Object.keys(droppedSincePrevious(inScopeRows(all))), []);
  assert.deepEqual(Object.keys(latestPerColumn(inScopeRows(all)).dates), ["cafe24:shop1"]);
  const v = validateMapItems({ items: [{ channel: "cafe24", store: "shop3", product_id: "72", option_id: "", product_key: "에너젯바", bundle_qty: 1 }] });
  assert.equal(v.ok, false);
});

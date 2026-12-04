// npm test. 「가격」 보기 위킵 매칭관리 자동 연결(src/lib/price-board-wekeep.ts + price-board-core.ts buildBoard 의 auto·unlinked).
// 실측 고정 입력: fixtures/price-board-wekeep-2026-12-04.json (12-04 위킵 매칭 692줄·수량, 같은 날 가격 스냅샷 407줄, 위킵 재고 SKU 전체)
//                fixtures/price-board-catalog.json (12-03 DB 일부: 위킵 매칭표 40 SKU·판매 구성표·쿠팡 RG 매칭표)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildBoard, isOutOfScope, listingKey } from "../../src/lib/price-board-core.ts";
import { buildCatalog } from "../../src/lib/price-board-match.ts";
import {
  buildWekeepIndex, matchWekeep, productOptionCounts, validateWekeepMapRows, wekeepChannel, wekeepFreshness,
} from "../../src/lib/price-board-wekeep.ts";

const fx = JSON.parse(readFileSync(new URL("./fixtures/price-board-wekeep-2026-12-04.json", import.meta.url), "utf8"));
const cat = JSON.parse(readFileSync(new URL("./fixtures/price-board-catalog.json", import.meta.url), "utf8"));

const catalog = buildCatalog([
  { sku_no: "S1", product_name: "너티 하루루틴 에너젯바", brand: "nutty", supplier: "너티" },
  { sku_no: "S2", product_name: "너티사운드_냠", brand: "nutty", supplier: "너티" },
  { sku_no: "S3", product_name: "너티 사운드 바삭", brand: "nutty", supplier: "너티" },
  { sku_no: "S9", product_name: "판정 제외", exclude: true },
]);
const wk = (over = {}) => ({
  mapping_no: "M1", sale_channel_name: "피피엠아이(쿠팡)", channel_product_no: "100", channel_product_name: "[3박스] 너티 하루루틴 에너젯바",
  channel_option_name: "165g 3개 닭가슴살", wekeep_product_name: "너티 하루루틴 에너젯바", skus: [{ sku_no: "S1", qty: 3 }], qty_ok: true, ...over,
});
const listing = (over = {}) => ({
  snap_date: "2026-12-04", channel: "coupang", store: "A01490552", sales_type: "seller", product_id: "100", option_id: "900",
  product_name: "[3박스] 너티 하루루틴 에너젯바", option_name: "닭가슴살 165g 3개", list_price: null, sale_price: 30000, customer_price: null,
  discount_note: null, status: "SALE", on_sale: true, bundle_qty: null, stock: 5, item_winner: null, auto_pricing: null, seller_code: null,
  barcode: null, url: null, brand: "너티", ...over,
});
const ctxOf = (rows, over = {}) => ({ index: buildWekeepIndex(rows), catalog, components: [], rgMap: [], ...over });

test("판매처 이름 → 판매처(B2C 묶음은 any, 모르는 판매처는 쓰지 않음)", () => {
  assert.equal(wekeepChannel("피피엠아이(스토어팜)"), "smartstore");
  assert.equal(wekeepChannel("피피엠아이(카페24_매일배송)"), "cafe24");
  assert.equal(wekeepChannel("피피엠아이(사입형B2C)"), "any");
  assert.equal(wekeepChannel("피피엠아이(B2C)"), "any");
  assert.equal(wekeepChannel("다른곳"), null);
});

test("쿠팡 번호 + 옵션명(낱말 순서 무시) 일치 → 자동 연결, 수량은 위킵 값", () => {
  const m = matchWekeep(listing(), ctxOf([wk()]));
  assert.equal(m.kind, "auto");
  assert.equal(m.link.sku_no, "S1");
  assert.equal(m.link.bundle_qty, 3);
  assert.match(m.link.basis.join(" "), /M1/);
});

test("쿠팡 옵션명이 다르면 번호만으로는 자동 연결 안 함. 그 상품 옵션이 하나뿐이면 제안(묶음 표시가 같으면 확신 높음)", () => {
  const l = listing({ option_name: "24개 닭가슴살 11g" });
  assert.equal(matchWekeep(l, ctxOf([wk()])), null);
  const one = productOptionCounts([l]);
  const s1 = matchWekeep(l, ctxOf([wk()], { optionCount: one }));
  assert.equal(s1.kind, "suggest");
  assert.equal(s1.suggestion.confidence, "high", "제목 [3박스] = 위킵 3");
  assert.equal(s1.suggestion.bundle_qty, 3);
  const renamed = listing({ product_name: "너티 하루루틴 에너젯바", option_name: "1개 닭가슴살" });
  assert.equal(matchWekeep(renamed, ctxOf([wk()], { optionCount: productOptionCounts([renamed]) })).suggestion.confidence, "low", "묶음 표시 1 ≠ 위킵 3 이면 확신 낮음");
  const two = productOptionCounts([l, listing({ option_id: "901", option_name: "다른 옵션" })]);
  assert.equal(matchWekeep(l, ctxOf([wk()], { optionCount: two })), null);
});

test("이름 일치(번호 없음): 같은 판매처 이름+옵션, 공백 무시", () => {
  const m = matchWekeep(listing({ product_id: "999" }), ctxOf([wk({ channel_product_no: null, channel_product_name: " [3박스]  너티 하루루틴 에너젯바", channel_option_name: "165g 3개 닭가슴살" })]));
  assert.equal(m, null, "옵션명 낱말 순서가 다르면 이름 층에서는 안 맞는다(정확 일치만)");
  const m2 = matchWekeep(listing({ product_id: "999", option_name: "165g 3개 닭가슴살" }), ctxOf([wk({ channel_product_no: null, channel_product_name: " [3박스]  너티 하루루틴 에너젯바" })]));
  assert.equal(m2.kind, "auto");
});

test("사입형B2C 이름은 「상품명 / 옵션」 한 칸 형태도 정확 일치일 때만", () => {
  const row = wk({ sale_channel_name: "피피엠아이(사입형B2C)", channel_product_no: null, channel_product_name: "너티 에너지스틱 15p / 2개 닭가슴살 165g", channel_option_name: "", skus: [{ sku_no: "S1", qty: 2 }] });
  const l = listing({ channel: "smartstore", store: "ironpet", product_id: "5", option_id: "", product_name: "너티 에너지스틱 15p", option_name: "2개 닭가슴살 165g" });
  assert.equal(matchWekeep(l, ctxOf([row])).link.bundle_qty, 2);
  assert.equal(matchWekeep({ ...l, product_name: "너티 에너지스틱 15개" }, ctxOf([row])), null, "비슷한 이름은 자동 연결 안 함");
});

test("스마트스토어: url 의 채널상품번호로 맞추고, 그 번호 매칭이 옵션별로 갈리면 제안", () => {
  const l = listing({ channel: "smartstore", store: "ironpet", product_id: "111", option_id: "", option_name: "", url: "https://smartstore.naver.com/ppmi/products/222" });
  const a = wk({ sale_channel_name: "피피엠아이(스토어팜)", channel_product_no: "222", channel_option_name: "구성: 냠1개", skus: [{ sku_no: "S2", qty: 1 }] });
  const b = wk({ mapping_no: "M2", sale_channel_name: "피피엠아이(스토어팜)", channel_product_no: "222", channel_option_name: "구성: 냠2개", skus: [{ sku_no: "S2", qty: 2 }] });
  assert.equal(matchWekeep(l, ctxOf([{ ...a, channel_option_name: "" }])).kind, "auto");
  assert.equal(matchWekeep(l, ctxOf([a])).kind, "suggest", "상품 단위 줄에 옵션 단위 위킵 매칭 하나를 붙이지 않음");
  const s = matchWekeep(l, ctxOf([a, b]));
  assert.equal(s.kind, "suggest");
  assert.match(s.suggestion.basis.join(" "), /서로 다름/);
});

test("카페24: P코드 + 옵션, 같은 번호에 예전 이름([1+1] 수량 2)이 섞이면 지금 이름으로 좁힌다", () => {
  const l = listing({ channel: "cafe24", store: "shop1", product_id: "50", option_id: "P00000CU000A", product_name: "너티 하루루틴 에너젯바", option_name: "" });
  const old = wk({ mapping_no: "A", sale_channel_name: "피피엠아이(카페24_매일배송)", channel_product_no: "P00000CU", channel_product_name: "[1+1] 너티 하루루틴 에너젯바", channel_option_name: "", skus: [{ sku_no: "S1", qty: 2 }] });
  const now = wk({ mapping_no: "B", sale_channel_name: "피피엠아이(카페24_매일배송)", channel_product_no: "P00000CU", channel_product_name: "너티 하루루틴 에너젯바", channel_option_name: "", skus: [{ sku_no: "S1", qty: 1 }] });
  const m = matchWekeep(l, ctxOf([old, now]));
  assert.equal(m.kind, "auto");
  assert.equal(m.link.bundle_qty, 1);
});

test("여러 SKU 는 세트(묶음 수 null), 수량 반영", () => {
  const m = matchWekeep(listing(), ctxOf([wk({ skus: [{ sku_no: "S2", qty: 2 }, { sku_no: "S3", qty: 1 }] })]));
  assert.equal(m.kind, "auto");
  assert.equal(m.link.sku_no, null);
  assert.equal(m.link.bundle_qty, null);
  assert.match(m.link.product_key, /×2/);
});

test("수량 모름·카탈로그에 없는 SKU·제외 SKU·쿠팡 RG 매칭표와 다름은 제안(자동 연결 아님)", () => {
  assert.equal(matchWekeep(listing(), ctxOf([wk({ qty_ok: false, skus: [{ sku_no: "S1", qty: null }] })])).kind, "suggest");
  const nocat = matchWekeep(listing(), ctxOf([wk({ skus: [{ sku_no: "X404", qty: 1 }] })]));
  assert.equal(nocat.kind, "suggest");
  assert.equal(nocat.suggestion.sku_no, null);
  assert.equal(matchWekeep(listing(), ctxOf([wk({ skus: [{ sku_no: "S9", qty: 1 }] })])).kind, "suggest");
  const rg = matchWekeep(listing(), ctxOf([wk()], { rgMap: [{ vendor_item_id: "900", sku_no: "S1", qty: 2 }] }));
  assert.equal(rg.kind, "suggest");
  assert.equal(matchWekeep(listing(), ctxOf([wk()], { rgMap: [{ vendor_item_id: "900", sku_no: "S1", qty: 3 }] })).kind, "auto", "같으면 자동");
});

// ── 표 만들기: 사람 확인 > 끊기 > 위킵 자동 ──
const products = catalog.map((c) => ({ key: c.key, sku_no: c.sku_no, brand: c.brand, supplier: c.supplier, unit_cost: null }));
const board = (over) => {
  const ctx = ctxOf([wk()]);
  return buildBoard({ rows: [listing()], maps: [], products, changes: [], suggest: () => null,
    auto: (r) => { const m = matchWekeep(r, ctx); return m?.kind === "auto" ? m.link : null; }, ...over });
};
test("자동 연결 줄은 「연결 확인 필요」에서 빠지고 비교 표에 들어가며 칸에 위킵 표시", () => {
  const b = board({});
  assert.equal(b.unmatched.length, 0);
  const cell = b.groups[0].rows[0].cells["coupang:seller"][0];
  assert.equal(b.groups[0].rows[0].bundle_qty, 3);
  assert.equal(cell.auto.source, "wekeep");
  assert.equal(cell.unit_price, 10000);
});
test("사람이 확인한 listing_map 이 이긴다(위킵 표시 없음)", () => {
  const l = listing();
  const b = board({ maps: [{ channel: l.channel, store: l.store, product_id: l.product_id, option_id: l.option_id, product_key: catalog[0].key, sku_no: "S1", bundle_qty: 2, confirmed: true }] });
  assert.equal(b.groups[0].rows[0].bundle_qty, 2);
  assert.equal(b.groups[0].rows[0].cells["coupang:seller"][0].auto, null);
});
test("끊은 줄은 자동 연결이 되살리지 않는다", () => {
  const b = board({ unlinked: new Set([listingKey(listing())]) });
  assert.equal(b.groups.length, 0);
  assert.equal(b.unmatched.length, 1);
});

test("스냅샷 날짜: 없음·3일 넘음(알림만)·7일 넘음(자동 연결 끔)", () => {
  assert.equal(wekeepFreshness(null, "2026-12-04", 0).state, "none");
  assert.deepEqual(wekeepFreshness("2026-12-01", "2026-12-04", 5), { state: "ok", autoOff: null });
  assert.equal(wekeepFreshness("2026-11-30", "2026-12-04", 5).state, "stale");
  assert.equal(wekeepFreshness("2026-11-30", "2026-12-04", 5).autoOff, null);
  const off = wekeepFreshness("2026-11-26", "2026-12-04", 5);
  assert.equal(off.state, "off");
  const m = matchWekeep(listing(), ctxOf([wk()], { autoOff: off.autoOff }));
  assert.equal(m.kind, "suggest", "7일 넘으면 맞는 줄도 제안");
  assert.equal(m.suggestion.bundle_qty, 3);
});

test("적재 검사: 한 날짜, mapping_no 중복·미래 날짜·수량 형식 거절", () => {
  const r = { snap_date: "2026-12-04", mapping_no: "M1", sale_channel_name: "피피엠아이(쿠팡)", channel_product_no: "1", channel_product_name: " a",
    channel_option_name: "", skus: [{ sku_no: "S1", qty: 3 }], qty_ok: true, nsid_yn: false, read_at: null };
  const ok = validateWekeepMapRows([r, { ...r, mapping_no: "M2", skus: [{ sku_no: "S1", qty: null }], qty_ok: false }], "2026-12-04");
  assert.equal(ok.ok, true);
  assert.equal(ok.value[0].channel_product_name, " a", "이름 공백 보존");
  assert.equal(validateWekeepMapRows([r, r], "2026-12-04").ok, false);
  assert.equal(validateWekeepMapRows([r], "2026-12-03").ok, false);
  assert.equal(validateWekeepMapRows([{ ...r, skus: [{ sku_no: "S1", qty: 0 }] }], "2026-12-04").ok, false);
  assert.equal(validateWekeepMapRows([r, { ...r, mapping_no: "M3", snap_date: "2026-12-03" }], "2026-12-04").ok, false);
  assert.equal(validateWekeepMapRows([], "2026-12-04").ok, false);
});

// ── 12-04 실측: 판매 중 줄 자동 연결 수 ──
function count(catalogRows) {
  const ctx = { index: buildWekeepIndex(fx.mapping), catalog: buildCatalog(catalogRows), components: cat.product_components, rgMap: cat.coupang_rg_sku_map,
    optionCount: productOptionCounts(fx.listings), siblings: fx.listings };
  const out = {};
  for (const l of fx.listings) {
    if (isOutOfScope(l) || l.on_sale === false) continue;
    const m = matchWekeep(l, ctx);
    const o = (out[l.channel] ??= { total: 0, auto: 0, suggest: 0 });
    o.total += 1;
    if (m) o[m.kind] += 1;
  }
  return out;
}
test("12-04 실측: 위킵 재고 SKU 전체를 제품 목록으로 보면 판매 중 스마트스토어 40/91 · 쿠팡 19/24 · 카페24 7/27(아이언펫몰만, 안 쓰는 3번 몰 제외 12-04) 자동 연결", () => {
  assert.ok(fx.mapping.length > 200, "주문 메모 줄을 뺀 고정 입력");
  const c = count(fx.catalog_full);
  assert.deepEqual(c.smartstore, { total: 91, auto: 40, suggest: 7 });
  assert.deepEqual(c.coupang, { total: 24, auto: 19, suggest: 2 });
  assert.deepEqual(c.cafe24, { total: 27, auto: 7, suggest: 0 });
});
test("12-04 실측: 제품 목록이 12-03 DB 일부(40 SKU)면 목록에 없는 SKU 줄은 제안으로 남는다", () => {
  const c = count(cat.wekeep_sku_map);
  assert.ok(c.smartstore.auto < 40 && c.smartstore.suggest > 7, JSON.stringify(c.smartstore));
  assert.equal(c.smartstore.auto + c.smartstore.suggest, 47);
});

// ── 12-04 리뷰 재현 ──
test("H1 재현(실측): 카페24 「너티 강아지 설날 선물세트 패키지」 번호가 위킵에서는 크리스마스 세트 이름 → 자동 연결 안 하고 확신 높음 제안", () => {
  const ctx = { index: buildWekeepIndex(fx.mapping), catalog: buildCatalog(fx.catalog_full), components: cat.product_components, rgMap: [], optionCount: productOptionCounts(fx.listings) };
  const l = fx.listings.find((x) => x.channel === "cafe24" && x.product_name === "너티 강아지 설날 선물세트 패키지");
  const m = matchWekeep(l, ctx);
  assert.equal(m.kind, "suggest");
  assert.equal(m.suggestion.confidence, "high", "「확신 높음 모두 확인」에 잡힘");
  assert.match(m.suggestion.basis[0], /옛 이름으로 등록됨: 「.*크리스마스/);
});
test("H1: 번호가 같아도 지금 이름과 같은 위킵 줄이 하나도 없으면 제안, 하나라도 있으면 그 줄로 자동", () => {
  const l = listing({ product_name: "너티 하루루틴 에너젯바 새 이름" });
  assert.equal(matchWekeep(l, ctxOf([wk()])).kind, "suggest");
  assert.equal(matchWekeep(l, ctxOf([wk(), wk({ mapping_no: "M2", channel_product_name: "너티 하루루틴 에너젯바 새 이름" })])).kind, "auto");
});
test("M1: 이름 층이어도 가격 줄이 상품 단위인데 맞은 위킵 줄에 옵션명이 있으면 제안", () => {
  const row = wk({ channel_product_no: null, sale_channel_name: "피피엠아이(사입형B2C)", channel_product_name: "너티 에너지스틱 15p", channel_option_name: "2개" });
  const l = listing({ channel: "smartstore", store: "ironpet", product_id: "5", option_id: "", product_name: "너티 에너지스틱 15p", option_name: "" });
  assert.equal(matchWekeep(l, ctxOf([{ ...row, channel_option_name: "" }])).kind, "auto");
  assert.equal(matchWekeep({ ...l, option_name: "2개" }, ctxOf([row])).kind, "auto", "옵션까지 같으면 자동");
  const both = [{ ...row, mapping_no: "X1", channel_option_name: "" }, row];
  assert.equal(buildWekeepIndex(both).size, 2);
});
test("M2: 쿠팡 판매자배송 줄은 같은 상품·같은 옵션명 로켓그로스 형제의 RG 매칭표와 대조, 다르면 제안", () => {
  const seller = listing();
  const rgSib = listing({ option_id: "901", sales_type: "rocket_growth" });
  const base = { rgMap: [{ vendor_item_id: "901", sku_no: "S1", qty: 2 }], siblings: [seller, rgSib] };
  assert.equal(matchWekeep(seller, ctxOf([wk()], base)).kind, "suggest");
  assert.equal(matchWekeep(seller, ctxOf([wk()], { ...base, rgMap: [{ vendor_item_id: "901", sku_no: "S1", qty: 3 }] })).kind, "auto");
});
test("M3: 3품목 이상 세트는 판매 구성표에 같은 구성이 정확히 하나일 때만 그 이름으로 자동, 아니면 제안", () => {
  const three = wk({ skus: [{ sku_no: "S1", qty: 1 }, { sku_no: "S2", qty: 1 }, { sku_no: "S3", qty: 1 }] });
  const comp = (sale) => [catalog[0], catalog[1], catalog[2]].map((c) => ({ sale_product: sale, component: c.key, qty: 1, brand: "nutty" }));
  assert.equal(matchWekeep(listing(), ctxOf([three])).kind, "suggest", "구성표에 없음");
  const one = matchWekeep(listing(), ctxOf([three], { components: comp("너티 3종 선물세트") }));
  assert.equal(one.kind, "auto");
  assert.equal(one.link.product_key, "너티 3종 선물세트");
  assert.equal(matchWekeep(listing(), ctxOf([three], { components: [...comp("설날 세트"), ...comp("크리스마스 세트")] })).kind, "suggest", "같은 구성 둘이면 못 정함");
});
test("근거 문구: 일치 방식 두 가지와 「위킵에 등록된 「상품명 / 옵션」 = 제품 N개 묶음」", () => {
  const m = matchWekeep(listing(), ctxOf([wk()]));
  assert.equal(m.link.basis[0], "일치 방식: 상품 번호가 같음");
  assert.match(m.link.basis[1], /^위킵에 등록된 「\[3박스\] 너티 하루루틴 에너젯바 \/ 165g 3개 닭가슴살」 = .+ 3개 묶음$/);
  const n = matchWekeep(listing({ product_id: "999", option_name: "165g 3개 닭가슴살" }), ctxOf([wk({ channel_product_no: null })]));
  assert.equal(n.link.basis[0], "일치 방식: 이름이 같음");
});

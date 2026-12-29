// 재고 화면(/inventory) 계산 규칙 한 벌 (2026-11-10).
//
// 기획: 볼트 Work/PPMI/projects/마케팅-대시보드/재고-화면-기획-2026-11-10.md 「시각화 확정안 v2」.
// 읽는 쪽: /api/inventory (화면), scripts/inventory/status-report.mjs (보고용 개수·시트 대조), scripts/tests/inventory.test.mjs.
// 숫자가 화면과 보고에서 어긋나지 않게 계산은 전부 이 파일에서 한다.
//
// 이 파일은 다른 모듈을 가져오지 않는다(node --experimental-strip-types 로 그대로 시험).
//
// 원천 숫자의 뜻 (1단계 실측, 기획 「1단계 결과」)
//   - 위킵 날짜별 center_qty = 그날 **시작** 재고(전날 시작 + 전날 입고 − 전날 출고). 7~11월 98.6% 일치
//   - 위킵 일평균 = 출고가 있었던 가장 최근 한 주 출고 합 ÷ 5 (기간 평균 아님)
//   - 위킵 월평균 = 08-02~10-31(91일) 출고 합 ÷ 3
//   - 위킵은 재고도 움직임도 없는 날 행을 안 준다. 행이 빈 날은 전날 마감 재고를 이어 쓴다
//     (11-10 실측: 빈 날 185구간 중 181구간이 전날 마감 0, 나머지 4구간은 2026-02-11 위킵 쪽 하루 누락)

// ── 규칙 상수 (화면 한 줄 설명과 매뉴얼이 같은 숫자를 쓴다) ──
/** 하루 출고를 세는 기간(일). 화면에서 바꿀 수 있다 */
export const SPEED_WINDOWS = [7, 14, 28] as const;
export type SpeedWindow = (typeof SPEED_WINDOWS)[number];
export const DEFAULT_SPEED_WINDOW: SpeedWindow = 28;
/** 행마다 그리는 남은 날 막대의 축 끝(일). 넘으면 › 로 표시 */
export const RUNWAY_AXIS_DAYS = 120;
/** 시트 방식(너티) 월평균 → 하루 환산에 쓰는 한 달 일수 */
export const SHEET_MONTH_DAYS = 30.4;
/** 쿠팡 판매 속도 기간(일). 판매 동기화가 늦게 차는 날은 빼고 직전 이 일수 */
export const COUPANG_WINDOW_DAYS = 28;
/**
 * 쿠팡 판매 창 끝을 오늘에서 이만큼 앞으로 당긴다. 판매 동기화가 4~5일 늦게 차서 최근 날 판매가 덜 들어와 있을 수 있다
 * (dashboard-health.ts SALES_NORMAL_LAG_DAYS 와 같은 5일). 창 끝 = min(너티 쿠팡 판매 마지막 날, 오늘 − 5일).
 * 11-10 실측으로는 너티 쿠팡 행이 11-09 까지 평소만큼 차 있었다. 계속 그러면 줄여도 된다.
 */
export const COUPANG_SALES_LAG_DAYS = 5;
/**
 * 쿠팡 로켓그로스(RG) 판매 속도 기간(일). WING 재고현황이 주는 「최근 30일 판매」(RG 창고에서 나간 것만, 순판매)를 옵션별 재고 있던 날로 나눈다(기록이 없으면 ÷ 30).
 * 판매 원장(product_sales) 쿠팡 전체는 판매자배송(위킵에서 나감)이 섞여 위킵 출고와 두 번 셀 수 있어 RG 값이 있으면 이쪽을 쓴다(2026-11-10).
 * 품절·판매중지였던 날은 분모에서 뺀다(rgStockDays, 2026-12-29). 30일 안에 새로 등록된 옵션은 실제보다 느리게 나올 수 있다. 상세에 7일 속도를 같이 보인다.
 */
export const COUPANG_RG_SALES_DAYS = 30;
/** RG 원천 기준일이 오늘에서 이 일수보다 오래되면 쓰지 않고 손 입력·판매 원장으로 대체한다 */
export const COUPANG_RG_MAX_AGE_DAYS = 1;

export interface Thresholds {
  /** 이 일수 이하 = 발주 필요 */
  warn: number;
  /** 이 일수 이하 = 곧 발주 */
  soon: number;
  /** 이 일수 초과 = 과재고 */
  over: number;
}
/** 판정 기준 기본값. 설정 「판정 기준」에서 브랜드·공급처별로 덮어쓴다. 시트: 너티 주의 20일, 사입 15일 */
export const DEFAULT_THRESHOLDS: Record<"nutty" | "saip" | "default", Thresholds> = {
  nutty: { warn: 20, soon: 30, over: 60 },
  saip: { warn: 15, soon: 30, over: 60 },
  default: { warn: 15, soon: 30, over: 60 },
};

export type InvBrand = "nutty" | "saip" | "ironpet" | "other";
// 이름은 types.ts BRAND_NAMES 와 같다(재고에 없는 밸런스랩은 빼고 「기타」를 더함). 이 파일은 import 를 못 해(위 머리말) 사본으로 두고
// scripts/tests/shared-constants.test.mjs 가 BRAND_NAMES 와 글자가 같은지 대조한다(2026-12-01 중복 정리).
export const BRAND_LABEL: Record<InvBrand, string> = { nutty: "너티", saip: "사입", ironpet: "아이언펫", other: "기타" };

export type InvStatus = "soldout" | "order" | "soon" | "restock" | "late" | "incoming" | "ok" | "over" | "nomove" | "unknown" | "excluded";
export const STATUS_LABEL: Record<InvStatus, string> = {
  soldout: "품절",
  order: "발주 필요",
  soon: "곧 발주",
  restock: "쿠팡 입고 요청",
  late: "입고 지연",
  incoming: "입고 대기",
  ok: "정상",
  over: "과재고",
  nomove: "출고 0",
  /** 발주서 기준 하루 판매를 못 냄: 최근 120일 중 재고 있던 날 10일 미만(2026-12-02). ④ 묶음에 둔다 */
  unknown: "판단 불가",
  excluded: "판정 제외",
};
/**
 * 묶음: ① 지금 손댈 것 · ①′ 보류(안 팔려서 발주를 끊었을 수 있음, ① 안에 접힘) ② 정상 ③ 과재고 ④ 출고 0 ⑤ 판정 제외.
 * 보류 = 사입 품절·발주 필요 중 판매 규모 C·판매 없음·미상이고 최근 30일 위킵 출고도 0 인 것
 *   (2026-11-10 김호 "안 팔려서 더 이상 발주 안한 걸 수도"). 최근에 나간 상품은 C 라도 ① 에 남는다. 너티는 보류 없음.
 */
export type InvGroup = "act" | "hold" | "ok" | "over" | "nomove" | "excluded";
export const GROUP_ORDER: readonly InvGroup[] = ["act", "hold", "ok", "over", "nomove", "excluded"];
export const GROUP_OF: Record<InvStatus, InvGroup> = {
  soldout: "act", order: "act", soon: "act", restock: "act", late: "act", incoming: "act",
  ok: "ok", over: "over", nomove: "nomove", unknown: "nomove", excluded: "excluded",
};
/** 판매 규모 등급 순서(정렬용). 등급 없음(null)은 C 와 판매 없음 사이 */
const GRADE_ORDER: Record<ScaleGrade | "null", number> = { A: 0, B: 1, C: 2, null: 3, none: 4 };
/** 같은 등급·같은 남은 날일 때 상태 순서 */
const ACT_ORDER: Record<InvStatus, number> = { late: 0, soldout: 1, order: 2, soon: 3, restock: 4, incoming: 5, ok: 6, over: 7, nomove: 8, unknown: 8, excluded: 9 };
/** 보류로 보내는 상태와 등급(null = 미상: 출고는 있는데 원가가 없어 금액을 못 셈) */
export const HOLD_STATUSES: readonly InvStatus[] = ["soldout", "order"];
export const HOLD_GRADES: readonly (ScaleGrade | null)[] = ["C", "none", null];
/** 보류는 최근 이 일수(날짜별 마지막 날까지) 위킵 출고가 0 인 것만. 그 안에 출고가 있으면 C 라도 ① 에 남는다 */
export const HOLD_QUIET_DAYS = 30;
/** 보류를 쓰는 판매 규모 풀. 너티는 판정 상품이 6개뿐이고 전부 주력이라 쓰지 않는다(2026-11-10) */
export const HOLD_POOLS: readonly ScalePool[] = ["saip"];
/** 최근 HOLD_QUIET_DAYS 일(through 포함) 안에 위킵 출고가 있었나 */
export function shippedRecently(lastShipout: string | null, through: string | null, days = HOLD_QUIET_DAYS): boolean {
  if (!lastShipout || !through) return false;
  return lastShipout >= addDays(through, -(days - 1));
}
export function isHeld(r: Pick<InventoryRow, "status" | "scale" | "last_shipout">, through: string | null): boolean {
  return HOLD_STATUSES.includes(r.status) && r.scale.pool !== null && HOLD_POOLS.includes(r.scale.pool)
    && HOLD_GRADES.includes(r.scale.grade) && !shippedRecently(r.last_shipout, through);
}

// ── 입력 행 (DB 열 이름 그대로) ──
export interface SnapshotRow {
  date: string;
  sku_no: string;
  product_name: string;
  variation?: string | null;
  barcode?: string | null;
  supplier_name?: string | null;
  available_qty: number;
  safe_qty?: number | null;
  reserve_qty?: number | null;
  faulty_qty?: number | null;
  damage_qty?: number | null;
  in_customs_qty?: number | null;
  before_delivery_qty?: number | null;
  daily_avg_shipout_qty?: number | null;
  month_avg_shipout_qty?: number | null;
  sku_turnover?: number | null;
  read_at?: string | null;
}
export interface DailyRow {
  ymd: string;
  sku_no: string;
  shipin_qty: number;
  shipout_qty: number;
  return_shipin_qty: number;
  faulty_shipin_qty: number;
  damage_shipin_qty: number;
  /** 그날 시작 재고 */
  center_qty: number;
}
export type Confidence = "확실" | "추정" | "없음";
export interface SkuMapRow {
  sku_no: string;
  product_name?: string | null;
  barcode?: string | null;
  product_code?: string | null;
  component?: string | null;
  brand?: string | null;
  supplier?: string | null;
  confidence?: Confidence | string | null;
  confirmed?: boolean | null;
  exclude?: boolean | null;
  note?: string | null;
}
export type StockLocation = "coupang" | "transit" | "internal";
export const LOCATION_LABEL: Record<StockLocation, string> = { coupang: "쿠팡", transit: "이동 중", internal: "내부" };
export interface ManualStockRow { sku_no: string; location: StockLocation | string; qty: number; as_of: string; note?: string | null }
export type OrderStatus = "ordered" | "received" | "cancelled";
export interface OrderRow {
  id?: number;
  sku_no: string;
  qty: number;
  ordered_at: string;
  expected_at?: string | null;
  status: OrderStatus | string;
  note?: string | null;
}
export interface NoteRow { sku_no: string; kind?: string | null; note?: string | null; exclude?: boolean | null }
export interface RuleRow { scope_kind: "brand" | "supplier" | string; scope_key: string; warn_days: number; soon_days: number; over_days: number }

// ── 쿠팡 로켓그로스(RG) 재고 (docs/sql/2026-11-10-coupang-rg.sql) ──
/** RG 재고 한 줄(날짜 × 옵션). 수량은 전부 옵션 묶음 단위. sales_* 는 순판매(판매 − 취소), 통계가 없으면 null */
export interface RgInventoryRow {
  date: string;
  vendor_item_id: number | string;
  product_name?: string | null;
  option_name?: string | null;
  sale_suspended: boolean;
  hidden_by_vendor?: boolean | null;
  orderable: number;
  inbound: number;
  /** 입고 건별(status · inProgress 등). 있으면 입고 중을 이것으로 다시 센다(RG_NOT_SHIPPED_STATUSES 제외) */
  inbounds?: readonly RgInboundRow[] | null;
  days_of_cover?: number | null;
  health_group?: string | null;
  sales_7d?: number | null;
  sales_30d?: number | null;
}
/** 쿠팡 입고 건 한 줄(WING inProgressInbounds). 수량은 옵션 묶음 단위 */
export interface RgInboundRow {
  shipmentId?: number | string | null; status?: string | null; expected?: string | null; inProgress?: number | null;
  /** 요청·진열 수량. inProgress 0 이고 stowed ≥ requested 이면 그 입고는 끝(재고에 들어감). 상세 그래프 입고 표시에 쓴다 */
  requested?: number | null; stowed?: number | null; received?: number | null;
}
/**
 * 쿠팡에 입고 요청만 하고 위킵에서 아직 안 나간 건의 상태. 이 수량은 아직 위킵 가용 재고에 있어(2026-11-10 바삭 210 = 위킵 대조 일치)
 * 쿠팡 입고 중으로 세면 같은 물건을 두 번 센다. 그래서 입고 중에서 빼고 「입고 요청만」으로 따로 보인다(2026-11-10 김호 결정)
 */
export const RG_NOT_SHIPPED_STATUSES: readonly string[] = ["INIT_COMPLETED"];
/** 옵션 한 줄의 입고 중을 [위킵에서 나간 것, 요청만 한 것] 으로 나눈다. 건별이 없으면 합계를 그대로 「나간 것」으로 */
export function splitRgInbound(r: Pick<RgInventoryRow, "inbound" | "inbounds">): { shipped: number; requested: number } {
  const list = Array.isArray(r.inbounds) ? r.inbounds : null;
  if (!list || !list.length) return { shipped: Number(r.inbound) || 0, requested: 0 };
  let shipped = 0;
  let requested = 0;
  for (const x of list) {
    if (!x || typeof x !== "object") continue;
    const q = Math.max(0, Number(x.inProgress) || 0);
    if (RG_NOT_SHIPPED_STATUSES.includes(String(x.status ?? ""))) requested += q;
    else shipped += q;
  }
  return { shipped, requested };
}
// ── 쿠팡 옵션(세트 SKU)별 상태 (2026-11-27 김호 "쿠팡 재고는 세트별로 SKU 가 다르게 잡힌다. SKU 별 재고가 별도다") ──
/**
 * 쿠팡 옵션 하나를 「품절임박」으로 보는 우리 남은 날 기준(일). 남은 날 = 판매 가능 ÷ (30일 판매 ÷ 재고 있던 날), 이 일수 이하이면 품절임박.
 * 쿠팡 품절임박 표시가 daysOfCover 4·7 에서 떠 있던 것(2026-11-27)에 맞춤. 쿠팡이 ALMOST_OUT_OF_STOCK 으로 판정하면 우리 값과 상관없이 품절임박
 */
export const RG_OPTION_SOON_DAYS = 7;
/** 쿠팡 WING 재고 건강도 중 품절임박 값(healthGroup) */
export const RG_HEALTH_ALMOST_OUT = "ALMOST_OUT_OF_STOCK";
export type RgOptionStatus = "suspended" | "soldout" | "soon" | "ok";
export const RG_OPTION_STATUS_LABEL: Record<RgOptionStatus, string> = { suspended: "판매중지", soldout: "품절", soon: "품절임박", ok: "정상" };
/** 쿠팡 건강도 한글(표의 「쿠팡 판정」 칸). 모르는 값은 원문 그대로 */
export function rgHealthLabel(h: string | null | undefined): string | null {
  if (!h) return null;
  return h === RG_HEALTH_ALMOST_OUT ? "품절임박" : h === "OUT_OF_STOCK" ? "품절" : h;
}
/**
 * 옵션 남은 날 = 판매 가능 ÷ (30일 순판매 ÷ 재고 있던 날). 30일 판매가 없거나(null) 0 이하이면 null(계산 불가).
 * stockDays 를 안 주면 30일 전부 재고가 있던 것으로 센다(÷ 30)
 */
export function rgOptionRunway(orderable: number, sales30d: number | null | undefined, stockDays: number = COUPANG_RG_SALES_DAYS): number | null {
  const s = Number(sales30d);
  if (sales30d === null || sales30d === undefined || !(s > 0)) return null;
  return Math.max(0, Number(orderable) || 0) / (s / Math.max(1, stockDays));
}
/**
 * 재고 있던 날이 이 일수보다 적으면 우리 속도(30일 판매 ÷ 재고 있던 날)는 표본이 적다. 쿠팡 남은 날(daysOfCover)이 있으면 그것을 쓰고, 없으면 이 일수로 나눈다.
 * 2026-12-29 바삭 1세트: 12-01 ~ 12-24 품절 뒤 재입고, 30일 판매 13 ÷ 30 으로 115일이 나왔는데 쿠팡은 9일·품절임박이었다(김호 「115일인데 품절임박」)
 */
export const RG_MIN_STOCK_DAYS = 7;
/** 남은 날 근거: window = 30일 판매 ÷ 30(재고 기록이 최신 하루뿐), stock_days = 30일 판매 ÷ 재고 있던 날, coupang = 쿠팡 남은 날(재고 있던 날이 적을 때) */
export type RgRunwayBasis = "window" | "stock_days" | "coupang";
/** 남은 날을 어떻게 냈는지 한 줄(표의 마우스 설명). 옛 캐시 응답(근거 없음)은 ÷ 30 으로 읽는다 */
export function rgRunwayNote(o: Pick<RgOption, "orderable" | "sales_30d" | "days_of_cover" | "stock_days" | "runway_basis">): string {
  if (o.runway_basis === "coupang") return `재고 있던 날이 ${o.stock_days}일(${RG_MIN_STOCK_DAYS}일 미만)이라 쿠팡 남은 날 ${o.days_of_cover}일을 씀`;
  if (o.runway_basis === "stock_days") {
    const few = (o.stock_days ?? 0) < RG_MIN_STOCK_DAYS;
    return `판매 가능 ${o.orderable} ÷ (30일 판매 ${o.sales_30d ?? 0} ÷ ${few ? `${RG_MIN_STOCK_DAYS}일, 재고 있던 날이 ${o.stock_days}일뿐이라 ${RG_MIN_STOCK_DAYS}일로 나눔` : `재고 있던 ${o.stock_days}일`})`;
  }
  return `판매 가능 ${o.orderable} ÷ (30일 판매 ${o.sales_30d ?? 0} ÷ ${COUPANG_RG_SALES_DAYS})`;
}
/** 재고 있던 날을 세는 데 쓰는 RG 기록(날짜 × 옵션) */
export interface RgStockDayRow { date: string; vendor_item_id: number | string; orderable: number; sale_suspended: boolean }
/**
 * 옵션 하나가 30일 판매 창(기준일 − 30 ~ 기준일 − 1, 쿠팡 「최근 30일 판매」와 같은 날들)에서 팔 수 있던 날 수.
 * 팔 수 있던 날 = 아침 기록의 판매 가능 > 0 이고 판매중지 아님. 기록 없는 날(주말 등)은 앞뒤로 가장 가까운 기록 중 하나라도 팔 수 있었으면 센다
 * (재입고·품절이 그 사이에 난 날을 빼면 속도가 부풀어 가짜 품절임박이 뜬다). 기준일 앞 기록이 하나도 없으면 null(모름)
 */
export function rgStockDays(records: readonly Pick<RgStockDayRow, "date" | "orderable" | "sale_suspended">[], latest: string): number | null {
  const known = new Map<string, boolean>();
  for (const r of records) if (r.date <= latest) known.set(r.date, !r.sale_suspended && (Number(r.orderable) || 0) > 0);
  const dates = [...known.keys()].sort();
  if (!dates.some((d) => d < latest)) return null;
  let n = 0;
  for (let i = COUPANG_RG_SALES_DAYS; i >= 1; i -= 1) {
    const d = addDays(latest, -i);
    const hit = known.get(d);
    if (hit !== undefined) { if (hit) n += 1; continue; }
    const before = dates.filter((x) => x < d).at(-1);
    const after = dates.find((x) => x > d);
    if ((before !== undefined && known.get(before)) || (after !== undefined && known.get(after))) n += 1;
  }
  return n;
}
/**
 * 옵션 상태: 판매중지 → suspended, 판매 가능 0 → soldout, 쿠팡 판정 품절임박이거나 우리 남은 날 ≤ RG_OPTION_SOON_DAYS → soon, 그 밖 ok.
 * 입고 중·입고 요청은 넣지 않는다(아직 팔 수 없는 재고, INIT_COMPLETED 는 위킵에 있음)
 */
export function rgOptionStatus(o: { sale_suspended: boolean; orderable: number; health_group?: string | null; runway: number | null }): RgOptionStatus {
  if (o.sale_suspended) return "suspended";
  if (!((Number(o.orderable) || 0) > 0)) return "soldout";
  if (o.health_group === RG_HEALTH_ALMOST_OUT) return "soon";
  if (o.runway !== null && o.runway <= RG_OPTION_SOON_DAYS) return "soon";
  return "ok";
}
/** 아직 진행 중인 쿠팡 입고 건 한 줄(수량은 옵션 묶음). 입고가 끝난 건(inProgress 0)은 안 담는다 */
export interface RgPendingInbound {
  shipment_id: string | null;
  status: string;
  expected: string | null;
  /** 아직 판매 가능에 안 들어온 수량(inProgress) */
  qty: number;
  /** false = 쿠팡에 입고 요청만 하고 위킵에서 아직 안 나감(INIT_COMPLETED). 위킵 가용에 들어 있다 */
  shipped: boolean;
  /** 입고 예정일이 오늘보다 앞인데 아직 진행 중(화면 「지연」) */
  late: boolean;
}
/** 입고 건 중 진행 중(inProgress > 0)인 것만 예정일 순으로. 예정일이 지났으면 late */
export function pendingRgInbounds(list: readonly RgInboundRow[] | null | undefined, today: string): RgPendingInbound[] {
  if (!Array.isArray(list)) return [];
  const out: RgPendingInbound[] = [];
  for (const x of list) {
    if (!x || typeof x !== "object") continue;
    const qty = Math.max(0, Number(x.inProgress) || 0);
    if (!(qty > 0)) continue;
    const expected = isRealDate(x.expected) ? x.expected : null;
    out.push({
      shipment_id: x.shipmentId === null || x.shipmentId === undefined ? null : String(x.shipmentId),
      status: String(x.status ?? ""),
      expected,
      qty,
      shipped: !RG_NOT_SHIPPED_STATUSES.includes(String(x.status ?? "")),
      late: expected !== null && expected < today,
    });
  }
  return out.sort((a, b) => String(a.expected ?? "9").localeCompare(String(b.expected ?? "9")));
}

/** 옵션 → 위킵 SKU. qty = 옵션 한 묶음에 든 그 SKU 낱개 수. 한 옵션이 두 SKU 로 나뉠 수 있다(1+1 세트) */
export interface RgMapRow { vendor_item_id: number | string; sku_no: string; qty: number; component?: string | null; needs_review?: boolean | null; note?: string | null }
/** 상세에 보이는 옵션 한 줄(수량은 옵션 묶음 단위, units = 낱개 환산) */
export interface RgOption {
  vendor_item_id: string;
  name: string;
  qty: number;
  sale_suspended: boolean;
  needs_review: boolean;
  orderable: number;
  /** 입고 중(위킵에서 나간 것만) */
  inbound: number;
  /** 쿠팡에 입고 요청만 하고 위킵에서 아직 안 나간 수량(위킵 가용에 이미 들어 있음) */
  inbound_requested: number;
  sales_7d: number | null;
  sales_30d: number | null;
  /** 쿠팡이 계산한 남은 날(daysOfCover). 없으면 null */
  days_of_cover: number | null;
  /** 쿠팡 재고 건강도(ALMOST_OUT_OF_STOCK · OUT_OF_STOCK · null) */
  health_group: string | null;
  /** 우리 남은 날 = 판매 가능 ÷ 하루 판매(per_day). 속도를 못 내면 null */
  runway: number | null;
  /** 30일 판매 창에서 팔 수 있던 날 수(rgStockDays). 재고 기록이 최신 하루뿐이면 null. 옛 캐시 응답에는 없다 */
  stock_days?: number | null;
  /** 하루 판매(옵션 묶음). 30일 판매 ÷ 재고 있던 날, 재고 있던 날이 RG_MIN_STOCK_DAYS 미만이면 판매 가능 ÷ 쿠팡 남은 날(쿠팡 값이 없으면 ÷ RG_MIN_STOCK_DAYS) */
  per_day?: number | null;
  runway_basis?: RgRunwayBasis;
  status: RgOptionStatus;
  /** 30일 판매가 0 이거나 비어 있음. 품절이어도 오래 안 판 등록일 수 있어 배지 개수에서 뺀다 */
  no_sales_30d: boolean;
  /** 아직 진행 중인 입고 건(예정일 순) */
  inbounds: RgPendingInbound[];
}
/** 화면 「쿠팡 옵션별」 표 한 줄. 옵션 하나에 한 줄(1+1 처럼 두 SKU 로 나뉘어도 한 번) */
export interface CoupangOptionRow extends Omit<RgOption, "qty"> {
  /** 짝지은 위킵 SKU(이름은 위킵 상품명 머리표 뺀 것). 짝이 없으면 빈 배열 */
  products: { sku_no: string; name: string; qty: number }[];
  /** 짝짓기 표에 없는 옵션. 재고가 따로라 숨기지 않는다 */
  unmapped: boolean;
  /** 낱개 환산 묶음 수: 짝지은 SKU 가 하나면 그 qty, 둘 이상(1+1)·짝 없음이면 null */
  qty: number | null;
}
/** 위킵 SKU 하나에 모인 RG 값(낱개 환산) */
export interface RgSku {
  /** 판매 가능 합(판매중지 옵션 포함, 실물 재고·재고 가치용) */
  orderable: number;
  /** 판매 중 옵션만의 판매 가능. 남은 날은 이것으로 센다(판매중지 옵션 재고가 부족을 가리지 않게) */
  orderable_active: number;
  /** 판매 중 옵션인데 30일 판매 통계가 비어 있음(null). 속도가 0 으로 잡혀 쿠팡 쪽이 판정에서 빠질 수 있어 이유에 적는다 */
  sales_missing: boolean;
  /** 입고 중(위킵에서 나간 것만, 낱개) */
  inbound: number;
  /** 입고 요청만 한 것(위킵 미출고, 낱개). 남은 날·재고 합에 안 넣는다 */
  inbound_requested: number;
  sales_7d: number;
  sales_30d: number;
  /** 하루 판매(낱개) = 옵션별 하루 판매 × 묶음 수의 합. 재고 기록이 최신 하루뿐이면 sales_30d ÷ 30 과 같다 */
  per_day: number;
  /** 판매중지 아닌 옵션이 하나라도 있나. 없으면 쿠팡 쪽 판정에서 뺀다(지난 30일 판매만 남은 옵션이 가짜 「발주 필요」를 만들지 않게) */
  active: boolean;
  needs_review: boolean;
  options: RgOption[];
  /** 판매 중 옵션 중 품절(30일 판매가 있었던 것만)·품절임박 개수. 제품별 표 배지 */
  option_alerts: { soldout: number; soon: number };
}
export interface RgUnmapped { vendor_item_id: string; name: string; orderable: number; inbound: number; sale_suspended: boolean }
/** 화면 위 한 줄과 경고에 쓰는 RG 요약 */
export interface CoupangRgSummary {
  /** RG 원천 기준일(가장 최근 날짜) */
  date: string;
  /** 기준일이 오늘 − COUPANG_RG_MAX_AGE_DAYS 이후인가. 아니면 손 입력으로 대체 */
  fresh: boolean;
  age_days: number;
  options: number;
  skus: number;
  /** 짝짓기 표에 없는 옵션 전부 */
  unmapped: RgUnmapped[];
  /** 그중 재고(판매 가능 또는 입고 중)가 있는 것. 1 이상이면 화면 경고 */
  unmapped_with_stock: RgUnmapped[];
  /** 「확인 필요」 짝으로 계산한 옵션 수 */
  needs_review: number;
}

const rgName = (r: Pick<RgInventoryRow, "product_name" | "option_name">) => `${r.product_name ?? ""} / ${r.option_name ?? ""}`;

/** 옵션 한 줄의 공통 값(묶음 수·짝 확인 제외). 상세 표와 「쿠팡 옵션별」 표가 같은 값을 쓴다 */
function rgOptionBase(r: RgInventoryRow, today: string, stockDays: number | null): Omit<RgOption, "qty" | "needs_review"> {
  const orderable = Number(r.orderable) || 0;
  const { shipped: inbound, requested } = splitRgInbound(r);
  const s30 = r.sales_30d ?? null;
  const rawDc = r.days_of_cover;
  const dc = rawDc === null || rawDc === undefined || !Number.isFinite(Number(rawDc)) ? null : Number(rawDc);
  // 하루 판매: 30일 판매 ÷ 재고 있던 날(품절·판매중지였던 날은 분모에서 뺀다. 기록이 최신 하루뿐이면 ÷ 30).
  // 재고 있던 날이 적으면 며칠 치 판매로 속도가 부풀지 않게 RG_MIN_STOCK_DAYS 로 나눈다(지금 품절인 옵션의 수요도 이 값으로 제품 속도에 들어간다)
  let perDay = Number(s30) > 0 ? Number(s30) / (stockDays === null ? COUPANG_RG_SALES_DAYS : Math.max(RG_MIN_STOCK_DAYS, stockDays)) : null;
  let basis: RgRunwayBasis = stockDays === null ? "window" : "stock_days";
  // 재고 있던 날이 적고(방금 재입고) 쿠팡 남은 날이 있으면 그것으로 대신한다
  if (stockDays !== null && stockDays < RG_MIN_STOCK_DAYS && !r.sale_suspended && orderable > 0 && dc !== null && dc > 0) {
    perDay = orderable / dc;
    basis = "coupang";
  }
  // 판매중지면 쿠팡이 주문 가능을 0 으로 준다(2026-11-30 껌 2박스: 09:42 판매중지 0, 09:58 풀린 뒤 55). 이 0 을 재고로 보고 「0일」로 세지 않는다
  const runway = (r.sale_suspended && orderable === 0) || perDay === null ? null : orderable / perDay;
  const health = r.health_group ?? null;
  return {
    vendor_item_id: String(r.vendor_item_id), name: rgName(r), sale_suspended: !!r.sale_suspended,
    orderable, inbound, inbound_requested: requested, sales_7d: r.sales_7d ?? null, sales_30d: s30,
    days_of_cover: dc,
    health_group: health, runway, stock_days: stockDays, per_day: perDay, runway_basis: basis,
    status: rgOptionStatus({ sale_suspended: !!r.sale_suspended, orderable, health_group: health, runway }),
    no_sales_30d: !(Number(s30) > 0),
    inbounds: pendingRgInbounds(r.inbounds, today),
  };
}

/**
 * 판매중지인데 최근 30일 판매가 있던 옵션(잠깐 막힌 살아 있는 옵션). 오래 안 판 판매중지 등록((X) 등)과 달리 표 맨 위 묶음에 올리고 숨기지 않는다(2026-11-30 김호)
 */
export function isLiveSuspended(o: Pick<RgOption, "status" | "no_sales_30d">): boolean {
  return o.status === "suspended" && !o.no_sales_30d;
}
/** 지금 볼 옵션: 품절(30일 판매 있던 것) · 살아 있는 판매중지 · 품절임박(남은 날 ≤ RG_OPTION_SOON_DAYS 포함). 표 맨 위 묶음 */
export function isRgWatch(o: Pick<RgOption, "status" | "no_sales_30d">): boolean {
  return (o.status === "soldout" && !o.no_sales_30d) || o.status === "soon" || isLiveSuspended(o);
}
/**
 * 「쿠팡 옵션별」 표 순서: 품절(30일 판매 있던 것) → 품절임박·살아 있는 판매중지(남은 날 짧은 순) → 정상 → 30일 판매 없는 품절(죽은 등록) → 죽은 판매중지,
 * 같은 묶음은 남은 날 짧은 순(계산 불가는 뒤). 판매중지는 남은 날이 없어(쿠팡이 0 을 줌) 품절임박 뒤에 선다(2026-11-30)
 */
const RG_STATUS_ORDER: Record<RgOptionStatus, number> = { soldout: 0, soon: 1, ok: 2, suspended: 4 };
const RG_DEAD_SOLDOUT_ORDER = 3;
const rgSortRank = (o: Pick<RgOption, "status" | "no_sales_30d">) =>
  o.status === "soldout" && o.no_sales_30d ? RG_DEAD_SOLDOUT_ORDER : isLiveSuspended(o) ? RG_STATUS_ORDER.soon : RG_STATUS_ORDER[o.status];
export function compareRgOptions(a: Pick<RgOption, "status" | "runway" | "no_sales_30d" | "sales_30d" | "name">, b: Pick<RgOption, "status" | "runway" | "no_sales_30d" | "sales_30d" | "name">): number {
  return rgSortRank(a) - rgSortRank(b)
    || Number(a.no_sales_30d) - Number(b.no_sales_30d)
    || (a.runway ?? Infinity) - (b.runway ?? Infinity)
    || (Number(b.sales_30d) || 0) - (Number(a.sales_30d) || 0)
    || a.name.localeCompare(b.name, "ko");
}

/** 위킵 SKU 하나의 옵션 경고 개수. 품절은 30일 판매가 있었던 옵션만(오래 안 판 죽은 등록은 빼고), 판매중지는 안 셈 */
export function rgOptionAlerts(options: readonly Pick<RgOption, "status" | "no_sales_30d">[]): { soldout: number; soon: number } {
  return {
    soldout: options.filter((o) => o.status === "soldout" && !o.no_sales_30d).length,
    soon: options.filter((o) => o.status === "soon").length,
  };
}

/**
 * RG 원천 최신 날짜의 옵션을 짝짓기 표로 위킵 SKU 에 낱개 환산해 모은다(판매 가능 · 입고 중 · 7일 · 30일 순판매 × 묶음 수).
 * 원천이 없으면 null. 오래된 원천도 요약은 돌려준다(fresh=false, 계산에는 안 씀).
 * options = 「쿠팡 옵션별」 표: 옵션 하나에 한 줄(짝 없는 옵션 포함, 1+1 은 한 번). skuName 으로 위킵 SKU 이름을 붙인다.
 * history(또는 rows 의 지난 날짜)가 있으면 옵션마다 재고 있던 날을 세어 속도 분모로 쓴다(rgStockDays)
 */
export function summarizeCoupangRg(rows: readonly RgInventoryRow[], map: readonly RgMapRow[], today: string, skuName?: (sku: string) => string | null,
  history?: readonly RgStockDayRow[] | null):
  { summary: CoupangRgSummary; bySku: Map<string, RgSku>; options: CoupangOptionRow[] } | null {
  const date = rows.reduce<string | null>((m, r) => (!m || r.date > m ? r.date : m), null);
  if (!date) return null;
  const day = rows.filter((r) => r.date === date);
  const records = new Map<string, RgStockDayRow[]>();
  for (const h of [...rows, ...(history ?? [])]) records.set(String(h.vendor_item_id), [...(records.get(String(h.vendor_item_id)) ?? []), h]);
  const pairs = new Map<string, RgMapRow[]>();
  for (const m of map) pairs.set(String(m.vendor_item_id), [...(pairs.get(String(m.vendor_item_id)) ?? []), m]);
  const bySku = new Map<string, RgSku>();
  const unmapped: RgUnmapped[] = [];
  const flat: CoupangOptionRow[] = [];
  let needsReview = 0;
  for (const r of day) {
    const id = String(r.vendor_item_id);
    const base = rgOptionBase(r, today, rgStockDays(records.get(id) ?? [], date));
    const { orderable, inbound, inbound_requested: requested } = base;
    const ps = (pairs.get(id) ?? []).filter((p) => Number(p.qty) > 0);
    flat.push({
      ...base,
      products: ps.map((p) => ({ sku_no: p.sku_no, name: skuName?.(p.sku_no) || p.component || p.sku_no, qty: Number(p.qty) })),
      unmapped: ps.length === 0,
      needs_review: ps.some((p) => !!p.needs_review),
      qty: ps.length === 1 ? Number(ps[0].qty) : null,
    });
    if (!ps.length) { unmapped.push({ vendor_item_id: id, name: rgName(r), orderable, inbound: inbound + requested, sale_suspended: !!r.sale_suspended }); continue; }
    if (ps.some((p) => p.needs_review)) needsReview += 1;
    const s7 = r.sales_7d ?? null;
    const s30 = r.sales_30d ?? null;
    for (const p of ps) {
      const q = Number(p.qty);
      const prev = bySku.get(p.sku_no) ?? { orderable: 0, orderable_active: 0, sales_missing: false, inbound: 0, inbound_requested: 0, sales_7d: 0, sales_30d: 0, per_day: 0, active: false, needs_review: false, options: [], option_alerts: { soldout: 0, soon: 0 } };
      const options = [...prev.options, { ...base, qty: q, needs_review: !!p.needs_review }];
      bySku.set(p.sku_no, {
        orderable: prev.orderable + orderable * q,
        orderable_active: prev.orderable_active + (r.sale_suspended ? 0 : orderable * q),
        sales_missing: prev.sales_missing || (!r.sale_suspended && (s30 === null || s30 === undefined)),
        inbound: prev.inbound + inbound * q,
        inbound_requested: prev.inbound_requested + requested * q,
        sales_7d: prev.sales_7d + (Number(s7) || 0) * q,
        sales_30d: prev.sales_30d + (Number(s30) || 0) * q,
        per_day: prev.per_day + (base.per_day ?? 0) * q,
        active: prev.active || !r.sale_suspended,
        needs_review: prev.needs_review || !!p.needs_review,
        options,
        option_alerts: rgOptionAlerts(options),
      });
    }
  }
  const age = daysBetween(date, today);
  return {
    summary: {
      date, fresh: age <= COUPANG_RG_MAX_AGE_DAYS, age_days: age, options: day.length, skus: bySku.size,
      unmapped, unmapped_with_stock: unmapped.filter((u) => u.orderable > 0 || u.inbound > 0), needs_review: needsReview,
    },
    bySku,
    options: flat.sort(compareRgOptions),
  };
}

// ── 날짜 ──
export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}
/** 실제로 있는 날짜인지(2026-02-31 은 거절) */
export function isRealDate(ymd: unknown): ymd is string {
  if (typeof ymd !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const d = new Date(`${ymd}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd;
}

export function dateRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 띄어쓰기·대소문자만 다른 이름을 같게 본다(product-components.ts 의 productKey 와 같은 규칙). */
export function nameKey(name: string | null | undefined): string {
  return String(name ?? "").replace(/\s+/g, "").toLowerCase();
}

/**
 * 위킵 상품명 머리표에서 브랜드·공급처를 뽑는다. 위킵 공급처 칸은 전부 「-」라 쓸 수 없다(11-10 실측).
 * 「[사입][파미나]…」 → 사입·파미나, 「[마케팅용]너티…」·「너티…」 → 너티, 「아이언펫…」 → 아이언펫.
 * 「[파손]」「[마케팅용]」 머리표는 tags 로 돌려준다(판매 재고에 합칠지는 사람이 정함).
 */
export function parseWekeepName(name: string): { brand: InvBrand; supplier: string | null; tags: string[]; bare: string } {
  const tags: string[] = [];
  let rest = String(name || "").trim();
  // 맨 앞 여는 대괄호가 빠진 이름(「사입][고네이티브]…」, 11-10 위킵 실측)은 아는 머리표일 때만 머리표로 본다
  const broken = rest.match(/^(사입|파손|마케팅용)\]\s*/);
  if (broken) { tags.push(broken[1]); rest = rest.slice(broken[0].length); }
  for (;;) {
    const m = rest.match(/^\[([^\]]+)\]\s*/);
    if (!m) break;
    tags.push(m[1].trim());
    rest = rest.slice(m[0].length);
  }
  rest = rest.trim();
  const isSaip = tags.includes("사입");
  const supplierTag = isSaip ? tags.find((t) => !["사입", "파손", "마케팅용"].includes(t)) ?? null : null;
  let brand: InvBrand = "other";
  if (isSaip) brand = "saip";
  else if (/^너티/.test(rest)) brand = "nutty";
  else if (/^아이언펫/.test(rest)) brand = "ironpet";
  return { brand, supplier: isSaip ? supplierTag : brand === "nutty" ? "너티" : null, tags, bare: rest };
}

// ── 상품명 끝의 용량·구분 (2026-12-03 김호 「상품명이 잘려 어느 상품인지 모른다」) ──
// 같은 이름에 100g · 7kg · (미디움) 12kg 처럼 용량만 다른 SKU 가 여럿이라 끝 토막은 절대 자르지 않고 따로 진하게 보인다.
/** 끝에서 떼어 낼 토막 하나: (괄호) · 숫자+단위 · 크기 말 · ×묶음. 앞은 띄어쓰기여야 한다 */
const SIZE_TOKEN = /\s+(\([^()]*\)|[\d.,]+\s*(?:kg|mg|ml|g|l|개입|개|매|입|본입|봉|팩|포|정|캔|병|박스|칸|세트|ea)|미니|미디움|미디엄|스몰|라지|맥시|[x×*]\s*\d+)$/i;
/** 끝 토막을 최대 이만큼 뗀다(「퀴노아 캣 유리너리 오리 50g 5개」 → 「50g 5개」) */
const SIZE_TOKENS_MAX = 3;
/** 상품명 → 앞 이름 + 끝 용량·구분. 끝 토막이 없으면 tail 은 빈 문자열(앞 이름이 비게 되면 떼지 않음) */
export function splitSizeTail(name: string): { head: string; tail: string } {
  let head = String(name ?? "").trim();
  const tail: string[] = [];
  for (let i = 0; i < SIZE_TOKENS_MAX; i += 1) {
    const m = head.match(SIZE_TOKEN);
    if (!m || m.index === undefined || m.index === 0) break;
    tail.unshift(m[1]);
    head = head.slice(0, m.index).trimEnd();
  }
  return { head, tail: tail.join(" ") };
}

/** 「[파손]」「[마케팅용]」 머리표가 붙은 위킵 상품명(판매 재고가 아닌 따로 둔 재고) */
export function isTaggedName(name: string): boolean {
  return parseWekeepName(name).tags.some((t) => t === "파손" || t === "마케팅용");
}

export function toInvBrand(b: string | null | undefined): InvBrand | null {
  return b === "nutty" || b === "saip" || b === "ironpet" ? b : b === "other" ? "other" : null;
}

// ── 사입 브랜드 탭 (2026-11-10 김호 "사입 브랜드별로 나눠줘") ──
/** 시트 탭 순서 그대로 따로 탭을 주는 사입 브랜드. 파미나(독)·파미나(캣)은 파미나 하나, 벳라이프는 파미나와 별개 */
export const SAIP_TAB_BRANDS = ["파미나", "벳라이프", "고네이티브", "오리젠"] as const;
/** 위 넷이 아닌 사입 브랜드는 위킵 SKU 가 이 개수 이상이면 따로 탭, 모자라면 「사입 기타」로 묶는다 */
export const SAIP_OWN_TAB_MIN = 3;
/** 머리표 없이 이름이 브랜드로 시작하는 위킵 상품(「파미나 N&D 펌킨 …」)의 브랜드를 알아보는 목록 */
const SAIP_NAME_PREFIXES = ["파미나", "벳라이프", "고네이티브", "오리젠", "테라카니스", "게더", "나우"];
export const SAIP_ETC_LABEL = "사입 기타";

/** 머리표가 없는 사입 상품명에서 브랜드를 알아본다(「파미나 N&D …」 → 파미나). 모르면 null */
export function supplierFromName(bare: string): string | null {
  const s = String(bare || "").trim();
  return SAIP_NAME_PREFIXES.find((p) => s.startsWith(p)) ?? null;
}

export interface BrandTab { key: string; label: string; count: number }
/**
 * 브랜드 탭: 전체 · 너티 · 파미나 · 벳라이프 · 고네이티브 · 오리젠 · (SKU 3개 이상인 다른 사입 브랜드) · 사입 기타 · 아이언펫·기타.
 * 탭 키는 행의 brand·supplier(위킵 상품명 [사입][브랜드] 머리표와 매칭표 공급처 칸)에서 나온다. 기본 품목 이름은 쓰지 않는다
 * (「파미나 벳라이프 …」 같은 판매 상품명이 벳라이프를 파미나로 보내기 때문).
 */
export function buildBrandTabs(rows: readonly Pick<InventoryRow, "brand" | "supplier">[]): BrandTab[] {
  const bySupplier = new Map<string, number>();
  for (const r of rows) if (r.brand === "saip") bySupplier.set(r.supplier || "", (bySupplier.get(r.supplier || "") ?? 0) + 1);
  const fixed: string[] = [...SAIP_TAB_BRANDS];
  const extra = [...bySupplier].filter(([s, n]) => s && !fixed.includes(s) && n >= SAIP_OWN_TAB_MIN)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ko")).map(([s]) => s);
  const own = [...fixed, ...extra];
  const etc = [...bySupplier].filter(([s]) => !own.includes(s)).reduce((a, [, n]) => a + n, 0);
  const count = (k: string) => rows.filter((r) => inBrandTab(r, k, own)).length;
  return [
    { key: "all", label: "전체", count: rows.length },
    { key: "nutty", label: "너티", count: count("nutty") },
    ...own.map((s) => ({ key: `saip:${s}`, label: s, count: bySupplier.get(s) ?? 0 })),
    ...(etc ? [{ key: "saip:*", label: SAIP_ETC_LABEL, count: etc }] : []),
    { key: "other", label: "아이언펫·기타", count: count("other") },
  ].filter((t) => t.key === "all" || t.count > 0);
}
/** 행이 탭에 드는지. own = 따로 탭을 가진 사입 브랜드(buildBrandTabs 와 같은 목록) */
export function inBrandTab(r: Pick<InventoryRow, "brand" | "supplier">, key: string, own: readonly string[]): boolean {
  if (key === "all") return true;
  if (key === "nutty") return r.brand === "nutty";
  if (key === "other") return r.brand === "ironpet" || r.brand === "other";
  if (r.brand !== "saip") return false;
  if (key === "saip:*") return !own.includes(r.supplier || "");
  return key === `saip:${r.supplier || ""}`;
}
/** buildBrandTabs 결과에서 따로 탭을 가진 사입 브랜드 목록 */
export const ownSaipTabs = (tabs: readonly BrandTab[]) => tabs.filter((t) => t.key.startsWith("saip:") && t.key !== "saip:*").map((t) => t.key.slice(5));

// ── 판매 규모 등급 (ABC 분석, 2026-11-10 김호 "판매량이 높은 거 가중치 줘. 품절이 무조건 중요한 건 아님") ──
/** 판매 규모를 세는 기간(일). 판매 동기화 지연(COUPANG_SALES_LAG_DAYS) 앞에서 끝난다 */
export const SALES_SCALE_DAYS = 90;
/** 누적 비중 경계. 자기 앞 누적이 80% 미만이면 A(80% 선을 넘기는 그 상품까지 A), 95% 미만이면 B, 나머지 C */
export const ABC_A_SHARE = 0.8;
export const ABC_B_SHARE = 0.95;
export type ScaleGrade = "A" | "B" | "C" | "none";
export const SCALE_LABEL: Record<ScaleGrade, string> = { A: "A", B: "B", C: "C", none: "판매 없음" };
/** 등급을 매기는 풀. 사입 전체 · 너티 각각(브랜드 탭 안에서가 아님). 아이언펫·기타는 등급 없음 */
export type ScalePool = "saip" | "nutty";
export const SCALE_POOL_LABEL: Record<ScalePool, string> = { saip: "사입 전체", nutty: "너티" };

/**
 * 누적 비중 등급. 값 큰 순으로 늘어놓고 자기 **앞** 누적 / 합계로 가른다(값이 같으면 같은 등급).
 * 0 이하 값은 「판매 없음」. 비교는 원 단위 정수로(소수 찌꺼기로 경계가 흔들리지 않게).
 */
export function gradeByCumulative(items: readonly { key: string; value: number }[]): Map<string, { grade: ScaleGrade; before: number; share: number; rank: number }> {
  const out = new Map<string, { grade: ScaleGrade; before: number; share: number; rank: number }>();
  const pos = items.map((i) => ({ key: i.key, value: Math.round(i.value) })).filter((i) => i.value > 0)
    .sort((a, b) => b.value - a.value || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const total = pos.reduce((a, i) => a + i.value, 0);
  let before = 0;
  let runBefore = 0;
  let runValue: number | null = null;
  pos.forEach((i, idx) => {
    if (i.value !== runValue) { runBefore = before; runValue = i.value; }
    const grade: ScaleGrade = runBefore < ABC_A_SHARE * total ? "A" : runBefore < ABC_B_SHARE * total ? "B" : "C";
    out.set(i.key, { grade, before: total ? runBefore / total : 0, share: total ? i.value / total : 0, rank: idx + 1 });
    before += i.value;
  });
  for (const i of items) if (!out.has(i.key)) out.set(i.key, { grade: "none", before: 1, share: 0, rank: 0 });
  return out;
}

export interface SalesScale {
  /** 등급을 매긴 풀. null = 등급 대상 아님(아이언펫·기타·판정 제외) 또는 판매 원장을 못 읽음 */
  pool: ScalePool | null;
  /** null = 등급 없음(대상 아님, 못 읽음, 출고는 있는데 원가가 없어 금액을 못 셈) */
  grade: ScaleGrade | null;
  /** sales = 90일 판매 매출, shipout = 판매 매출이 안 붙어 위킵 90일 출고 × 원가로 대신, none = 둘 다 0, unknown = 금액을 못 셈 */
  basis: "sales" | "shipout" | "none" | "unknown";
  /** 등급에 쓴 금액(원). unknown 이면 null */
  value: number | null;
  /** 이 SKU 에 붙은 90일 판매 매출(같은 기본 품목 SKU 가 여럿이면 나눈 몫) */
  revenue: number;
  /** 이 SKU 에 붙은 90일 판매 수량(낱개) */
  sold_qty: number;
  /** 같은 기간 위킵 출고 합 */
  shipout: number;
  /** 같은 기본 품목을 나눈 SKU 수(1 = 혼자) */
  shared_with: number;
  /** 풀 안 순위·앞 누적 비중·자기 비중 */
  rank: number | null;
  before: number | null;
  share: number | null;
}

/** 판정 기준: 공급처 → 브랜드 → 기본값 순으로 찾는다 */
export function thresholdsFor(brand: InvBrand, supplier: string | null, rules: readonly RuleRow[]): Thresholds & { basis: string } {
  const pick = (r: RuleRow | undefined) => r && { warn: Number(r.warn_days), soon: Number(r.soon_days), over: Number(r.over_days) };
  const bySupplier = supplier ? pick(rules.find((r) => r.scope_kind === "supplier" && r.scope_key === supplier)) : null;
  if (bySupplier) return { ...bySupplier, basis: `공급처 ${supplier}` };
  const byBrand = pick(rules.find((r) => r.scope_kind === "brand" && r.scope_key === brand));
  if (byBrand) return { ...byBrand, basis: `브랜드 ${BRAND_LABEL[brand]}` };
  const def = brand === "nutty" || brand === "saip" ? DEFAULT_THRESHOLDS[brand] : DEFAULT_THRESHOLDS.default;
  return { ...def, basis: "기본값" };
}

/** 같은 날 같은 SKU 가 두 행으로 오면(출고 행 + 센터재고 행) 더해서 한 행으로. 새 배열을 돌려준다 */
export function mergeDailyRows(rows: readonly DailyRow[]): DailyRow[] {
  const out = new Map<string, DailyRow>();
  for (const r of rows) {
    const k = `${r.ymd}|${r.sku_no}`;
    const p = out.get(k);
    if (!p) { out.set(k, { ...r }); continue; }
    out.set(k, {
      ...p,
      shipin_qty: p.shipin_qty + r.shipin_qty,
      shipout_qty: p.shipout_qty + r.shipout_qty,
      return_shipin_qty: p.return_shipin_qty + r.return_shipin_qty,
      faulty_shipin_qty: p.faulty_shipin_qty + r.faulty_shipin_qty,
      damage_shipin_qty: p.damage_shipin_qty + r.damage_shipin_qty,
      center_qty: p.center_qty + r.center_qty,
    });
  }
  return [...out.values()];
}

/** 그날 들어온 것 전부(입고 + 반품 + 하자입고 + 파손입고) */
export const inflowOf = (r: DailyRow) => r.shipin_qty + r.return_shipin_qty + r.faulty_shipin_qty + r.damage_shipin_qty;
/** 그날 마감 재고 = 시작 + 들어온 것 − 출고 */
export const endOfDay = (r: DailyRow) => r.center_qty + inflowOf(r) - r.shipout_qty;

export interface SpeedResult {
  from: string;
  to: string;
  /** 나누는 일수. 표의 하루 출고(orderSpeed)에서는 「재고 있던 날」 수, shipoutSpeed 에서는 기간 일수 */
  days: number;
  /** days 동안의 출고 합(total ÷ days = perDay) */
  total: number;
  /** 하루 출고. 판단 불가면 0(unknown 으로 구분) */
  perDay: number;
  /** 발주서 기준에서 본 기간(56 또는 120). shipoutSpeed 는 없음 */
  window?: number;
  /** 발주서 기준으로 하루 판매를 못 냄(120일 중 재고 있던 날 10일 미만) */
  unknown?: boolean;
  /** 「재고 있던 날」을 셀 때 시작 재고에서 뺀 지금 못 파는 양 */
  unsellable?: number;
  /** 발주서가 읽는 180일(어제까지) 위킵 출고 합. 판단 불가를 「출고 0」과 가를 때 쓴다 */
  series_total?: number;
}
/** 하루 출고 = 기간 출고 합 ÷ 기간 일수. 기간 끝은 to(수집된 마지막 완결일), 행 없는 날은 출고 0 */
export function shipoutSpeed(rows: readonly DailyRow[], to: string, days: number): SpeedResult {
  const from = addDays(to, -(days - 1));
  let total = 0;
  for (const r of rows) if (r.ymd >= from && r.ymd <= to) total += r.shipout_qty;
  return { from, to, days, total, perDay: total / days };
}

export interface DayPoint {
  date: string;
  /** 그날 시작 재고. 행이 없으면 전날 마감을 이어 씀 */
  start: number;
  shipin: number;
  shipout: number;
  returned: number;
  faulty: number;
  damage: number;
  /** 위킵이 이 날 행을 줬는지 */
  hasRow: boolean;
}
/** 상세 그래프용: 기간 전체 날짜를 빠짐없이. 움직임 없는 날은 입고·출고 0 */
export function fillDailySeries(rows: readonly DailyRow[], from: string, to: string): DayPoint[] {
  const sorted = [...rows].sort((a, b) => (a.ymd < b.ymd ? -1 : a.ymd > b.ymd ? 1 : 0));
  const byDay = new Map(sorted.map((r) => [r.ymd, r]));
  // from 이전 마지막 행의 마감 재고에서 시작한다
  let carry = 0;
  for (const r of sorted) { if (r.ymd >= from) break; carry = endOfDay(r); }
  const out: DayPoint[] = [];
  for (const d of dateRange(from, to)) {
    const r = byDay.get(d);
    if (r) {
      out.push({ date: d, start: r.center_qty, shipin: r.shipin_qty, shipout: r.shipout_qty, returned: r.return_shipin_qty,
        faulty: r.faulty_shipin_qty, damage: r.damage_shipin_qty, hasRow: true });
      carry = endOfDay(r);
    } else {
      out.push({ date: d, start: carry, shipin: 0, shipout: 0, returned: 0, faulty: 0, damage: 0, hasRow: false });
    }
  }
  return out;
}

// ── 하루 출고 = 발주서와 같은 기준 (2026-12-02 김호 「표도 같은 기준으로 맞춰서 같이 배포해」) ──
// 볼트 settings/collectors/bin/saip_order.py daily_rate() 를 그대로 옮긴 것. 스크립트를 고치면 여기도 같이 고친다.
// 최근 56일 중 「팔 수 있는 재고가 있던 날」(그날 시작 재고 − 지금 못 파는 양 > 0 이거나 그날 출고 > 0)의 출고 평균,
// 그런 날이 10일 미만이면 120일로 넓히고, 그래도 모자라면 판단 불가. 표·카드·상세 그래프가 이 값 하나를 쓴다.
export const RATE_DAYS = 56;
export const RATE_DAYS_WIDE = 120;
export const MIN_STOCK_DAYS = 10;
/** 발주서는 /api/inventory?sku=…&days=180 을 읽는다: 끝 = 어제, 시작 = 끝 − 179, 첫날 이어 그림은 그 7일 앞 행부터 */
export const RATE_SERIES_DAYS = 180;
export const RATE_SERIES_LEAD = 7;

/**
 * 지금 못 파는 양. 사입 등 = max(0, 총재고 − 가용, 하자 + 유보): 발주서 호출부(saip_order.py farmina·gonative)의 식 그대로.
 * 너티 = 하자 + 유보만(2026-12-02 결정): 총재고에 쿠팡 재고가 들어 있어 총재고 − 가용을 쓰면 쿠팡에서 팔리는 재고가
 * 「못 파는 양」이 된다(껌 379 vs 실제 10). 발주서는 사입만 돌려 이 문제가 없다.
 * 날짜 기록의 하자 입고는 그날 생긴 양이라 남은 불량을 몰라서 지금 값을 날마다 뺀다.
 */
export function unsellableOf(r: { brand: InvBrand | string; total_stock: number; available: number; faulty: number; reserve: number }): number {
  const held = (r.faulty || 0) + (r.reserve || 0);
  if (r.brand === "nutty") return Math.max(0, held);
  return Math.max(0, (r.total_stock || 0) - (r.available || 0), held);
}

export interface OrderRate {
  /** 하루 판매. null = 판단 불가(재고 있던 날이 120일 안에 10일 미만) */
  rate: number | null;
  /** 평균에 쓴 「재고 있던 날」 수 */
  days: number;
  /** 본 기간(56 또는 120). 판단 불가면 null */
  window: number | null;
  /** 평균에 쓴 날들의 출고 합 */
  total: number;
}

/**
 * saip_order.py daily_rate(s, day, unsellable) 와 같다. series 는 /api/inventory?sku=…&days=180 의 날짜별(빈 날 포함),
 * day 는 오늘(이 날은 빼고 하루 전부터 거꾸로 센다).
 */
export function orderDailyRate(series: readonly Pick<DayPoint, "date" | "start" | "shipout">[], day: string, unsellable = 0): OrderRate {
  const byDate = new Map(series.map((x) => [x.date, x]));
  for (const back of [RATE_DAYS, RATE_DAYS_WIDE]) {
    const outs: number[] = [];
    for (let i = 1; i <= back; i += 1) {
      const x = byDate.get(addDays(day, -i));
      if (x && (x.start - unsellable > 0 || x.shipout > 0)) outs.push(x.shipout);
    }
    if (outs.length >= MIN_STOCK_DAYS) {
      const total = outs.reduce((a, b) => a + b, 0);
      return { rate: total / outs.length, days: outs.length, window: back, total };
    }
  }
  return { rate: null, days: 0, window: null, total: 0 };
}

/**
 * 표의 하루 출고. 발주서가 읽는 것과 같은 180일 날짜별(앞 7일 행으로 첫날을 이어 그림)을 만들어 orderDailyRate 에 넣는다.
 * rows = 이 SKU 의 위킵 날짜별 원천(합친 것), today = 오늘(KST, 발주서를 돌리는 날)
 */
export function orderSpeed(rows: readonly DailyRow[], today: string, unsellable: number): SpeedResult {
  const to = addDays(today, -1);
  const from = addDays(to, -(RATE_SERIES_DAYS - 1));
  const lead = addDays(from, -RATE_SERIES_LEAD);
  const series = fillDailySeries(rows.filter((r) => r.ymd >= lead), from, to);
  const r = orderDailyRate(series, today, unsellable);
  const window = r.window ?? RATE_DAYS_WIDE;
  return {
    from: addDays(today, -window), to, days: r.days, total: r.total, perDay: r.rate ?? 0,
    window, unknown: r.rate === null, unsellable, series_total: series.reduce((a, p) => a + p.shipout, 0),
  };
}

/** 남은 날. 속도 0 이면 null(계산 불가) */
export function runwayDays(stock: number, perDay: number): number | null {
  if (!(perDay > 0)) return null;
  return Math.max(0, stock) / perDay;
}

export function statusFromRunway(runway: number, t: Thresholds): "order" | "soon" | "ok" | "over" {
  if (runway <= t.warn) return "order";
  if (runway <= t.soon) return "soon";
  if (runway > t.over) return "over";
  return "ok";
}

// ── 한 번 발주량 (2026-12-03 김호 「위킵에 4개 남은 게 뭔데 과재고지?」) ──
// 재고가 그 상품을 한 번 들여오는 양 이하이고 남은 날이 ONE_BATCH_MAX_RUNWAY_DAYS 안이면 과재고로 보지 않는다(정상). 더 적게는 살 수 없는 양이라서.
// 「한 번 발주량」 = 최근 BATCH_RECENT_COUNT 회 발주(같은 날 줄은 합) 중 가장 큰 수량, 발주 기록이 없으면 최근 그만큼의 입고 묶음 중 가장 큰 수량.
//   아직 안 들어온 발주도 넣는다. 발주량이 들쭉날쭉해도 판정이 흔들리지 않게(12-03 메인 세션 결정: 오션 12kg 은 11-26 2개 발주가 있어도 5개)
// 남은 날 120일 넘게 버티면 한 번 발주량 이하여도 과재고 그대로(발주서 SLOW_DAYS 「박스 하나가 120일 넘게 버티면 사람 판단」과 같은 선).
/** 이 일수보다 오래 버티는 재고는 한 번 발주량 이하여도 과재고 */
export const ONE_BATCH_MAX_RUNWAY_DAYS = 120;
/** 한 번 발주량을 볼 최근 발주(또는 입고 묶음) 횟수 */
export const BATCH_RECENT_COUNT = 3;
/** 입고 묶기: 앞 입고일과 이 일수 이하로 떨어진 입고는 같은 건(나눠 들어온 한 발주). inventory-order-compare.ts ARRIVAL_GAP_DAYS 와 같은 값 */
export const BATCH_ARRIVAL_GAP_DAYS = 2;
/** 발주 기록 한 줄(raw_saip_order_lines 공급사별 최신 묶음). 서버가 넘긴다 */
export interface OrderBatchRow { sku_no: string | null; order_date: string; qty: number }
export interface LastBatch {
  qty: number;
  /** 발주 기준이면 발주일, 입고 기준이면 묶음 첫 입고일 */
  date: string;
  basis: "order" | "arrival";
}
/** 위킵 입고(shipin_qty > 0)를 gap 일 안 묶음으로. 날짜 순 */
export function arrivalBatches(daily: readonly Pick<DailyRow, "ymd" | "shipin_qty">[], gap = BATCH_ARRIVAL_GAP_DAYS): { date: string; through: string; qty: number }[] {
  const days = [...daily].filter((r) => r.shipin_qty > 0).sort((a, b) => (a.ymd < b.ymd ? -1 : a.ymd > b.ymd ? 1 : 0));
  const out: { date: string; through: string; qty: number }[] = [];
  for (const r of days) {
    const last = out.at(-1);
    if (last && r.ymd <= addDays(last.through, gap)) out[out.length - 1] = { ...last, qty: last.qty + r.shipin_qty, through: r.ymd };
    else out.push({ date: r.ymd, through: r.ymd, qty: r.shipin_qty });
  }
  return out;
}
/**
 * 한 SKU 의 한 번 발주량 = 최근 BATCH_RECENT_COUNT 회 발주(같은 날 여러 줄은 합, 입고 전 발주 포함) 중 가장 큰 수량.
 * 발주 기록이 없으면(너티·닥터레이·오리젠 등) 최근 그만큼의 위킵 입고 묶음 중 가장 큰 수량. 둘 다 없으면 null(지금 규칙 그대로).
 * 같은 수량이 여럿이면 더 최근 것을 date 로 돌려준다
 */
export function lastBatchFor(orders: readonly Pick<OrderBatchRow, "order_date" | "qty">[], daily: readonly Pick<DailyRow, "ymd" | "shipin_qty">[]): LastBatch | null {
  const byDate = new Map<string, number>();
  for (const o of orders) if (Number(o.qty) > 0 && isRealDate(o.order_date)) byDate.set(o.order_date, (byDate.get(o.order_date) ?? 0) + Number(o.qty));
  const orderDays = [...byDate.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([date, qty]) => ({ date, qty }));
  const pickMax = (list: readonly { date: string; qty: number }[], basis: LastBatch["basis"]): LastBatch | null => {
    const recent = list.slice(-BATCH_RECENT_COUNT);
    if (!recent.length) return null;
    const best = recent.reduce((m, x) => (x.qty >= m.qty ? x : m));
    return { qty: best.qty, date: best.date, basis };
  };
  return pickMax(orderDays, "order") ?? pickMax(arrivalBatches(daily), "arrival");
}
/** 과재고인데 재고 합이 한 번 발주량 이하이고 남은 날이 ONE_BATCH_MAX_RUNWAY_DAYS 이하인가(그러면 정상으로 돌린다) */
export function underOneBatch(status: InvStatus, totalStock: number, batch: LastBatch | null, runway: number | null): boolean {
  return status === "over" && batch !== null && batch.qty > 0 && totalStock <= batch.qty
    && runway !== null && runway <= ONE_BATCH_MAX_RUNWAY_DAYS;
}
const mdOf = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;
/** 판정 이유 앞머리: 「한 번 발주량(최근 3회 중 최대 5개, 10/21 발주) 이하이고 120일 안이라 과재고 아님」 */
export function oneBatchReason(batch: LastBatch): string {
  return `한 번 발주량(최근 ${BATCH_RECENT_COUNT}회 중 최대 ${batch.qty}개, ${mdOf(batch.date)} ${batch.basis === "order" ? "발주" : "입고"}) 이하이고 ${ONE_BATCH_MAX_RUNWAY_DAYS}일 안이라 과재고 아님`;
}

// ── 한 SKU 의 판정 ──
export interface InventoryRow {
  sku_no: string;
  name: string;
  bare_name: string;
  tags: string[];
  brand: InvBrand;
  supplier: string | null;
  component: string | null;
  product_code: string | null;
  barcode: string | null;
  confidence: string;
  confirmed: boolean;
  /** 위킵 가용 재고(스냅샷) */
  available: number;
  safe: number;
  reserve: number;
  faulty: number;
  /** 쿠팡 재고(낱개). WING RG 원천이 새로우면 그 값, 아니면 손 입력. null = 둘 다 없음(0 과 다름) */
  coupang: number | null;
  coupang_as_of: string | null;
  /** 쿠팡 재고 출처: wing = WING 로켓그로스 재고현황 자동값, manual = 설정 손 입력, null = 없음 */
  coupang_source: "wing" | "manual" | null;
  /** 쿠팡 입고 중(낱개, WING 값일 때만). 남은 날에는 안 넣는다 */
  coupang_inbound: number | null;
  /** 쿠팡 판매 속도 근거: wing30 = RG 30일 순판매 ÷ 재고 있던 날(옵션별, 기록 없으면 ÷ 30), sales = 판매 원장 쿠팡(옛 방식), null = 없음 */
  coupang_speed_basis: "wing30" | "sales" | null;
  /** 쿠팡 쪽 한 줄 사정(판매 중인 옵션 없음, WING 값이 오래돼 손 입력을 씀 …). 없으면 null */
  coupang_note: string | null;
  /** WING 값을 쓸 때 옵션별 내역(상세) */
  coupang_rg: RgSku | null;
  /** (쿠팡 재고 + 입고 중) ÷ 쿠팡 하루 판매. 보조값(판정에 안 씀) */
  runway_coupang_with_inbound: number | null;
  transit: number | null;
  internal: number | null;
  other_as_of: string | null;
  /** 위킵 + 쿠팡 + 이동 + 내부 (미입력은 0 으로 더하되 칸에는 미입력으로 보임) */
  total_stock: number;
  incoming: { qty: number; expected_at: string | null; ordered_at: string; id: number | null } | null;
  /** 위킵 하루 출고(최근 window 일) */
  speed: SpeedResult;
  /** 시트 방식 하루 출고(나란히 보기용). 너티 = 위킵 월평균 ÷ 30.4, 그 외 = 위킵 일평균 */
  sheet_per_day: number | null;
  sheet_basis: string;
  /** 쿠팡 하루 판매(낱개 환산). 너티만, 쿠팡 재고가 입력된 SKU 만 쓴다 */
  coupang_per_day: number | null;
  /** (위킵 + 이동 + 내부) ÷ 위킵 하루 출고 */
  runway_wekeep: number | null;
  /** 쿠팡 재고 ÷ 쿠팡 하루 판매 */
  runway_coupang: number | null;
  /** 판정에 쓴 남은 날(둘 중 짧은 쪽) */
  runway: number | null;
  /** 입고 예정 수량까지 더한 남은 날(발주 입력이 있을 때) */
  runway_with_incoming: number | null;
  stockout_date: string | null;
  status: InvStatus;
  /** 발주 입력을 반영하기 전 상태(입고 대기·입고 지연이면 그 밑의 품절·발주 필요·곧 발주) */
  base_status: InvStatus;
  /** 너티인데 쿠팡 재고 미입력 */
  coupang_missing: boolean;
  group: InvGroup;
  /** 판정 이유 한 줄 */
  reason: string;
  thresholds: Thresholds & { basis: string };
  unit_cost: number | null;
  cost_basis: string | null;
  value: number | null;
  note: string | null;
  note_kind: string | null;
  /** 시트 방식으로 판정했을 때(같은 기준 일수) */
  sheet_runway: number | null;
  sheet_status: InvStatus;
  /** 판매 규모 등급(ABC) */
  scale: SalesScale;
  /** 품절·발주 필요인데 판매 규모 C·판매 없음이라 ① 에서 빼 보류 묶음으로 보냄 */
  held: boolean;
  /** 읽은 날짜별 안에서 마지막으로 위킵 출고가 있던 날(보류 행에 같이 보임). 없으면 null */
  last_shipout: string | null;
  /** 한 번 발주량(lastBatchFor). 재고가 이 이하이고 남은 날 120일 안이면 과재고로 보지 않는다. null = 발주·입고 기록 없음 */
  last_batch: LastBatch | null;
}

export interface ComputeInput {
  snapshot: readonly SnapshotRow[];
  daily: readonly DailyRow[];
  map: readonly SkuMapRow[];
  stocks?: readonly ManualStockRow[];
  orders?: readonly OrderRow[];
  notes?: readonly NoteRow[];
  rules?: readonly RuleRow[];
  /** SKU 원가(inventory_costs, 시트 원가가 정본). 없으면 그 SKU 는 「원가 없음」 */
  skuCosts?: readonly SkuCostRow[];
  /**
   * 쿠팡 로켓그로스 원천(최신 날짜 행만 넘겨도, 여러 날을 넘겨도 됨)과 옵션 → SKU 짝짓기. 없거나 기준일이 오래되면
   * 손 입력 쿠팡 재고와 판매 원장 쿠팡 판매 속도로 대체한다
   */
  coupangRg?: { rows: readonly RgInventoryRow[]; map: readonly RgMapRow[]; history?: readonly RgStockDayRow[] | null } | null;
  /** 너티 쿠팡 판매(기본 품목 낱개 수량, 기간 합). component 이름 그대로 */
  coupangSales?: readonly { component: string; qty: number }[];
  coupangWindow?: { from: string; to: string; days: number } | null;
  /** 판매 구성표에 없어 쿠팡 판매 속도에서 빠진 너티 쿠팡 판매 상품(이름 · 수량 합) */
  coupangUnmapped?: { products: string[]; qty: number } | null;
  /**
   * 판매 규모(ABC) 재료. 너티·사입 판매 원장 90일(판매 동기화 지연 앞)을 기본 품목으로 푼 매출·수량 합(공구 채널 제외).
   * 없거나 null 이면 등급을 매기지 않는다(못 읽은 것을 「판매 없음」으로 보지 않음). daily 는 이 기간을 덮어야 출고 대체값이 맞다
   */
  salesScale?: SalesScaleInput | null;
  /**
   * 사입 발주 기록(raw_saip_order_lines 공급사별 최신 묶음). 한 번 발주량(lastBatchFor)에 쓴다.
   * 없거나 null 이면 위킵 입고 묶음으로 대신한다(못 읽은 것은 발주가 없던 것이 아님: 입고로 대신할 뿐)
   */
  orderLines?: readonly OrderBatchRow[] | null;
  window?: number;
  /** 오늘(KST). 입고 예정일이 지났는지, 미래 기준일 손 입력을 거를 때 쓴다. 없으면 스냅샷 날짜 */
  today?: string;
}

export interface SalesScaleInput {
  window: { from: string; to: string; days: number };
  byComponent: readonly { component: string; revenue: number; qty: number }[];
  /** 공구 채널이라 뺀 판매 행(0 이면 뺀 것 없음) */
  gonggu_excluded?: { rows: number; revenue: number };
  /** 판매 구성표에 없어 기본 품목으로 못 푼 판매 상품(등급에서 빠짐) */
  unmapped?: { products: string[]; revenue: number } | null;
}

export interface InventoryCards {
  counts: Record<InvStatus, number>;
  /**
   * 카드 숫자: 입고 지연은 밑의 상태로 품절·발주 필요 카드에 더한다(곧 발주였던 지연은 발주 필요로).
   * 품절·발주 필요는 보류(판매 규모 C·판매 없음)를 빼고 세고, 뺀 개수는 held_* 로 따로 둔다
   */
  card: { soldout: number; order: number; soon: number; restock: number; over: number; late: number; incoming: number; held_soldout: number; held_order: number };
  value_total: number;
  value_by_brand: Record<InvBrand, number>;
  /** 원가가 없어 재고 가치에서 빠진 SKU 수(재고가 있는 것만) */
  missing_cost: number;
  missing_cost_by_brand: Record<InvBrand, number>;
}

export interface InventoryResult {
  as_of: string | null;
  read_at: string | null;
  daily_through: string | null;
  window: SpeedResult["days"];
  window_from: string | null;
  coupang_window: { from: string; to: string; days: number } | null;
  coupang_unmapped: { products: string[]; qty: number } | null;
  /** 쿠팡 로켓그로스 원천 요약. null = 원천 없음(표가 없거나 아직 안 보냄) */
  coupang_rg: CoupangRgSummary | null;
  /**
   * 「쿠팡 옵션별」 표: RG 원천 최신 날짜의 옵션 하나에 한 줄(짝 없는 옵션 포함, 1+1 은 한 번), compareRgOptions 순.
   * 원천이 오래돼도(coupang_rg.fresh=false) 기준일 그대로 준다. null = 원천 없음
   */
  coupang_options: CoupangOptionRow[] | null;
  /** 판매 규모 등급 기준(화면 한 줄 설명). null = 판매 원장을 못 읽어 등급 없음 */
  scale: {
    window: { from: string; to: string; days: number };
    pools: Record<ScalePool, { total: number; graded: number; counts: Record<ScaleGrade, number>; shipout_basis: number; unknown: number }>;
    gonggu_excluded: { rows: number; revenue: number };
    unmapped: { products: string[]; revenue: number } | null;
    /** 위킵 SKU 에 안 붙은 판매(등급 풀 밖) */
    unattached: UnattachedSales;
  } | null;
  rows: InventoryRow[];
  cards: InventoryCards;
}

function latestBy<T>(rows: readonly T[], key: (r: T) => string, date: (r: T) => string): Map<string, T> {
  const m = new Map<string, T>();
  for (const r of rows) {
    const k = key(r);
    const p = m.get(k);
    if (!p || date(r) > date(p)) m.set(k, r);
  }
  return m;
}

/** 기간 끝: 수집된 날짜별 마지막 날, 단 스냅샷 날(오늘, 출고 진행 중)은 뺀다 */
export function dailyThrough(daily: readonly DailyRow[], snapshotDate: string | null): string | null {
  let max: string | null = null;
  for (const r of daily) {
    if (snapshotDate && r.ymd >= snapshotDate) continue;
    if (!max || r.ymd > max) max = r.ymd;
  }
  return max;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * 쿠팡 판매 기간: 끝 = min(너티 쿠팡 판매 마지막 날, 오늘 − 지연 일수), 길이 = days.
 * 판매 원장이 아예 없으면 null(쿠팡 쪽 계산 안 함).
 */
export function coupangWindowFor(lastSaleDate: string | null, today: string, lagDays = COUPANG_SALES_LAG_DAYS, days = COUPANG_WINDOW_DAYS):
  { from: string; to: string; days: number } | null {
  if (!lastSaleDate) return null;
  const lagEnd = addDays(today, -lagDays);
  const to = lastSaleDate < lagEnd ? lastSaleDate : lagEnd;
  return { from: addDays(to, -(days - 1)), to, days };
}

export function computeInventory(input: ComputeInput): InventoryResult {
  const window = input.window ?? DEFAULT_SPEED_WINDOW;
  const rules = input.rules ?? [];
  const asOf = input.snapshot.reduce<string | null>((m, r) => (!m || r.date > m ? r.date : m), null);
  const snap = input.snapshot.filter((r) => r.date === asOf);
  const today = input.today ?? asOf ?? "9999-12-31";
  const daily = mergeDailyRows(input.daily);
  const through = dailyThrough(daily, asOf);
  const dailyBySku = new Map<string, DailyRow[]>();
  for (const r of daily) {
    const list = dailyBySku.get(r.sku_no) ?? [];
    list.push(r);
    dailyBySku.set(r.sku_no, list);
  }
  const mapBySku = new Map(input.map.map((m) => [m.sku_no, m]));
  // 미래 기준일 손 입력은 쓰지 않는다(오타 한 줄이 최신값을 영원히 덮지 않게)
  const stockBy = latestBy((input.stocks ?? []).filter((s) => s.as_of <= today), (s) => `${s.sku_no}|${s.location}`, (s) => s.as_of);
  const noteBySku = new Map((input.notes ?? []).map((n) => [n.sku_no, n]));
  const orderLinesBySku = new Map<string, OrderBatchRow[]>();
  for (const l of input.orderLines ?? []) {
    if (!l.sku_no) continue;
    orderLinesBySku.set(l.sku_no, [...(orderLinesBySku.get(l.sku_no) ?? []), l]);
  }
  const openOrders = new Map<string, OrderRow[]>();
  for (const o of input.orders ?? []) {
    if (o.status !== "ordered") continue;
    const list = openOrders.get(o.sku_no) ?? [];
    list.push(o);
    openOrders.set(o.sku_no, list);
  }
  // 원가는 SKU 로만 찾는다. 0 원 이하는 원가 없음
  const costBySku = new Map((input.skuCosts ?? []).filter((c) => c.sku_no && c.cost !== null && c.cost !== undefined && Number(c.cost) >= 0).map((c) => [c.sku_no as string, c]));

  // 쿠팡 판매(기본 품목) → SKU. 같은 품목을 가진 SKU 가 여럿이면(마케팅용·파손 재고) 머리표 없는 것 하나에만 붙인다
  const coupangByComponent = new Map<string, number>();
  for (const s of input.coupangSales ?? []) coupangByComponent.set(nameKey(s.component), (coupangByComponent.get(nameKey(s.component)) ?? 0) + s.qty);
  const owners = new Map<string, { sku: string; tagged: boolean }>();
  for (const r of snap) {
    const m = mapBySku.get(r.sku_no);
    if (!m?.component || m.exclude) continue;
    const k = nameKey(m.component);
    const tagged = parseWekeepName(r.product_name).tags.some((t) => t === "파손" || t === "마케팅용");
    const cur = owners.get(k);
    if (!cur || (cur.tagged && !tagged)) owners.set(k, { sku: r.sku_no, tagged });
  }
  const coupangOwner = new Map([...owners].map(([k, v]) => [k, v.sku]));
  // 쿠팡 로켓그로스: 옵션 → SKU 짝짓기로 낱개 환산. 기준일이 새로울 때만 손 입력·판매 원장 대신 쓴다
  // 「쿠팡 옵션별」 표의 제품 이름 = 위킵 상품명에서 머리표 뺀 것(매칭표 기본 품목 → SKU 번호 순으로 대체)
  const snapName = new Map(snap.map((r) => [r.sku_no, parseWekeepName(r.product_name).bare]));
  const rg = input.coupangRg ? summarizeCoupangRg(input.coupangRg.rows, input.coupangRg.map, today, (sku) => snapName.get(sku) ?? mapBySku.get(sku)?.component ?? null, input.coupangRg.history) : null;
  const rgFresh = !!rg?.summary.fresh;

  const rows0: InventoryRow[] = snap.map((s) => {
    const m = mapBySku.get(s.sku_no);
    const parsed = parseWekeepName(s.product_name);
    const brand = toInvBrand(m?.brand) ?? parsed.brand;
    // 공급처: 매칭표 → 상품명 [사입][브랜드] 머리표 → 머리표 없는 사입 이름의 앞 단어(「파미나 N&D …」)
    const supplier = (m?.supplier && m.supplier.trim()) || parsed.supplier || (brand === "saip" ? supplierFromName(parsed.bare) : null);
    const t = thresholdsFor(brand, supplier, rules);
    const note = noteBySku.get(s.sku_no) ?? null;

    const cp = stockBy.get(`${s.sku_no}|coupang`);
    const tr = stockBy.get(`${s.sku_no}|transit`);
    const it = stockBy.get(`${s.sku_no}|internal`);
    const rgSku = rgFresh ? rg?.bySku.get(s.sku_no) ?? null : null;
    const coupang = rgSku ? rgSku.orderable : cp ? Number(cp.qty) : null;
    const coupangSource: InventoryRow["coupang_source"] = rgSku ? "wing" : cp ? "manual" : null;
    const coupangAsOf = rgSku ? rg?.summary.date ?? null : cp?.as_of ?? null;
    const transit = tr ? Number(tr.qty) : null;
    const internal = it ? Number(it.qty) : null;
    const available = Number(s.available_qty) || 0;
    const wekeepSide = available + (transit ?? 0) + (internal ?? 0);
    const total = wekeepSide + (coupang ?? 0);

    // 하루 출고 = 발주서 기준(재고 있던 날 56일 평균, 10일 미만이면 120일). 못 파는 양은 총재고(쿠팡 포함)·가용·하자·유보로
    const unsellable = unsellableOf({ brand, total_stock: total, available, faulty: Number(s.faulty_qty) || 0, reserve: Number(s.reserve_qty) || 0 });
    const speed = orderSpeed(dailyBySku.get(s.sku_no) ?? [], today, unsellable);
    /** 위킵 쪽 남은 날이 없을 때 이유(판단 불가 · 출고 0) */
    // 판단 불가인데 180일 동안 출고가 한 번도 없으면 「출고 0」(안 팔린 것은 확실). 출고가 있었으면 「판단 불가」(팔리는 상품일 수 있음)
    const unknownSold = !!speed.unknown && (speed.series_total ?? 0) > 0;
    const wNull = unknownSold ? `위킵 쪽 판단 불가(최근 ${RATE_DAYS_WIDE}일 중 재고 있던 날 ${MIN_STOCK_DAYS}일 미만)`
      : speed.unknown ? `위킵 쪽은 최근 ${RATE_SERIES_DAYS}일 출고 0` : `위킵 쪽은 재고 있던 ${speed.days}일 동안 출고 0`;
    const sheetPerDay = brand === "nutty"
      ? (s.month_avg_shipout_qty != null ? Number(s.month_avg_shipout_qty) / SHEET_MONTH_DAYS : null)
      : (s.daily_avg_shipout_qty != null ? Number(s.daily_avg_shipout_qty) : null);
    const sheetBasis = brand === "nutty" ? `위킵 월평균 ${s.month_avg_shipout_qty ?? "-"} ÷ ${SHEET_MONTH_DAYS}` : `위킵 일평균 ${s.daily_avg_shipout_qty ?? "-"}`;

    // 쿠팡 하루 판매: WING 값이 있으면 옵션별 RG 30일 순판매 ÷ 재고 있던 날의 합(판매중지 옵션뿐이면 쿠팡 쪽 판정에서 뺌),
    // 없으면 옛 방식(판매 원장 쿠팡을 기본 품목으로 푼 합 ÷ 기간, 판매자배송이 섞일 수 있음)
    let coupangPerDay: number | null = null;
    let speedBasis: InventoryRow["coupang_speed_basis"] = null;
    let coupangNote: string | null = null;
    if (rgSku) {
      if (rgSku.active) {
        coupangPerDay = rgSku.per_day; speedBasis = "wing30";
        if (rgSku.sales_missing) coupangNote = "판매 중인 쿠팡 옵션에 30일 판매 통계가 비어 있어 쿠팡 속도가 낮게 잡혔을 수 있음";
      }
      else coupangNote = "쿠팡 로켓그로스 옵션이 모두 판매중지라 쿠팡 쪽은 판정에서 뺌";
    } else {
      if (brand === "nutty" && coupang !== null && input.coupangWindow && m?.component && coupangOwner.get(nameKey(m.component)) === s.sku_no) {
        coupangPerDay = (coupangByComponent.get(nameKey(m.component)) ?? 0) / input.coupangWindow.days;
        speedBasis = "sales";
      }
      if (brand === "nutty" && rg && !rgFresh) coupangNote = `WING 로켓그로스 값이 ${rg.summary.date} 기준이라 오래돼 손 입력을 씀`;
      else if (brand === "nutty" && rgFresh && !m?.exclude && !isTaggedName(s.product_name)) coupangNote = "쿠팡 로켓그로스에 이 SKU 옵션 없음(위킵 쪽만 판정)";
    }
    const coupangInbound = rgSku ? rgSku.inbound : null;

    const runwayW = runwayDays(wekeepSide, speed.perDay);
    // 남은 날은 판매 중 옵션 재고로만(판매중지 옵션 재고는 팔 수 없어 부족을 가리면 안 됨). 재고 합·가치는 실물 전부
    const coupangSellable = rgSku ? rgSku.orderable_active : coupang;
    const runwayC = coupangSellable !== null && coupangPerDay !== null ? runwayDays(coupangSellable, coupangPerDay) : null;
    const runwayCIn = coupangSellable !== null && coupangPerDay !== null ? runwayDays(coupangSellable + (coupangInbound ?? 0), coupangPerDay) : null;
    const candidates = [runwayW, runwayC].filter((x): x is number => x !== null);
    const runway = candidates.length ? Math.min(...candidates) : null;

    const orders = (openOrders.get(s.sku_no) ?? []).sort((a, b) => String(a.expected_at ?? "9").localeCompare(String(b.expected_at ?? "9")));
    const incomingQty = orders.reduce((a, o) => a + (Number(o.qty) || 0), 0);
    const incoming = orders.length
      ? { qty: incomingQty, expected_at: orders[0].expected_at ?? null, ordered_at: orders[0].ordered_at, id: orders[0].id ?? null }
      : null;
    const perDayAll = speed.perDay + (coupangPerDay ?? 0);
    const runwayWithIncoming = incoming && perDayAll > 0 ? (total + incoming.qty) / perDayAll : null;

    const excludedBy = m?.exclude ? "매칭표에서 제외(부자재·판촉물 등)" : note?.exclude ? `메모: ${note.note || note.kind || "판매 중지"}` : null;
    // 너티인데 쿠팡 재고를 안 넣었으면 0 으로 보지 않는다. 판정은 위킵 쪽만이고, 그 사실을 이유에 적는다
    // WING 값이 새로운데 이 SKU 의 RG 옵션이 없으면(맛보기·마케팅용 등) 미입력이 아니라 쿠팡에 없는 것으로 본다
    const coupangMissing = brand === "nutty" && coupang === null && !rgFresh;
    const missingNote = coupangMissing ? " · 쿠팡 재고 미입력(위킵 쪽만 판정)" : coupangNote && coupang !== null ? ` · ${coupangNote}` : "";
    let status: InvStatus;
    let reason: string;
    /** 상태를 정한 남은 날(「이미 보내는 중」 갈래는 위킵 쪽). 한 번 발주량 예외의 120일 비교에 쓴다 */
    let judgedRunway: number | null = runway;
    if (excludedBy) { status = "excluded"; reason = excludedBy; }
    else if (total <= 0) {
      status = "soldout";
      reason = coupangMissing ? "위킵 품절(쿠팡 미입력): 위킵·이동·내부 재고 0, 쿠팡 재고는 입력되지 않아 모름" : "위킵·쿠팡·이동·내부 재고 합 0";
    }
    else if (runway === null && unknownSold) {
      status = "unknown";
      reason = `판단 불가: 최근 ${RATE_DAYS_WIDE}일 중 재고 있던 날이 ${MIN_STOCK_DAYS}일 미만이라 하루 출고를 못 냄(발주서도 사람 판단)${missingNote}`;
    }
    else if (runway === null) {
      status = "nomove";
      reason = `${speed.unknown ? `최근 ${RATE_SERIES_DAYS}일` : `재고 있던 ${speed.days}일 동안`} 위킵 출고 0. 남은 날을 계산할 수 없음${missingNote}`;
    }
    else {
      status = statusFromRunway(runway, t);
      const cSide = `쿠팡 쪽(${coupangSource === "wing" ? `WING ${coupangAsOf}` : `손 입력 ${coupangAsOf}`})`;
      const side = runwayC !== null && runwayW !== null ? (runwayC <= runwayW ? cSide : "위킵 쪽") : runwayC !== null ? cSide : "위킵 쪽";
      reason = `${side} 남은 ${r1(runway)}일 (발주 필요 ≤ ${t.warn} · 곧 발주 ≤ ${t.soon} · 과재고 > ${t.over}, ${t.basis})${runwayW === null ? ` · ${wNull}` : ""}${missingNote}`;
      const inFlight = (coupangInbound ?? 0) + (rgSku?.inbound_requested ?? 0);
      const restock = isCoupangRestock(status, runwayW, runwayC, wekeepSide, t, { coupang: coupangSellable ?? 0, coupangPerDay: coupangPerDay ?? 0, inFlight });
      if (restock === "covered") {
        // 쿠팡 쪽은 짧지만 이미 보내는 중(입고 중 + 입고 요청)인 수량으로 곧 발주 기준을 넘는다: 같은 요청을 두 번 하지 않게 위킵 쪽으로만 판정
        status = runwayW === null ? "ok" : statusFromRunway(runwayW, t);
        judgedRunway = runwayW;
        reason = `쿠팡 쪽 남은 ${r1(runwayC ?? 0)}일이나 입고 중·입고 요청 ${inFlight}개 포함하면 ${r1(((coupangSellable ?? 0) + inFlight) / (coupangPerDay || 1))}일: `
          + `이미 보내는 중이라 위킵 쪽(${runwayW === null ? `재고 ${wekeepSide}개, ${wNull}` : `${r1(runwayW)}일`})으로 판정 (${t.basis})`;
      } else if (restock === "restock") {
        // 쿠팡 쪽만 짧고 위킵에는 넉넉하다: 할 일은 발주가 아니라 위킵 → 쿠팡 입고 요청(2026-11-10 김호 결정)
        const inb = coupangInbound ? ` · 쿠팡 입고 중 ${coupangInbound}개 포함하면 ${r1(runwayCIn ?? 0)}일` : "";
        const req = rgSku?.inbound_requested ? ` · 입고 요청만 하고 위킵 미출고 ${rgSku.inbound_requested}개` : "";
        reason = `쿠팡 쪽 남은 ${r1(runwayC ?? 0)}일인데 위킵 쪽은 ${runwayW === null ? `재고 ${wekeepSide}개(${wNull})` : `${r1(runwayW)}일치`} 있음: `
          + `발주가 아니라 위킵에서 쿠팡으로 입고 요청${inb}${req} (곧 발주 ≤ ${t.soon}, ${t.basis})`;
        status = "restock";
      }
    }
    // 재고가 한 번 발주량 이하이고 남은 날 120일 안이면 과재고 아님(더 적게는 못 산다). 발주 기록 → 위킵 입고 묶음 순
    const batch = lastBatchFor(orderLinesBySku.get(s.sku_no) ?? [], dailyBySku.get(s.sku_no) ?? []);
    if (underOneBatch(status, total, batch, judgedRunway)) {
      status = "ok";
      reason = `${oneBatchReason(batch!)} · ${reason}`;
    }
    const baseStatus = status;
    if (incoming && (status === "soldout" || status === "order" || status === "soon")) {
      // 입고 예정일이 지난 발주는 덮지 않는다(기한 없이 품절·발주 필요를 가리면 안 됨) → 입고 지연
      const late = incoming.expected_at !== null && incoming.expected_at < today;
      reason = late
        ? `${STATUS_LABEL[status]}인데 입고 예정일(${incoming.expected_at})이 지났습니다: 발주 ${incoming.qty}개 입고 확인 필요`
        : `${STATUS_LABEL[status]} 상태였으나 발주 입력 있음: ${incoming.qty}개${incoming.expected_at ? ` · ${incoming.expected_at} 입고 예정` : ""}`;
      status = late ? "late" : "incoming";
    }

    // 시트 방식: 너티는 총 재고(위킵+쿠팡+이동+내부) ÷ 월평균 환산, 사입은 위킵 재고 ÷ 위킵 일평균
    const sheetStock = brand === "nutty" ? total : available;
    const sheetRunway = sheetPerDay !== null ? runwayDays(sheetStock, sheetPerDay) : null;
    let sheetStatus: InvStatus = excludedBy ? "excluded" : sheetStock <= 0 ? "soldout" : sheetRunway === null ? "nomove" : statusFromRunway(sheetRunway, t);
    if (incoming && (sheetStatus === "soldout" || sheetStatus === "order" || sheetStatus === "soon")) {
      sheetStatus = incoming.expected_at !== null && incoming.expected_at < today ? "late" : "incoming";
    }

    const costRow = costBySku.get(s.sku_no);
    const cost = costRow ? { cost: Number(costRow.cost), basis: costRow.source ?? "설정 입력" } : null;
    const value = cost ? Math.round(cost.cost * Math.max(0, total)) : null;

    return {
      sku_no: s.sku_no,
      name: s.product_name,
      bare_name: parsed.bare,
      tags: parsed.tags,
      brand,
      supplier,
      component: m?.component ?? null,
      product_code: m?.product_code ?? null,
      barcode: s.barcode ?? m?.barcode ?? null,
      confidence: String(m?.confidence ?? "없음"),
      confirmed: !!m?.confirmed,
      available,
      safe: Number(s.safe_qty) || 0,
      reserve: Number(s.reserve_qty) || 0,
      faulty: Number(s.faulty_qty) || 0,
      coupang,
      coupang_as_of: coupangAsOf,
      coupang_source: coupangSource,
      coupang_inbound: coupangInbound,
      coupang_speed_basis: speedBasis,
      coupang_note: coupangNote,
      coupang_rg: rgSku,
      runway_coupang_with_inbound: runwayCIn,
      transit,
      internal,
      other_as_of: [tr?.as_of, it?.as_of].filter(Boolean).sort().pop() ?? null,
      total_stock: total,
      incoming,
      speed,
      sheet_per_day: sheetPerDay,
      sheet_basis: sheetBasis,
      coupang_per_day: coupangPerDay,
      runway_wekeep: runwayW,
      runway_coupang: runwayC,
      runway,
      runway_with_incoming: runwayWithIncoming,
      stockout_date: runway !== null && asOf ? addDays(asOf, Math.floor(runway)) : null,
      status,
      base_status: baseStatus,
      coupang_missing: coupangMissing,
      group: GROUP_OF[status],
      reason,
      thresholds: t,
      unit_cost: cost?.cost ?? null,
      cost_basis: cost?.basis ?? null,
      value,
      note: note?.note ?? null,
      note_kind: note?.kind ?? null,
      sheet_runway: sheetRunway,
      sheet_status: sheetStatus,
      scale: NO_SCALE,
      held: false,
      last_shipout: lastShipout(dailyBySku.get(s.sku_no) ?? [], through),
      last_batch: batch,
    };
  });

  const scaled = attachSalesScale(rows0, input.salesScale ?? null, dailyBySku, mapBySku, through);
  const rows = [...scaled.rows].sort(compareRows);
  return {
    as_of: asOf,
    read_at: snap.reduce<string | null>((m, r) => (r.read_at && (!m || r.read_at > m) ? r.read_at : m), null),
    daily_through: through,
    window,
    window_from: through ? addDays(through, -(window - 1)) : null,
    coupang_window: input.coupangWindow ?? null,
    coupang_unmapped: input.coupangUnmapped ?? null,
    coupang_rg: rg?.summary ?? null,
    coupang_options: rg?.options ?? null,
    scale: scaled.info,
    rows,
    cards: buildCards(rows),
  };
}

/**
 * 쿠팡 입고 요청: 남은 날이 짧게 나온 원인이 쿠팡 쪽이고(쿠팡 남은 날 ≤ 위킵 남은 날) 위킵 쪽은 곧 발주 기준보다 길 때.
 * 위킵 쪽이 최근 출고 0 이라 남은 날이 없어도 재고가 있으면 보낼 수 있으니 같은 취급. 위킵도 짧으면 그대로 발주 필요·곧 발주
 */
export function isCoupangRestock(
  status: InvStatus, runwayW: number | null, runwayC: number | null, wekeepSide: number, t: Pick<Thresholds, "soon">,
  c: { coupang: number; coupangPerDay: number; inFlight: number },
): "restock" | "covered" | null {
  if (status !== "order" && status !== "soon") return null;
  if (runwayC === null || wekeepSide <= 0) return null;
  if (runwayW !== null && runwayC > runwayW) return null;
  if (runwayW !== null && runwayW <= t.soon) return null;
  // 이미 보내는 중(입고 중 + 입고 요청)인 것으로 쿠팡 쪽이 곧 발주 기준을 넘으면 새로 요청할 것 없음(위킵 쪽으로 판정)
  if (c.coupangPerDay > 0 && (c.coupang + c.inFlight) / c.coupangPerDay > t.soon) return "covered";
  // 보낼 물량 하한: 위킵 + 쿠팡 + 보내는 중이 쿠팡 판매 곧 발주 일수치를 못 채우면 위킵 속도가 작아 길게 나온 것일 뿐, 진짜 발주 건이다.
  // (합친 속도 = 위킵 출고 + 쿠팡 판매 는 위킵 출고에 위킵→쿠팡 이송이 섞여 이중으로 세므로 쓰지 않는다. 2026-11-10 검수 HIGH)
  if (wekeepSide + c.coupang + c.inFlight < c.coupangPerDay * t.soon) return null;
  return "restock";
}

/** 정렬에 쓰는 남은 날. 품절은 0(최근 기간 출고가 0 이라 남은 날이 없어도 맨 뒤로 가지 않게) */
const sortRunway = (r: InventoryRow) => (r.base_status === "soldout" ? 0 : r.runway ?? Infinity);

/**
 * 묶음 안 정렬.
 *   ① 지금 손댈 것·보류: 입고 지연 맨 위 → 판매 규모 등급(A → B → C → 등급 없음 → 판매 없음) → 남은 날 짧은 순(품절 = 0)
 *     → 같으면 상태 순 → 최근 하루 출고 큰 순. 입고 대기(발주를 넣은 것)는 맨 아래
 *   ③ 과재고·④ 출고 0·⑤ 판정 제외: 재고 가치 큰 순 · ② 정상: 남은 날 짧은 순
 */
export function compareRows(a: InventoryRow, b: InventoryRow): number {
  const ga = GROUP_ORDER.indexOf(a.group);
  const gb = GROUP_ORDER.indexOf(b.group);
  if (ga !== gb) return ga - gb;
  if (a.group === "act" || a.group === "hold") {
    const tier = (r: InventoryRow) => (r.status === "late" ? 0 : r.status === "incoming" ? 2 : 1);
    if (tier(a) !== tier(b)) return tier(a) - tier(b);
    const gr = GRADE_ORDER[a.scale.grade ?? "null"] - GRADE_ORDER[b.scale.grade ?? "null"];
    if (gr !== 0) return gr;
    const ra = sortRunway(a);
    const rb = sortRunway(b);
    if (ra !== rb) return ra - rb;
    if (a.status !== b.status) return ACT_ORDER[a.status] - ACT_ORDER[b.status];
    if (a.speed.perDay !== b.speed.perDay) return b.speed.perDay - a.speed.perDay;
    return a.name.localeCompare(b.name, "ko");
  }
  if (a.group === "over" || a.group === "nomove" || a.group === "excluded") {
    const v = (b.value ?? -1) - (a.value ?? -1);
    if (v !== 0) return v;
  }
  const ra = a.runway ?? Infinity;
  const rb = b.runway ?? Infinity;
  if (ra !== rb) return ra - rb;
  return a.name.localeCompare(b.name, "ko");
}

const NO_SCALE: SalesScale = {
  pool: null, grade: null, basis: "unknown", value: null, revenue: 0, sold_qty: 0, shipout: 0, shared_with: 1, rank: null, before: null, share: null,
};

/** 읽은 날짜별 안에서 마지막 출고일(to 이하) */
function lastShipout(rows: readonly DailyRow[], to: string | null): string | null {
  let last: string | null = null;
  for (const r of rows) if (r.shipout_qty > 0 && (!to || r.ymd <= to) && (!last || r.ymd > last)) last = r.ymd;
  return last;
}

const isTaggedStock = (r: Pick<InventoryRow, "tags">) => r.tags.some((t) => t === "파손" || t === "마케팅용");
type GradeHit = { grade: ScaleGrade; before: number; share: number; rank: number };
type PoolInfo = NonNullable<InventoryResult["scale"]>["pools"][ScalePool];

/** 기본 품목 매출을 그 품목을 가진 위킵 SKU 에 나눈다. 머리표 없는 SKU 끼리 같은 기간 위킵 출고 비율로(모두 0 이면 똑같이) */
function splitComponentSales(rows: readonly InventoryRow[], scale: SalesScaleInput, mapBySku: ReadonlyMap<string, SkuMapRow>,
  shipOf: (sku: string) => number): { part: Map<string, { revenue: number; qty: number; shared_with: number }>; unattached: UnattachedSales } {
  const sales = new Map<string, { name: string; revenue: number; qty: number }>();
  for (const c of scale.byComponent) {
    const k = nameKey(c.component);
    const p = sales.get(k) ?? { name: c.component, revenue: 0, qty: 0 };
    sales.set(k, { name: p.name, revenue: p.revenue + (Number(c.revenue) || 0), qty: p.qty + (Number(c.qty) || 0) });
  }
  const owners = new Map<string, InventoryRow[]>();
  for (const r of rows) {
    const m = mapBySku.get(r.sku_no);
    if (!m?.component || m.exclude) continue;
    const k = nameKey(m.component);
    owners.set(k, [...(owners.get(k) ?? []), r]);
  }
  const part = new Map<string, { revenue: number; qty: number; shared_with: number }>();
  for (const [k, list] of owners) {
    const sale = sales.get(k);
    if (!sale) continue;
    const untagged = list.filter((r) => !isTaggedStock(r));
    const takers = untagged.length ? untagged : list;
    const ships = takers.map((r) => shipOf(r.sku_no));
    const tot = ships.reduce((a, b) => a + b, 0);
    takers.forEach((r, i) => {
      const w = tot > 0 ? ships[i] / tot : 1 / takers.length;
      part.set(r.sku_no, { revenue: sale.revenue * w, qty: sale.qty * w, shared_with: takers.length });
    });
  }
  // 위킵 SKU 가 없는 기본 품목(닥터레이 영양제처럼 위킵에 안 두는 상품, 매칭표에 기본 품목이 빈 SKU)의 판매는 등급 풀에 안 들어간다
  const loose = [...sales].filter(([k, v]) => !owners.has(k) && v.revenue > 0).map(([, v]) => v).sort((a, b) => b.revenue - a.revenue);
  return {
    part,
    unattached: { components: loose.length, revenue: Math.round(loose.reduce((a, v) => a + v.revenue, 0)), top: loose.slice(0, 8).map((v) => ({ name: v.name, revenue: Math.round(v.revenue) })) },
  };
}
export interface UnattachedSales { components: number; revenue: number; top: { name: string; revenue: number }[] }

/** 한 SKU 의 판매 규모 기준값: 판매 매출 → 없으면 출고 × 원가 → 출고는 있는데 원가 없음(못 셈) → 판매 없음 */
function scaleValueOf(r: InventoryRow, revenue: number, shipout: number): Pick<SalesScale, "basis" | "value"> {
  if (revenue > 0) return { basis: "sales", value: revenue };
  if (shipout > 0 && r.unit_cost !== null) return { basis: "shipout", value: shipout * r.unit_cost };
  if (shipout > 0) return { basis: "unknown", value: null };
  return { basis: "none", value: 0 };
}

/**
 * 판매 규모 등급을 붙인다(새 행을 돌려준다).
 *   기준값 = 90일 판매 매출(기본 품목으로 푼 몫). 같은 기본 품목을 가진 위킵 SKU 가 여럿이면(마케팅용·파손 재고, 맛보기 4종, 중복 SKU)
 *   머리표 없는 SKU 들끼리 같은 기간 위킵 출고 비율로 나눈다. 그래서 풀에 들어간 매출 합 = 그 품목들의 판매 매출 합.
 *   판매 매출이 안 붙는 SKU 는 위킵 출고 × 원가로 대신(basis shipout). 출고는 있는데 원가가 없으면 금액을 못 세 등급 없음(unknown).
 *   둘 다 0 이면 판매 없음. 풀 = 사입 전체 · 너티 각각. 판정 제외·아이언펫·기타는 등급 없음.
 *   scale 이 null(판매 원장을 못 읽음)이면 아무 행도 등급·보류가 붙지 않는다.
 *   보류 = isHeld: 사입 풀 · 품절/발주 필요 · C/판매 없음/미상 · 최근 30일(through 까지) 위킵 출고 0.
 */
export function attachSalesScale(rows: readonly InventoryRow[], scale: SalesScaleInput | null, dailyBySku: ReadonlyMap<string, readonly DailyRow[]>,
  mapBySku: ReadonlyMap<string, SkuMapRow>, through: string | null = null): { rows: InventoryRow[]; info: InventoryResult["scale"] } {
  if (!scale) return { rows: [...rows], info: null };
  const { from, to } = scale.window;
  const shipOf = (sku: string) => (dailyBySku.get(sku) ?? []).reduce((a, r) => (r.ymd >= from && r.ymd <= to ? a + r.shipout_qty : a), 0);
  const { part, unattached } = splitComponentSales(rows, scale, mapBySku, shipOf);
  const base = rows.map((r) => {
    const p = part.get(r.sku_no);
    const revenue = p?.revenue ?? 0;
    const shipout = shipOf(r.sku_no);
    const pool: ScalePool | null = r.status === "excluded" ? null : r.brand === "saip" || r.brand === "nutty" ? r.brand : null;
    const s: SalesScale = { ...NO_SCALE, ...scaleValueOf(r, revenue, shipout), pool, revenue: Math.round(revenue),
      sold_qty: Math.round((p?.qty ?? 0) * 10) / 10, shipout, shared_with: p?.shared_with ?? 1 };
    return { r, s };
  });
  const emptyPool = (): PoolInfo => ({ total: 0, graded: 0, counts: { A: 0, B: 0, C: 0, none: 0 }, shipout_basis: 0, unknown: 0 });
  const pools: Record<ScalePool, PoolInfo> = { saip: emptyPool(), nutty: emptyPool() };
  const grades = new Map<string, GradeHit>();
  for (const pool of ["saip", "nutty"] as const) {
    const items = base.filter((b) => b.s.pool === pool && b.s.value !== null).map((b) => ({ key: b.r.sku_no, value: b.s.value as number }));
    for (const [k, v] of gradeByCumulative(items)) grades.set(k, v);
    pools[pool].total = items.reduce((a, i) => a + Math.max(0, Math.round(i.value)), 0);
  }
  const out = base.map(({ r, s }) => {
    const g = s.pool && s.value !== null ? grades.get(r.sku_no) ?? null : null;
    const scale1: SalesScale = g ? { ...s, grade: g.grade, rank: g.rank || null, before: g.grade === "none" ? null : g.before, share: g.share } : s;
    if (scale1.pool) {
      const P = pools[scale1.pool];
      if (scale1.grade) { P.counts[scale1.grade] += 1; P.graded += 1; }
      if (scale1.basis === "shipout") P.shipout_basis += 1;
      if (scale1.basis === "unknown") P.unknown += 1;
    }
    const held = isHeld({ status: r.status, scale: scale1, last_shipout: r.last_shipout }, through);
    return { ...r, scale: scale1, held, group: held ? ("hold" as const) : r.group };
  });
  return {
    rows: out,
    info: { window: scale.window, pools, gonggu_excluded: scale.gonggu_excluded ?? { rows: 0, revenue: 0 }, unmapped: scale.unmapped ?? null, unattached },
  };
}

/**
 * 숫자 카드(2026-11-26 김호 "카드 누르면 해당하는거 필터링"). 카드 숫자와 카드를 눌렀을 때 남는 행이 같은 판정 함수 하나를 쓴다.
 *   품절 = 품절(보류 뺌) + 입고 지연 중 밑 상태가 품절
 *   발주 필요 = 발주 필요(보류 뺌) + 입고 지연 중 밑 상태가 발주 필요·곧 발주
 *   곧 발주 · 쿠팡 입고 요청 · 과재고 = 그 상태 그대로(보류는 품절·발주 필요에만 있음)
 * 입고 대기·정상·출고 0·판정 제외와 보류 행은 어느 카드에도 안 걸린다. 재고 가치 카드는 개수 카드가 아니라 대상 밖
 */
export type InvCardKey = "soldout" | "order" | "soon" | "restock" | "over";
export const CARD_KEYS: readonly InvCardKey[] = ["soldout", "order", "soon", "restock", "over"];
export function cardMatches(key: InvCardKey, r: Pick<InventoryRow, "status" | "base_status" | "held">): boolean {
  switch (key) {
    case "soldout":
      return (r.status === "soldout" && !r.held) || (r.status === "late" && r.base_status === "soldout");
    case "order":
      return (r.status === "order" && !r.held) || (r.status === "late" && (r.base_status === "order" || r.base_status === "soon"));
    case "soon":
    case "restock":
    case "over":
      return r.status === key;
  }
}
/** 카드 누르기: 같은 카드를 다시 누르면 해제(null), 다른 카드면 그 카드로 바꾼다 */
export function toggleCardFilter(current: InvCardKey | null, clicked: InvCardKey): InvCardKey | null {
  return current === clicked ? null : clicked;
}
/** 카드를 눌렀을 때 남는 행(넘겨받은 순서 그대로) */
export function filterByCard<T extends Pick<InventoryRow, "status" | "base_status" | "held">>(rows: readonly T[], key: InvCardKey): T[] {
  return rows.filter((r) => cardMatches(key, r));
}

/**
 * 상품 검색(2026-12-15). 검색어와 데이터에 같은 정규화를 쓴다:
 *   NFKC(전각 → 반각, 한글 NFD → NFC) → 폭 없는 공백(U+200B~U+200D, U+FEFF) 제거 → 공백 제거 → 소문자
 * 정규화한 검색어가 빈 문자열이면 검색하지 않는다(모든 행 통과).
 */
export function normalizeQuery(s: string | null | undefined): string {
  if (s === null || s === undefined) return "";
  return String(s).normalize("NFKC").replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, "").replace(/\s+/g, "").toLowerCase();
}
/** 검색이 보는 칸: 이름 · 머리표 뺀 이름 · 바코드 · 상품코드 · SKU · 공급사 · 구성 */
export const SEARCH_FIELDS = ["name", "bare_name", "barcode", "product_code", "sku_no", "supplier", "component"] as const;
export type InvSearchable = Partial<Pick<InventoryRow, (typeof SEARCH_FIELDS)[number]>>;
// 행마다 정규화한 칸을 한 번만 만든다(행 객체는 응답에서 받은 그대로 바뀌지 않는다). 칸 사이는 줄바꿈으로 이어
// 칸 경계를 넘는 일치가 생기지 않게 한다(정규화한 검색어에는 공백·줄바꿈이 없다)
const haystackCache = new WeakMap<object, string>();
function haystackOf(row: InvSearchable): string {
  const hit = haystackCache.get(row);
  if (hit !== undefined) return hit;
  const s = SEARCH_FIELDS.map((k) => normalizeQuery(row[k] as string | null | undefined)).join("\n");
  haystackCache.set(row, s);
  return s;
}
/** 한 행이 검색어에 걸리는가. q 는 사용자가 친 그대로 넘겨도 되고 정규화한 값이어도 된다 */
export function matchesQuery(row: InvSearchable, q: string): boolean {
  const needle = normalizeQuery(q);
  if (!needle) return true;
  return haystackOf(row).includes(needle);
}
/** 검색어에 걸리는 행(넘겨받은 순서 그대로). 검색어가 비면 그대로 돌려준다 */
export function filterByQuery<T extends InvSearchable>(rows: readonly T[], q: string): readonly T[] {
  const needle = normalizeQuery(q);
  if (!needle) return rows;
  return rows.filter((r) => haystackOf(r).includes(needle));
}

const BRANDS: InvBrand[] = ["nutty", "saip", "ironpet", "other"];
export function buildCards(rows: readonly InventoryRow[]): InventoryCards {
  const counts = Object.fromEntries(Object.keys(STATUS_LABEL).map((k) => [k, 0])) as Record<InvStatus, number>;
  const byBrand = Object.fromEntries(BRANDS.map((b) => [b, 0])) as Record<InvBrand, number>;
  const missByBrand = Object.fromEntries(BRANDS.map((b) => [b, 0])) as Record<InvBrand, number>;
  let total = 0;
  let missing = 0;
  for (const r of rows) {
    counts[r.status] += 1;
    if (r.status === "excluded") continue;
    if (r.value !== null) { total += r.value; byBrand[r.brand] += r.value; }
    else if (r.total_stock > 0) { missing += 1; missByBrand[r.brand] += 1; }
  }
  const heldOf = (st: InvStatus) => rows.filter((r) => r.held && r.status === st).length;
  const card = {
    soldout: filterByCard(rows, "soldout").length,
    order: filterByCard(rows, "order").length,
    soon: filterByCard(rows, "soon").length,
    restock: filterByCard(rows, "restock").length,
    over: filterByCard(rows, "over").length,
    late: counts.late,
    incoming: counts.incoming,
    held_soldout: heldOf("soldout"),
    held_order: heldOf("order"),
  };
  return { counts, card, value_total: total, value_by_brand: byBrand, missing_cost: missing, missing_cost_by_brand: missByBrand };
}

/** 예상 소진 점선: 오늘 가용에서 하루 출고만큼 줄어 0 이 되는 날까지(축 끝을 넘으면 축 끝에서 멈춤) */
export function forecastLine(start: string, stock: number, perDay: number, maxDays: number): { date: string; value: number }[] {
  if (!(perDay > 0) || stock <= 0) return [];
  const days = Math.min(Math.ceil(stock / perDay), maxDays);
  const out: { date: string; value: number }[] = [];
  for (let i = 0; i <= days; i += 1) out.push({ date: addDays(start, i), value: Math.max(0, Math.round((stock - perDay * i) * 10) / 10) });
  return out;
}

// ── 원가: 시트 「2026 재고·출고 통합관리」 가 정본 (2026-11-10 김호 결정) ──
// 탭마다 머리글 「원가」 열(사입 탭 R, 너티 탭 P), 닥터레이 탭은 B 제품명 · C 공급가. 배송비 줄은 원가가 아니다.
// 시트 상품명 ↔ 위킵 SKU: 상품명(띄어쓰기·탭 무시) → 바코드(B열) → B열이 위킵 SKU 번호 순으로 맞춘다.
// 맞춘 원가는 DB 표 inventory_costs 에 넣고(docs/sql/2026-11-10-inventory.sql 시드), 시트 은퇴 뒤에는 설정 > 재고 > 원가에서 고친다.
// 이 표에 없으면 「원가 없음」. 대시보드 product_costs 로 대신 채우지 않는다.

export interface SheetCostRow { tab: string; cell: string; name: string; barcode: string | null; cost: number }
export interface SkuCostRow { cost_key: string; sku_no: string | null; product_name: string; cost: number; source: string | null; note?: string | null }

const colLetter = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
const parseWon = (v: unknown): number | null => {
  const n = Number(String(v ?? "").replace(/[,\s원]/g, ""));
  return Number.isFinite(n) && String(v ?? "").trim() !== "" ? n : null;
};

/** 시트 탭 값({탭: 행[]}) → 원가 줄. lawdate(위킵 원본) 탭은 건너뛴다 */
export function extractSheetCosts(tabs: Readonly<Record<string, readonly (readonly string[])[]>>): SheetCostRow[] {
  const out: SheetCostRow[] = [];
  for (const [tab, rows] of Object.entries(tabs)) {
    if (tab.startsWith("lawdate")) continue;
    const headIdx = rows.slice(0, 6).findIndex((r) => (r || []).some((c) => c === "원가" || c === "공급가"));
    if (headIdx < 0) continue;
    const head = rows[headIdx];
    const costCol = head.findIndex((c) => c === "원가" || c === "공급가");
    const nameCol = head.indexOf("제품명") >= 0 ? head.indexOf("제품명") : tab === "너티" ? 0 : 2;
    const barcodeCol = tab === "너티" || head.indexOf("제품명") >= 0 ? -1 : 1;
    rows.slice(headIdx + 1).forEach((r, i) => {
      const name = String(r?.[nameCol] ?? "").trim();
      const cost = parseWon(r?.[costCol]);
      if (!name || cost === null || cost < 0 || /배송비/.test(name)) return;
      const bc = barcodeCol >= 0 ? String(r?.[barcodeCol] ?? "").trim() : "";
      out.push({ tab, cell: `${colLetter(costCol)}${headIdx + 2 + i}`, name, barcode: bc || null, cost });
    });
  }
  return out;
}

/** 시트 원가 줄 → 위킵 SKU. 못 맞춘 줄과 같은 SKU 에 두 번 맞은 줄은 unmatched 로 */
export function matchSheetCosts(rows: readonly SheetCostRow[], snapshot: readonly { sku_no: string; product_name: string; barcode?: string | null }[]): {
  matched: (SkuCostRow & { how: string })[];
  unmatched: (SheetCostRow & { reason: string })[];
} {
  const byName = new Map(snapshot.map((s) => [nameKey(s.product_name), s]));
  const byBarcode = new Map<string, typeof snapshot[number]>();
  for (const s of snapshot) if (s.barcode && s.barcode !== "-" && !byBarcode.has(s.barcode)) byBarcode.set(s.barcode, s);
  const bySku = new Map(snapshot.map((s) => [s.sku_no, s]));
  const used = new Set<string>();
  const matched: (SkuCostRow & { how: string })[] = [];
  const unmatched: (SheetCostRow & { reason: string })[] = [];
  for (const r of rows) {
    let hit = byName.get(nameKey(r.name));
    let how = "상품명";
    if (!hit && r.barcode) { hit = byBarcode.get(r.barcode); how = "바코드"; }
    if (!hit && r.barcode) { hit = bySku.get(r.barcode); how = "SKU 번호"; }
    const source = `sheet:${r.tab}!${r.cell}`;
    if (!hit) { unmatched.push({ ...r, reason: "위킵 상품명·바코드와 짝 없음" }); continue; }
    if (used.has(hit.sku_no)) { unmatched.push({ ...r, reason: `같은 위킵 SKU(${hit.product_name})에 이미 다른 줄이 맞음` }); continue; }
    used.add(hit.sku_no);
    matched.push({ cost_key: hit.sku_no, sku_no: hit.sku_no, product_name: hit.product_name, cost: r.cost, source, how,
      note: nameKey(r.name) === nameKey(hit.product_name) ? null : `시트 이름 「${r.name}」` });
  }
  return { matched, unmatched };
}

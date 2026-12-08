// 재고 화면 「시트처럼」 보기 (2026-12-08 김호 「만들어」). 회의에서 옛 구글시트 「2026 재고·출고 통합관리」 대신 띄우는 단순 표.
// 이 파일은 순수 함수만: 칸 목록 · 용량 떼기·환산 · 제품 순서 정렬 · 머리 눌러 정렬 · 빈 칸 숨김 · 브랜드 구분 줄.
// 그리기는 src/components/inventory/sheet-table.tsx. 시험은 scripts/tests/inventory-sheet.test.mjs.
// node 시험이 이 파일을 직접 읽으므로 @/ 별칭 없이 상대 경로로 import 한다.
import { splitSizeTail, inBrandTab, supplierFromName, type BrandTab, type InventoryRow, type InvStatus } from "./inventory";
import type { SkuExpiry } from "./inventory-expiry";

/** 시트 보기 한 줄이 읽는 칸. 응답 행(InventoryRowX)은 expiry 가 붙어 있다 */
export type SheetRow = InventoryRow & { expiry?: SkuExpiry | null };

/** 칸 키. 순서 = 화면 순서(시트 순서 참고) */
export const SHEET_COLS = [
  "status", "name", "size", "perDay", "wekeep", "coupang", "transit", "incoming",
  "runway", "stockout", "scale", "cost", "value", "expiry",
] as const;
export type SheetColKey = (typeof SHEET_COLS)[number];

export const SHEET_COL_LABEL: Record<SheetColKey, string> = {
  status: "상태", name: "상품명", size: "용량", perDay: "하루 출고", wekeep: "위킵 재고", coupang: "쿠팡", transit: "이동·내부",
  incoming: "입고 예정", runway: "남은 날", stockout: "소진일", scale: "판매 규모", cost: "원가", value: "재고 가치", expiry: "유통기한",
};

/** 늘 보이는 칸. 나머지는 지금 탭에서 전부 0·빈 칸이면 숨긴다 */
export const SHEET_ALWAYS: readonly SheetColKey[] = ["status", "name", "perDay", "wekeep", "runway", "stockout"];

/** 머리를 처음 눌렀을 때 방향. 양은 큰 것부터, 남은 날·날짜·이름은 작은(이른) 것부터 */
export const SHEET_FIRST_DIR: Record<SheetColKey, "asc" | "desc"> = {
  status: "asc", name: "asc", size: "asc", perDay: "desc", wekeep: "desc", coupang: "desc", transit: "desc", incoming: "desc",
  runway: "asc", stockout: "asc", scale: "desc", cost: "desc", value: "desc", expiry: "asc",
};

export interface SheetSort { key: SheetColKey; dir: "asc" | "desc" }

/**
 * 머리 누름: 다른 칸 → 그 칸의 처음 방향 · 같은 칸 처음 방향 → 반대 · 반대 → 제품 순서(null)로 돌아감
 */
export function nextSheetSort(current: SheetSort | null, key: SheetColKey): SheetSort | null {
  const first = SHEET_FIRST_DIR[key];
  if (!current || current.key !== key) return { key, dir: first };
  if (current.dir === first) return { key, dir: first === "asc" ? "desc" : "asc" };
  return null;
}

// ── 용량 ──
const WEIGHT_RE = /(\d[\d.,]*)\s*(kg|mg|ml|g|l)(?![a-z])/i;
// 묶음 수: 단위 뒤에 한글·영문이 더 붙으면(「3개월」) 묶음이 아니다
const COUNT_RE = /(?:[x×*]\s*(\d+))|(?:(\d+)\s*(?:개입|개|매|입|본입|봉|팩|포|정|캔|병|박스|칸|세트|ea)(?![a-z가-힣]))/i;

/** 「1,000」 = 천(쉼표 뒤 세 자리), 「1,5」 = 1.5(쉼표 소수, 유럽식 표기) */
export function parseSizeNumber(raw: string): number {
  const t = String(raw ?? "").replace(/[.,]+$/, "");
  const n = /,\d{3}(?!\d)/.test(t) ? t.replace(/,/g, "") : t.replace(/,/g, ".");
  return Number(n);
}
const UNIT_TO_BASE: Record<string, number> = { kg: 1000, g: 1, mg: 0.001, l: 1000, ml: 1 };

/** 용량 토막(「2.5kg」 「1,5kg」 「미니 2.5kg」 「50g 5개」 「(미디움) 12kg」) → 비교용 숫자. 무게·부피는 g·ml 로, 묶음 수는 따로. 못 읽으면 null */
export function parseSize(tail: string): { amount: number | null; count: number | null } {
  const s = String(tail ?? "");
  const w = s.match(WEIGHT_RE);
  const amount = w ? parseSizeNumber(w[1]) * (UNIT_TO_BASE[w[2].toLowerCase()] ?? 1) : null;
  // 괄호 토막(「(3개월)」 「(미디움)」)은 묶음 수로 읽지 않는다
  const rest = (w ? s.replace(w[0], " ") : s).replace(/\([^()]*\)/g, " ");
  const c = rest.match(COUNT_RE);
  const count = c ? Number(c[1] ?? c[2]) : null;
  return { amount: amount !== null && Number.isFinite(amount) ? amount : null, count: count !== null && Number.isFinite(count) ? count : null };
}

/** 상품명 → 제품명(용량 뗀 앞 이름) + 용량 토막. src/lib/inventory.ts splitSizeTail 그대로 */
export function sheetName(row: Pick<InventoryRow, "bare_name" | "name">): { head: string; size: string } {
  const { head, tail } = splitSizeTail(row.bare_name || row.name);
  return { head, size: tail };
}

/**
 * 정렬에만 쓰는 제품명: 맨 앞 공급사 이름(「파미나 」, src/lib/inventory.ts supplierFromName 목록)과 라인 표기 「N&D 」를 뗀다.
 * 위킵 이름이 「파미나 N&D 펌킨 독 …」과 「펌킨 독 …」으로 섞여 있어 같은 제품이 「파」와 「펌」으로 갈리던 것(2026-12-08 실데이터).
 * 화면 글자는 그대로 둔다
 */
export function sheetSortHead(head: string): string {
  let s = String(head ?? "").trim();
  const sup = supplierFromName(s);
  // 낱말 경계: 공급사 이름 뒤가 공백·끝이거나 바로 「N&D」가 붙을 때만 뗀다(「파미나스」 같은 다른 낱말은 그대로)
  if (sup) {
    const rest = s.slice(sup.length);
    if (rest === "" || /^\s/.test(rest) || /^N&D/i.test(rest)) s = rest.trim();
  }
  // 「N&D 펌킨」 · 「N&D펌킨」(붙여 씀) 둘 다. 뒤가 영문·숫자면 다른 낱말이라 두지 않는다
  return s.replace(/^N&D(?![a-z0-9])\s*/i, "").trim();
}

const collator = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });

/** 용량 작은 순: 무게·부피 → 묶음 수 → 글자. 숫자가 없는 용량은 뒤 */
export function compareSize(a: string, b: string): number {
  const pa = parseSize(a);
  const pb = parseSize(b);
  const num = (x: number | null, y: number | null) => (x === y ? 0 : x === null ? 1 : y === null ? -1 : x - y);
  return num(pa.amount, pb.amount) || num(pa.count ?? 1, pb.count ?? 1) || collator.compare(a, b);
}

// ── 브랜드 구분 ──
/** 행이 드는 브랜드 탭(「전체」 말고 첫 번째). tabs = buildBrandTabs 결과, own = ownSaipTabs(tabs) */
export function sheetBrandTab(row: Pick<InventoryRow, "brand" | "supplier">, tabs: readonly BrandTab[], own: readonly string[]): { key: string; label: string; order: number } {
  const i = tabs.findIndex((t) => t.key !== "all" && inBrandTab(row, t.key, own));
  return i < 0 ? { key: "?", label: "기타", order: tabs.length } : { key: tabs[i].key, label: tabs[i].label, order: i };
}

/** 보류·판정 제외: 표 맨 아래에 흐리게 */
export const isSheetMuted = (r: Pick<InventoryRow, "held" | "status">) => r.held || r.status === "excluded";

/** 상태 칸 정렬 순서: 급한 것부터 */
const STATUS_ORDER: Record<InvStatus, number> = {
  late: 0, soldout: 1, order: 2, restock: 3, soon: 4, incoming: 5, unknown: 6, ok: 7, over: 8, nomove: 9, excluded: 10,
};

/** 칸 정렬 값. null = 빈 칸(방향과 무관하게 맨 뒤) */
export function sheetSortValue(r: SheetRow, key: SheetColKey): number | string | null {
  switch (key) {
    case "status": return STATUS_ORDER[r.status];
    case "name": return sheetSortHead(sheetName(r).head);
    case "size": return sheetName(r).size || null;
    case "perDay": return r.speed.unknown ? null : r.speed.perDay;
    case "wekeep": return r.available;
    case "coupang": return r.coupang;
    case "transit": return r.transit === null && r.internal === null ? null : (r.transit ?? 0) + (r.internal ?? 0);
    case "incoming": return r.incoming ? r.incoming.qty : null;
    case "runway": return r.runway;
    case "stockout": return r.stockout_date;
    case "scale": return r.scale.value;
    case "cost": return r.unit_cost;
    case "value": return r.total_stock <= 0 ? null : r.value;
    case "expiry": return sheetExpiryDate(r);
  }
}

/** 제품 순서: 브랜드(탭 순서) → 제품명(sheetSortHead) → 용량 작은 순 → 전체 이름 */
export function compareProductOrder(a: SheetRow, b: SheetRow, brandOrder: (r: SheetRow) => number): number {
  const ba = brandOrder(a);
  const bb = brandOrder(b);
  if (ba !== bb) return ba - bb;
  const na = sheetName(a);
  const nb = sheetName(b);
  return collator.compare(sheetSortHead(na.head), sheetSortHead(nb.head)) || compareSize(na.size, nb.size) || collator.compare(a.name, b.name) || collator.compare(a.sku_no, b.sku_no);
}

/**
 * 시트 보기 정렬. 보류·판정 제외는 어떤 정렬에서도 맨 아래. sort 가 없으면 제품 순서.
 * 칸 정렬은 빈 값(null)을 방향과 무관하게 뒤로 보내고, 같은 값은 제품 순서로 가른다. 원래 배열은 바꾸지 않는다
 */
export function sortSheetRows<T extends SheetRow>(rows: readonly T[], sort: SheetSort | null, brandOrder: (r: SheetRow) => number): T[] {
  return [...rows].sort((a, b) => {
    const ma = isSheetMuted(a) ? 1 : 0;
    const mb = isSheetMuted(b) ? 1 : 0;
    if (ma !== mb) return ma - mb;
    if (sort) {
      const va = sheetSortValue(a, sort.key);
      const vb = sheetSortValue(b, sort.key);
      if (va === null && vb !== null) return 1;
      if (vb === null && va !== null) return -1;
      if (va !== null && vb !== null && va !== vb) {
        const c = sort.key === "size" ? compareSize(String(va), String(vb))
          : typeof va === "number" && typeof vb === "number" ? va - vb : collator.compare(String(va), String(vb));
        if (c !== 0) return sort.dir === "asc" ? c : -c;
      }
    }
    return compareProductOrder(a, b, brandOrder);
  });
}

/**
 * 유통기한 칸에 보이는 날짜: 지금 출고분(primary), 없으면 기존 재고가 먼저 나가는 입고분(incoming).
 * 「제품별」 ExpiryCell 과 같은 판정(입고분만 있어도 칸에 보인다)
 */
export function sheetExpiryDate(r: Pick<SheetRow, "expiry">): string | null {
  return r.expiry?.primary?.expiry ?? r.expiry?.incoming?.expiry ?? null;
}

// ── 빈 칸 숨김 ──
/**
 * 칸이 이 행에서 「값 있음」인가. 0 과 빈칸은 없음. 예외:
 * 쿠팡은 값이 0 이어도(쿠팡 재고 소진) 미입력(너티)이어도 알려야 할 값이라 있음, 입고 중만 있어도 있음
 */
export function sheetCellFilled(r: SheetRow, key: SheetColKey): boolean {
  switch (key) {
    case "size": return sheetName(r).size !== "";
    case "coupang": return r.coupang !== null || r.coupang_missing || (r.coupang_inbound ?? 0) > 0;
    case "transit": return (r.transit ?? 0) + (r.internal ?? 0) !== 0;
    case "incoming": return !!r.incoming && r.incoming.qty !== 0;
    case "scale": return r.scale.pool !== null || r.scale.grade !== null;
    case "cost": return r.unit_cost !== null && r.unit_cost !== 0;
    case "value": return r.total_stock > 0 && r.value !== null && r.value !== 0;
    case "expiry": return sheetExpiryDate(r) !== null;
    default: return true;
  }
}

/**
 * 지금 탭에서 전부 0·빈 칸이라 숨길 칸(화면 순서). 카드 필터를 걸기 전의 탭 행으로 계산해야 필터를 누를 때 칸이 튀지 않는다.
 * 행이 없으면 아무것도 숨기지 않는다
 */
export function hiddenSheetCols(rows: readonly SheetRow[]): SheetColKey[] {
  if (rows.length === 0) return [];
  return SHEET_COLS.filter((k) => !SHEET_ALWAYS.includes(k) && !rows.some((r) => sheetCellFilled(r, k)));
}

// ── 구분 줄 ──
export type SheetItem<T> =
  | { kind: "brand"; key: string; label: string; count: number }
  | { kind: "muted"; count: number }
  | { kind: "row"; row: T };

/**
 * 정렬된 행 사이에 구분 줄을 끼운다. brands = true(전체 탭 · 제품 순서)면 브랜드가 바뀌는 곳에 브랜드 이름 줄,
 * 보류·판정 제외가 시작되는 곳에는 늘 「보류·판정 제외」 줄. 보류 묶음 안에서는 브랜드 줄을 다시 넣지 않는다
 */
export function sheetItems<T extends SheetRow>(sorted: readonly T[], brands: boolean, brandOf: (r: SheetRow) => { key: string; label: string }): SheetItem<T>[] {
  const out: SheetItem<T>[] = [];
  const live = sorted.filter((r) => !isSheetMuted(r));
  const muted = sorted.length - live.length;
  let last: string | null = null;
  for (const r of live) {
    if (brands) {
      const b = brandOf(r);
      if (b.key !== last) {
        out.push({ kind: "brand", key: b.key, label: b.label, count: live.filter((x) => brandOf(x).key === b.key).length });
        last = b.key;
      }
    }
    out.push({ kind: "row", row: r });
  }
  if (muted > 0) {
    out.push({ kind: "muted", count: muted });
    for (const r of sorted) if (isSheetMuted(r)) out.push({ kind: "row", row: r });
  }
  return out;
}

/** 탭을 바꿔 정렬하던 칸이 숨으면 제품 순서로 돌아간다(숨은 칸 정렬이 남아 순서가 설명되지 않는 것을 막음) */
export function sheetSortFor(sort: SheetSort | null, hidden: readonly SheetColKey[]): SheetSort | null {
  return sort && hidden.includes(sort.key) ? null : sort;
}

// ── 고른 보기 기억 ──
/** 재고 화면 보기. localStorage 「inventory.view」 에 기억한다 */
export type InvView = "product" | "sheet" | "options" | "price";
export const INV_VIEW_KEY = "inventory.view";
export const INV_VIEWS: readonly InvView[] = ["product", "sheet", "options", "price"];
/** 저장된 값 → 보기. 모르는 값·빈 값이면 null(기본 보기 그대로) */
export function parseInvView(v: unknown): InvView | null {
  return typeof v === "string" && (INV_VIEWS as readonly string[]).includes(v) ? (v as InvView) : null;
}

"use client";

// 재고 화면 「시트처럼」 보기 (2026-12-08 김호 「만들어」). 회의에서 옛 구글시트 「2026 재고·출고 통합관리」 대신 띄우는 단순 표.
//   위 카드 일곱 장 → 한 줄 요약(SheetSummary, 숫자를 누르면 기존 카드 필터) · 한 상품 한 줄(높이 고정) · 머리 고정 ·
//   제품 순서(브랜드 → 제품명 → 용량) 기본 정렬, 머리 누르면 그 칸 정렬 · 지금 탭에서 전부 0·빈 칸인 칸은 숨김 · 남은 날 막대 없음.
// 계산(정렬·칸 숨김·용량 떼기·구분 줄)은 src/lib/inventory-sheet.ts. 문구를 바꾸면 src/lib/guides/screens/inventory.ts 도 고친다.
// 가로 스크롤과 머리 고정을 같이 쓰려고 머리와 본문을 나눴다: 머리는 화면 위에 붙고(sticky), 본문을 가로로 밀면 머리도 같은 만큼 민다.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  STATUS_LABEL, BRAND_LABEL, RATE_DAYS, RATE_DAYS_WIDE, MIN_STOCK_DAYS, SCALE_LABEL,
  type BrandTab, type InvBrand, type InvCardKey, type InventoryCards, type InventoryRow,
} from "@/lib/inventory";
import {
  SHEET_COLS, SHEET_COL_LABEL, hiddenSheetCols, nextSheetSort, sheetBrandTab, sheetItems, sheetName, sortSheetRows, isSheetMuted, sheetSortFor,
  type SheetColKey, type SheetSort,
} from "@/lib/inventory-sheet";
import { kstMonthDayTime } from "@/lib/date";
import { expiryTitle } from "./expiry-cell";
import { EXPIRY_TONE, RECHECK_TONE, SCALE_TONE, STATUS_TONE, coupangText, coupangTitle, fmtInt, fmtManWon, fmtSpeed, md, scaleTitle, type InventoryRowX } from "./inventory-ui";
import { InventoryDetail } from "./inventory-detail";

/**
 * 칸 너비(px). 상품명만 늘어난다. 상태·상품명은 가로로 밀어도 왼쪽에 붙어 있다.
 * 숫자·상태가 말줄임으로 잘리지 않을 폭(검수 L5): 상태 「쿠팡 입고 요청」, 입고 예정 「1,200 · 12-20」, 재고 가치 1억대 「123,456,789」.
 * 상품명이 1440 전체 탭에서 230px 이상 되게(검수 회귀, 2026-12-08): 판매 규모 머리 「규모」 40, 유통기한은 배지 대신 짧은 표기 104
 * (「≈」 추정 · 「↻」 재확인 · 「+」 입고분 더 있음 · 회색 「입고분 날짜」 = 기존 재고 먼저), 용량은 말 토막을 작게 80,
 * 쿠팡 옵션 품절·임박 표시는 상품명 뒤에서 쿠팡 칸 숫자 앞 「●N」 으로 옮김
 */
const COL_W: Record<Exclude<SheetColKey, "name">, number> = {
  status: 104, size: 80, perDay: 64, wekeep: 64, coupang: 60, transit: 60, incoming: 108,
  runway: 56, stockout: 56, scale: 40, cost: 76, value: 96, expiry: 104,
};
/** 머리에 쓰는 짧은 이름(정렬 표시·숨긴 칸 목록은 SHEET_COL_LABEL 원래 이름). 풍선말에 원래 이름 */
const HEAD_SHORT: Partial<Record<SheetColKey, string>> = { scale: "규모" };
const NAME_MIN = 150;
const GAP = 6;
const PAD_X = 12;
const NUMERIC: readonly SheetColKey[] = ["perDay", "wekeep", "coupang", "transit", "incoming", "runway", "stockout", "scale", "cost", "value", "expiry"];

function gridTemplate(cols: readonly SheetColKey[]): { template: string; minWidth: number } {
  const template = cols.map((k) => (k === "name" ? `minmax(${NAME_MIN}px,1fr)` : `${COL_W[k]}px`)).join(" ");
  const minWidth = cols.reduce((a, k) => a + (k === "name" ? NAME_MIN : COL_W[k]), 0) + GAP * (cols.length - 1) + PAD_X * 2;
  return { template, minWidth };
}

/**
 * 상태·상품명 왼쪽 고정 위치. 두 칸 배경이 틈 없이 이어지게 상태 칸은 왼쪽 여백(PAD_X 12px)만큼(-ml-3 pl-3),
 * 상품명 칸은 칸 사이(GAP 6px)만큼(-ml-1.5 pl-1.5) 왼쪽으로 늘린다. 둘 중 하나를 바꾸면 이 값도 같이
 */
const STICKY_LEFT: Partial<Record<SheetColKey, number>> = { status: 0, name: PAD_X + COL_W.status };
const STICKY_PAD: Partial<Record<SheetColKey, string>> = { status: "-ml-3 pl-3", name: "-ml-1.5 pl-1.5" };

// ── 한 줄 요약 ──
type ReadyData = { as_of: string | null; daily_through: string | null; coupang_rg?: { date: string; fresh: boolean } | null;
  expiry_ledger?: { pulled_at: string | null } | null; expiry_error?: string | null; rows: readonly unknown[] };

const SUMMARY_KEYS: readonly InvCardKey[] = ["soldout", "order", "soon", "restock", "over"];

export function SheetSummary({ cards, cardFilter, onPick, data, loading, onRefresh }: {
  cards: InventoryCards; cardFilter: InvCardKey | null; onPick: (k: InvCardKey) => void; data: ReadyData; loading: boolean; onRefresh: () => void;
}) {
  const brands = (Object.keys(cards.value_by_brand) as InvBrand[]).filter((b) => cards.value_by_brand[b] > 0);
  const valueTitle = `원가 × 재고 합. 원가 없는 상품 ${cards.missing_cost}개는 빠짐\n${brands.map((b) => `${BRAND_LABEL[b]} ${fmtManWon(cards.value_by_brand[b])}`).join("\n")}`;
  const held = (k: InvCardKey) => (k === "soldout" ? cards.card.held_soldout : k === "order" ? cards.card.held_order : 0);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card px-3 py-1.5">
      <div data-tour="inventory-cards" className="flex flex-wrap items-center gap-x-1 gap-y-1 text-[13px]">
        {SUMMARY_KEYS.map((k, i) => {
          const n = cards.card[k];
          const t = STATUS_TONE[k];
          const active = cardFilter === k;
          const h = held(k);
          return (
            <Fragment key={k}>
              {i > 0 && <span aria-hidden className="text-muted-foreground">·</span>}
              <button type="button" onClick={() => onPick(k)} aria-pressed={active} disabled={n === 0 && !active}
                title={`${active ? "다시 누르면 필터 해제" : n === 0 ? `${STATUS_LABEL[k]} 0개` : `누르면 아래 표에서 ${STATUS_LABEL[k]}만 봅니다`}${h ? ` · 보류 ${h}개 제외` : ""}`}
                className="inline-flex items-baseline gap-1 rounded px-1.5 py-0.5 border hover:bg-muted/60 disabled:hover:bg-transparent disabled:cursor-default focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={active ? { color: t.color, background: t.surface, borderColor: t.color } : { borderColor: "transparent" }}>
                <span style={{ color: n > 0 || active ? t.color : "var(--muted-foreground)" }}>{STATUS_LABEL[k]}</span>
                <b className="num">{n}</b>
              </button>
            </Fragment>
          );
        })}
        <span aria-hidden className="text-muted-foreground">·</span>
        <span data-tour="inventory-value-card" className="px-1.5" title={valueTitle}>
          <span className="text-muted-foreground">재고 가치</span> <b className="num">{fmtManWon(cards.value_total)}</b>
        </span>
      </div>
      <div data-tour="inventory-freshness" className="ml-auto flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
        <span title="위킵 재고 기준일">위킵 <b className="num text-foreground">{md(data.as_of)}</b></span>
        <span title="날짜별 입고·출고가 들어온 마지막 날">입출고 <b className="num text-foreground">{md(data.daily_through)}</b>까지</span>
        <span title="쿠팡 로켓그로스 재고 기준일">쿠팡 <b className="num text-foreground">{data.coupang_rg ? md(data.coupang_rg.date) : "없음"}</b>{data.coupang_rg && !data.coupang_rg.fresh ? "(오래됨)" : ""}</span>
        {data.expiry_error
          ? <span style={{ color: "var(--sig-warn)" }} title={data.expiry_error}>유통기한 못 읽음</span>
          : data.expiry_ledger && <span title="유통기한 원장을 받아 온 시각">유통기한 <b className="num text-foreground">{kstMonthDayTime(data.expiry_ledger.pulled_at, "시각 없음")}</b></span>}
        <span>상품 <b className="num text-foreground">{data.rows.length}</b></span>
        <button type="button" onClick={onRefresh} disabled={loading} className="px-1.5 py-0.5 rounded border bg-card hover:bg-muted disabled:opacity-50">
          {loading ? "읽는 중" : "새로 읽기"}
        </button>
      </div>
    </div>
  );
}

// ── 표 ──
export function SheetTable({ rows, tabRows, tabs, own, activeTab, asOf }: {
  /** 카드 필터까지 건 행 */
  rows: readonly InventoryRowX[];
  /** 카드 필터 전 탭 행(빈 칸 숨김 기준. 필터를 눌러도 칸이 튀지 않게) */
  tabRows: readonly InventoryRowX[];
  tabs: readonly BrandTab[]; own: readonly string[]; activeTab: string; asOf: string | null;
}) {
  const [sortState, setSort] = useState<SheetSort | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const hidden = useMemo(() => hiddenSheetCols(tabRows), [tabRows]);
  // 탭을 바꿔 정렬하던 칸이 숨으면 제품 순서로 되돌린다(검수 L6). 그리는 값은 바로 거르고 상태도 비운다
  const sort = sheetSortFor(sortState, hidden);
  useEffect(() => { if (sortState && !sort) setSort(null); }, [sortState, sort]);
  const cols = useMemo(() => SHEET_COLS.filter((k) => !hidden.includes(k)), [hidden]);
  const { template, minWidth } = useMemo(() => gridTemplate(cols), [cols]);
  const brandOf = useCallback((r: InventoryRow) => sheetBrandTab(r, tabs, own), [tabs, own]);
  const items = useMemo(() => {
    const sorted = sortSheetRows(rows, sort, (r) => brandOf(r).order);
    return sheetItems(sorted, activeTab === "all" && sort === null, brandOf);
  }, [rows, sort, brandOf, activeTab]);

  // 머리와 본문 가로 위치 맞추기 + 상세 칸 너비(보이는 폭) 재기
  const head = useRef<HTMLDivElement | null>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const [visW, setVisW] = useState<number | null>(null);
  // 양방향(검수 M3): 본문을 밀면 머리, 머리를 밀면(가로 휠·터치패드) 본문. 값이 같으면 쓰지 않아 서로 다시 부르는 고리가 없다
  const syncFrom = useCallback((from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (from && to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
  }, []);
  const onBodyScroll = useCallback(() => syncFrom(body.current, head.current), [syncFrom]);
  const onHeadScroll = useCallback(() => syncFrom(head.current, body.current), [syncFrom]);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setVisW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const grid: CSSProperties = { gridTemplateColumns: template, minWidth, columnGap: GAP, paddingLeft: PAD_X, paddingRight: PAD_X };
  let firstRow = true;

  return (
    <div className="rounded-xl border bg-card">
      <div data-tour="inventory-sheet" className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1 text-[11px] text-muted-foreground border-b">
        <span>
          정렬 <b className="text-foreground">{sort ? `${SHEET_COL_LABEL[sort.key]} ${sort.dir === "asc" ? "▲" : "▼"}` : "제품 순서"}</b>
          {sort && <button type="button" onClick={() => setSort(null)} className="ml-1.5 underline underline-offset-2 hover:text-foreground">제품 순서로</button>}
          {!sort && <span> (브랜드 → 제품명 → 용량 작은 순 · 머리를 누르면 그 칸으로 정렬)</span>}
        </span>
        {hidden.length > 0 && <span title="지금 탭에서 모든 상품이 0 이거나 비어 있는 칸">숨긴 칸: {hidden.map((k) => SHEET_COL_LABEL[k]).join(", ")}</span>}
        {visW !== null && visW < minWidth && <span>옆으로 밀면 칸이 더 있습니다(상태·상품명은 왼쪽에 고정)</span>}
        <span className="ml-auto num">{rows.length}개</span>
      </div>

      {/* 머리: 화면 위에 붙는다. 가로 위치는 본문과 양방향으로 맞춘다(머리 스크롤바는 숨김) */}
      <div ref={head} onScroll={onHeadScroll}
        className="sticky top-0 z-20 overflow-x-auto overscroll-x-contain bg-muted border-b [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="grid items-center h-8 text-[12px] text-muted-foreground" style={grid}>
          {cols.map((k) => {
            const on = sort?.key === k;
            return (
              <button key={k} type="button" aria-pressed={on}
                onClick={() => setSort((s) => nextSheetSort(s, k))}
                title={headTitle(k)}
                className={`h-full flex items-center gap-0.5 whitespace-nowrap hover:text-foreground ${NUMERIC.includes(k) ? "justify-end" : "justify-start"} ${on ? "text-foreground font-semibold" : ""} ${k in STICKY_LEFT ? `sticky z-10 bg-muted ${STICKY_PAD[k]}` : ""}`}
                style={k in STICKY_LEFT ? { left: STICKY_LEFT[k] } : undefined}>
                {HEAD_SHORT[k] ?? SHEET_COL_LABEL[k]}
                <span aria-hidden className="text-[10px] w-2">{on ? (sort!.dir === "asc" ? "▲" : "▼") : ""}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div ref={body} onScroll={onBodyScroll} className="overflow-x-auto">
        <div style={{ minWidth }}>
          {items.length === 0 && <p className="px-3 py-3 text-[13px] text-muted-foreground">해당 상품 없음</p>}
          {items.map((it) => {
            if (it.kind === "brand") {
              return <Divider key={`b:${it.key}`} width={visW}>{it.label} <span className="num font-normal text-muted-foreground">{it.count}</span></Divider>;
            }
            if (it.kind === "muted") {
              return <Divider key="muted" width={visW} muted>보류·판정 제외 <span className="num font-normal">{it.count}</span>
                <span className="font-normal"> · 안 팔려 발주를 끊었을 수 있는 것과 부자재·판매 중지</span></Divider>;
            }
            const r = it.row;
            const isFirst = firstRow;
            firstRow = false;
            const active = selected === r.sku_no;
            return (
              <Fragment key={r.sku_no}>
                <SheetRowView row={r} cols={cols} grid={grid} first={isFirst} active={active}
                  onClick={() => setSelected((s) => (s === r.sku_no ? null : r.sku_no))} />
                {active && (
                  <div className="sticky left-0" style={visW ? { width: visW } : undefined}>
                    <InventoryDetail row={r} asOf={asOf} />
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function headTitle(k: SheetColKey): string | undefined {
  switch (k) {
    case "perDay": return `최근 ${RATE_DAYS}일 중 재고 있던 날의 위킵 출고 평균(발주서와 같은 기준). 그런 날이 ${MIN_STOCK_DAYS}일 미만이면 ${RATE_DAYS_WIDE}일로 넓힘`;
    case "wekeep": return "위킵 가용 재고";
    case "runway": return "남은 날 = (위킵 가용 + 이동 + 내부) ÷ 하루 출고. 너티는 쿠팡 쪽과 짧은 쪽";
    case "scale": return "판매 규모: 최근 90일 판매 매출 기준 ABC 등급(없음 = 판매 없음)";
    case "cost": return "개당 원가(원)";
    case "value": return "원가 × 재고(원)";
    case "expiry": return "지금 출고분 기준 가장 빠른 유통기한(연도 두 자리). ≈ = 추정(선입선출 계산으로 올린 날짜), ↻ = 재확인(확인일 30일 넘음), + = 기존 재고가 먼저 나가는 입고분도 있음, 회색 「입고분 날짜」 = 원장에 입고분만 있고 기존 재고가 먼저 나감. 마우스를 올리면 로트 전부";
    default: return "누르면 이 칸으로 정렬, 한 번 더 누르면 반대, 또 누르면 제품 순서";
  }
}

function Divider({ children, width, muted }: { children: ReactNode; width: number | null; muted?: boolean }) {
  return (
    <div className={`border-t text-[12px] font-semibold ${muted ? "bg-muted/40 text-muted-foreground" : "bg-muted/25"}`}>
      <div className="sticky left-0 px-3 leading-5 truncate" style={width ? { width } : undefined}>{children}</div>
    </div>
  );
}

function SheetRowView({ row, cols, grid, first, active, onClick }: {
  row: InventoryRowX; cols: readonly SheetColKey[]; grid: CSSProperties; first: boolean; active: boolean; onClick: () => void;
}) {
  // 보류·판정 제외는 글자만 흐리게(줄 전체를 흐리면 왼쪽 고정 칸 배경이 비쳐 밀린 칸이 겹쳐 보인다)
  const muted = isSheetMuted(row);
  return (
    <button type="button" onClick={onClick} aria-expanded={active} data-sheet-row data-tour={first ? "inventory-row" : undefined}
      className={`group w-full grid items-center h-7 border-t text-left text-[13px] num hover:bg-muted ${active ? "bg-muted" : ""}`}
      style={grid}>
      {cols.map((k) => {
        const sticky = k in STICKY_LEFT;
        return (
          <span key={k}
            className={`min-w-0 h-full flex items-center ${NUMERIC.includes(k) ? "justify-end text-right" : ""} ${sticky ? `sticky z-10 ${STICKY_PAD[k]} ${active ? "bg-muted" : "bg-card"} group-hover:bg-muted` : ""}`}
            style={sticky ? { left: STICKY_LEFT[k] } : undefined}>
            <span className={`block min-w-0 max-w-full truncate ${k === "name" ? "w-full" : ""} ${muted ? "opacity-55" : ""}`}><Cell row={row} k={k} /></span>
          </span>
        );
      })}
    </button>
  );
}

function Cell({ row, k }: { row: InventoryRowX; k: SheetColKey }): ReactNode {
  switch (k) {
    case "status": return <StatusChip row={row} />;
    case "name": return <NameCell row={row} />;
    case "size": return <SizeText row={row} />;
    case "perDay":
      return row.speed.unknown
        ? <span className="text-[12px] text-muted-foreground" title={`판단 불가: 최근 ${RATE_DAYS_WIDE}일 중 재고 있던 날 ${MIN_STOCK_DAYS}일 미만`}>판단 불가</span>
        : <span title={`재고 있던 날 ${row.speed.days}일 위킵 출고 ${fmtInt(row.speed.total)}개 ÷ ${row.speed.days}일 · 시트 방식 ${fmtSpeed(row.sheet_per_day)}`}>{fmtSpeed(row.speed.perDay)}</span>;
    case "wekeep": return <span>{fmtInt(row.available)}</span>;
    case "coupang": {
      const shown = row.brand === "nutty" || row.coupang !== null;
      return (
        <span className="inline-flex items-baseline gap-1 justify-end">
          <OptionAlertMark row={row} />
          <span className={row.coupang_missing ? "" : "text-muted-foreground"} style={row.coupang_missing ? { color: "var(--sig-warn)" } : undefined}
            title={coupangTitle(row)}>{shown ? coupangText(row) : ""}</span>
        </span>
      );
    }
    case "transit": {
      const other = row.transit === null && row.internal === null ? null : (row.transit ?? 0) + (row.internal ?? 0);
      return <span className="text-muted-foreground">{other === null || other === 0 ? "" : fmtInt(other)}</span>;
    }
    case "incoming":
      return row.incoming
        ? <span style={{ color: STATUS_TONE.incoming.color }} title={`발주 ${md(row.incoming.ordered_at)} · 입고 예정 ${row.incoming.expected_at ?? "미정"}`}>{fmtInt(row.incoming.qty)} · {md(row.incoming.expected_at)}</span>
        : null;
    case "runway": {
      if (row.runway === null) return <span className="text-muted-foreground">-</span>;
      const tone = ["soldout", "order", "soon", "late", "restock"].includes(row.status) ? STATUS_TONE[row.status].color : undefined;
      return <span style={tone ? { color: tone, fontWeight: 600 } : undefined}>{fmtSpeed(row.runway)}</span>;
    }
    case "stockout": return <span>{md(row.stockout_date)}</span>;
    case "scale": return <ScaleChip row={row} />;
    case "cost": return row.unit_cost === null ? <span className="text-muted-foreground">-</span> : <span>{fmtInt(row.unit_cost)}</span>;
    case "value":
      return row.total_stock <= 0 ? <span className="text-muted-foreground">-</span>
        : row.value === null ? <span className="text-[12px] text-muted-foreground">원가 없음</span> : <span>{fmtInt(row.value)}</span>;
    case "expiry": return <ExpiryShort row={row} />;
  }
}

function StatusChip({ row }: { row: InventoryRow }) {
  const t = STATUS_TONE[row.status];
  const label = row.status === "soldout" && row.coupang_missing ? "위킵 품절" : STATUS_LABEL[row.status];
  const title = `${row.reason}${row.held ? " · 보류(안 팔리고 최근 30일 출고 0)" : ""}${row.status === "soldout" && row.coupang_missing ? " · 쿠팡 재고 미입력" : ""}`;
  return (
    <span className="inline-block max-w-full truncate px-1.5 rounded text-[12px] leading-5 font-medium border"
      style={{ color: t.color, background: t.surface, borderColor: t.border === "transparent" ? "var(--border)" : t.border }} title={title}>
      {label}
    </span>
  );
}

function NameCell({ row }: { row: InventoryRow }) {
  const { head } = sheetName(row);
  const marks = row.tags.filter((t) => t === "파손" || t === "마케팅용");
  const sub = [row.supplier, row.note ? `메모: ${row.note}` : null, row.confidence !== "확실" && !row.confirmed ? `매칭 ${row.confidence}` : null,
    row.held ? (row.last_shipout ? `마지막 출고 ${md(row.last_shipout)}` : "읽은 기간 출고 없음") : null].filter(Boolean).join(" · ");
  return (
    <span className="flex items-center gap-1 min-w-0 w-full" title={`${row.name}${sub ? `\n${sub}` : ""}`}>
      {marks.map((m) => <span key={m} className="shrink-0 text-[11px] text-muted-foreground">[{m}]</span>)}
      <span className="truncate">{head}</span>
    </span>
  );
}

/** 쿠팡 칸 숫자 앞 「●N」: 로켓그로스 세트 옵션 중 품절(빨강)·품절임박(노랑) 수. 상품명 자리를 비우려고 이름 뒤에서 옮김 */
function OptionAlertMark({ row }: { row: InventoryRow }) {
  const a = row.coupang_rg?.option_alerts;
  if (!a || (a.soon === 0 && a.soldout === 0)) return null;
  const parts = [a.soon ? `품절임박 ${a.soon}` : null, a.soldout ? `품절 ${a.soldout}` : null].filter(Boolean).join(" · ");
  return (
    <span className="shrink-0 text-[10px] font-semibold" style={{ color: a.soldout ? "var(--sig-danger)" : STATUS_TONE.soon.color }}
      title={`쿠팡 로켓그로스 세트 옵션 ${parts}. 줄을 누르면 옵션별 표`}>
      ●{a.soldout || a.soon}
    </span>
  );
}

/** 용량: 숫자 토막(「12kg」 「50g 5개」)은 진하게, 말 토막(「(미디움)」 「미니」)은 작게 */
function SizeText({ row }: { row: InventoryRow }) {
  const s = sheetName(row).size;
  if (!s) return <span className="text-muted-foreground">-</span>;
  const parts = s.split(/\s+/);
  return (
    <span className="whitespace-nowrap" title={row.name}>
      {parts.map((t, i) => (
        <Fragment key={i}>
          {i > 0 && " "}
          {/\d/.test(t) ? <b className="font-semibold">{t}</b> : <span className="text-[11px] text-muted-foreground">{t}</span>}
        </Fragment>
      ))}
    </span>
  );
}

function ScaleChip({ row }: { row: InventoryRow }) {
  const g = row.scale.grade;
  if (!row.scale.pool && g === null) return <span className="text-muted-foreground">-</span>;
  const key = g ?? "unknown";
  const t = SCALE_TONE[key];
  return (
    <span className="inline-block px-1 rounded text-[12px] leading-5 font-semibold border"
      style={{ color: t.color, background: t.surface, borderColor: t.border, borderStyle: key === "none" || key === "unknown" ? "dashed" : "solid" }}
      title={scaleTitle(row)}>
      {g === "none" ? "없음" : g ? SCALE_LABEL[g] : "미상"}
    </span>
  );
}

/**
 * 유통기한 한 줄. 판정은 「제품별」 ExpiryCell(expiry-cell.tsx)과 같고 표기만 짧다(칸 104px, 상품명 자리 확보):
 *   지금 출고분 날짜(색) · 앞 「≈」 = 추정(선입선출로 올린 날짜) · 뒤 「+」 = 기존 재고가 먼저 나가는 입고분도 있음 · 「↻」 = 재확인
 *   지금 출고분이 없고 입고분만 있으면 회색 「입고분 날짜」(기존 재고 먼저). 원문 뜻과 로트 전부는 마우스 올림
 */
function ExpiryShort({ row }: { row: InventoryRowX }) {
  const e = row.expiry;
  if (!e || (!e.primary && !e.incoming)) {
    return <span className="text-muted-foreground" title={e ? expiryTitle(e) : "유통기한 원장에 없음"}>-</span>;
  }
  const notes = [e.promoted === "fifo" ? "≈ 추정: 입고분을 선입선출 출고 계산으로 지금 출고분으로 본 날짜" : null,
    e.primary && e.incoming ? `+ 기존 재고가 먼저 나가는 입고분 ${e.incoming.expiry} 도 있음` : null,
    !e.primary && e.incoming ? "입고분만 원장에 있음: 기존 재고 먼저 출고(지금 나가는 기존 재고 날짜는 모름)" : null,
    e.recheck ? "↻ 재확인: 확인일이 30일 넘었거나 없음" : null].filter(Boolean).join("\n");
  return (
    <span className="inline-flex items-baseline gap-0.5 justify-end whitespace-nowrap" title={`${notes ? `${notes}\n` : ""}${expiryTitle(e)}`}>
      {e.primary ? (
        <>
          {e.promoted === "fifo" && <span className="text-[11px] text-muted-foreground" aria-label="추정">≈</span>}
          <span style={{ color: e.tone ? EXPIRY_TONE[e.tone].color : undefined }}>{e.primary.expiry.slice(2)}</span>
          {e.incoming && <span className="text-[11px] text-muted-foreground" aria-label="입고분 더 있음">+</span>}
        </>
      ) : (
        <>
          <span className="text-[11px] text-muted-foreground">입고분</span>
          <span className="text-muted-foreground">{e.incoming!.expiry.slice(2)}</span>
        </>
      )}
      {e.recheck && <span className="text-[11px] font-semibold" style={{ color: RECHECK_TONE.color }} aria-label="재확인">↻</span>}
    </span>
  );
}

// ── 불러오는 중 ──
/** 재고를 기다리는 동안: 글자 + 줄 모양 뼈대(두 보기 공통). 예전에는 큰 빈 상자만 약 10초 보였다 */
export function InventoryLoading() {
  const widths = ["72%", "64%", "80%", "58%", "76%", "68%", "62%", "74%", "56%", "70%"];
  return (
    <div role="status" aria-live="polite" className="rounded-xl border bg-card">
      <p className="px-3 py-2 text-sm text-muted-foreground border-b">재고 불러오는 중… <span className="text-xs">(위킵·쿠팡·판매 기록을 모아 계산해 10초쯤 걸릴 수 있습니다)</span></p>
      {widths.map((w, i) => (
        <div key={i} className="flex items-center gap-3 px-3 h-7 border-t first:border-t-0">
          <span className="h-3.5 w-14 rounded bg-muted animate-pulse" />
          <span className="h-3.5 rounded bg-muted animate-pulse" style={{ width: `max(2rem, calc(${w} - 18rem))` }} />
          <span className="ml-auto h-3.5 w-10 rounded bg-muted animate-pulse" />
          <span className="h-3.5 w-10 rounded bg-muted animate-pulse" />
          <span className="h-3.5 w-16 rounded bg-muted animate-pulse" />
        </div>
      ))}
    </div>
  );
}

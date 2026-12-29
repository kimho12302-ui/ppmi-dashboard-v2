"use client";

// 재고 화면 (/inventory) 2026-11-10. 기획: 볼트 Work/PPMI/projects/마케팅-대시보드/재고-화면-기획-2026-11-10.md 「시각화 확정안 v2」.
//   표 한 장 + 행마다 같은 축(0~120일)의 남은 날 막대 + 행을 누르면 그 상품 하나의 상세 그래프.
//   묶음: ① 지금 손댈 것(펼침, 안에 보류 접힘) ② 정상(접힘) ③ 과재고(재고 가치 순) ④ 출고 0(재고 가치 순) ⑤ 판정 제외(접힘)
//   2026-11-10 김호: 사입을 브랜드별 탭으로, 판매 규모 등급(ABC)으로 급한 순서를 가르고 안 팔리는 품절·발주 필요는 보류로.
// 계산은 전부 src/lib/inventory.ts. 이 파일은 고르고 그리기만 한다. 문구를 바꾸면 src/lib/guides/screens/inventory.ts 도 고친다.
import { Fragment, memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ChangeEvent, type CompositionEvent, type CSSProperties } from "react";
import Link from "next/link";
import { freshFetch } from "@/lib/fresh-fetch";
import { kstDate, kstIso, kstMonthDayTime } from "@/lib/date";
import {
  BRAND_LABEL, MIN_STOCK_DAYS, RATE_DAYS, RATE_DAYS_WIDE, STATUS_LABEL, buildCards, addDays, buildBrandTabs, inBrandTab, ownSaipTabs,
  ABC_A_SHARE, ABC_B_SHARE, SCALE_LABEL, SCALE_POOL_LABEL, HOLD_QUIET_DAYS, filterByCard, toggleCardFilter, filterByQuery, normalizeQuery,
  type InvBrand, type InvCardKey, type InvGroup, type InventoryRow, type InvStatus,
} from "@/lib/inventory";
import { RunwayAxis, RunwayBar } from "./runway-bar";
import { InventoryDetail } from "./inventory-detail";
import { CoupangOptionTable, RG_OPTION_TONE } from "./coupang-option-table";
import {
  GROUPS, SCALE_TONE, STATUS_TONE, coupangSourceLabel, coupangText, coupangTitle, fmtInt, fmtManWon, fmtSpeed, fmtWon, md, scaleTitle, type InventoryResponse, type InventoryRowX,
} from "./inventory-ui";
import { ExpiryCell, ExpiryInline, expiryMobileText } from "./expiry-cell";
import { ProductName } from "./product-name";
import { PriceBoard } from "./price-board/price-board";
import { InventoryLoading, SheetSummary, SheetTable } from "./sheet-table";
import { INV_VIEW_KEY, parseInvView, type InvView } from "@/lib/inventory-sheet";
import { FinePrint } from "@/components/ui/fine-print";

/** 데스크톱 표 칸 너비 (머리줄과 행이 같은 값을 쓴다) */
// 유통기한(2026-12-02, expiry-cell.tsx)은 2xl(1536px~)에서만 맨 끝 칸. 그보다 좁으면 상품명 아래 한 줄(칸을 늘 두면 1366~1440 에서 상품명 칸이 거의 0)
// 2026-12-03 「상품명이 잘려 어느 상품인지 모른다」: 남은 날 막대 칸 최소를 200 → 180px 로 줄여 상품명 칸을 넓힘(1366 에서 약 130px).
//   이름은 두 줄까지, 용량은 아래 줄 맨 앞에 진하게(product-name.tsx).
//   표(한 줄 격자)는 1360px 폭부터. 그보다 좁으면 상품명 칸이 50px 아래로 줄거나(1280) 칸 최소 합(약 890px)이 안 들어가 오른쪽이 잘리므로 휴대폰처럼 세 줄로
const COLS = "min-[1360px]:grid-cols-[minmax(0,1.5fr)_56px_72px_60px_80px_68px_minmax(180px,2.1fr)_44px_74px_92px_84px] 2xl:grid-cols-[minmax(0,1.5fr)_56px_72px_60px_80px_68px_minmax(200px,2.1fr)_44px_74px_92px_84px_88px]";

/** 한글 조합 중 이만큼 입력이 없으면 조합 중인 값으로 거른다(IME 는 마지막 글자를 다음 키 전까지 조합 중으로 둠) */
const COMPOSE_IDLE_MS = 400;

export function InventoryScreen() {
  const [data, setData] = useState<InventoryResponse | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<string>("all");
  const [open, setOpen] = useState<Record<InvGroup, boolean>>(() => Object.fromEntries(GROUPS.map((g) => [g.key, g.open])) as Record<InvGroup, boolean>);
  const [selected, setSelected] = useState<string | null>(null);
  // 보류(사입 품절·발주 필요 중 C·판매 없음·미상이고 최근 30일 출고 0)는 ① 안에서 접어 둔다. 판정은 그대로
  const [showHold, setShowHold] = useState(false);
  // 카드를 누르면 그 카드 숫자에 든 행만 본다(2026-11-26). 판정은 src/lib/inventory.ts cardMatches 하나로 카드 숫자와 같다.
  // 브랜드 탭을 바꿔도 유지하고(카드 숫자도 그 범위로 다시 셈), 묶음은 필터 동안 펼친다(원래 접힘 상태는 건드리지 않음)
  const [cardFilter, setCardFilter] = useState<InvCardKey | null>(null);
  // 상품 검색(12-15). query = 입력창 값(조합 중에도 그대로), applied = 거르기에 쓰는 값(한글 조합이 끝난 값만).
  // 조합 중 중간값(「팜」)으로 거르면 열어 둔 상세가 사라졌다 다시 붙어 /api/inventory?sku= 를 다시 부른다. 판정은 src/lib/inventory.ts filterByQuery
  const [query, setQuery] = useState("");
  const [applied, setApplied] = useState("");
  // 필터(카드·검색) 중 눌러서 접은 묶음. 필터가 바뀌면(카드 누름·해제, 검색어 바뀜) 비워 찾은 상품이 접힌 묶음에 묻히지 않게 한다
  const [filterClosed, setFilterClosed] = useState<Partial<Record<InvGroup, boolean>>>({});
  const composing = useRef(false);
  const composeIdle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appliedNorm = useRef("");
  const applyQuery = useCallback((v: string) => {
    if (composeIdle.current) { clearTimeout(composeIdle.current); composeIdle.current = null; }
    setApplied(v);
    const n = normalizeQuery(v);
    if (n !== appliedNorm.current) { appliedNorm.current = n; setFilterClosed({}); }
  }, []);
  const onQueryChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setQuery(v);
    const isComposing = composing.current || (e.nativeEvent as InputEvent).isComposing === true;
    if (!isComposing) { applyQuery(v); return; }
    // 한글 IME 는 마지막 글자를 다음 키나 포커스 이동 전까지 조합 중으로 둔다. 조합 중 멈추면 그 값으로 거른다
    if (composeIdle.current) clearTimeout(composeIdle.current);
    composeIdle.current = setTimeout(() => applyQuery(v), COMPOSE_IDLE_MS);
  }, [applyQuery]);
  const onCompositionStart = useCallback(() => { composing.current = true; }, []);
  const onCompositionEnd = useCallback((e: CompositionEvent<HTMLInputElement>) => {
    composing.current = false;
    applyQuery(e.currentTarget.value);
  }, [applyQuery]);
  useEffect(() => () => { if (composeIdle.current) clearTimeout(composeIdle.current); }, []);
  // 상세 열기·닫기(행 memo 가 다시 그려지지 않게 함수는 고정)
  const toggleSelected = useCallback((sku: string) => setSelected((s) => (s === sku ? null : sku)), []);
  // 「제품별 / 쿠팡 옵션별」 보기(2026-11-27). 쿠팡은 세트 옵션마다 재고·입고·품절이 따로라 옵션 하나에 한 줄로도 본다. 카드는 제품 판정이라 누르면 제품별로 돌아간다
  // 「가격」 보기(2026-12-03): 같은 제품을 판매처별로 묶어 판매가·개당가를 본다. 그리기는 ./price-board/*, 계산은 src/lib/price-board-core.ts
  // 「시트처럼」 보기(2026-12-08): 회의용 단순 표(./sheet-table.tsx). 고른 보기는 이 브라우저에 기억해 다음에 열면 그대로
  const [view, setViewState] = useState<InvView>("product");
  useEffect(() => { const v = readSavedView(); if (v) setViewState(v); }, []);
  const setView = useCallback((v: InvView) => { setViewState(v); saveView(v); }, []);
  // 카드(시트 보기는 요약 줄 숫자)를 누르면 그 상태만 본다. 시트 보기에서 누르면 시트 보기 그대로, 쿠팡 옵션별·가격이면 제품별로
  const pickCard = useCallback((k: InvCardKey) => {
    setCardFilter((f) => toggleCardFilter(f, k));
    setFilterClosed({});
    if (view !== "sheet" && view !== "product") setView("product");
  }, [view, setView]);

  // 「새로 읽기」를 빨리 누르면 늦게 온 앞 요청이 뒤 결과를 덮지 않게 앞 요청을 취소한다
  const inflight = useRef<AbortController | null>(null);
  const load = useCallback(async (fresh: boolean) => {
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    setLoading(true);
    setFailed(null);
    try {
      // 하루 출고는 발주서 기준 하나라 기간을 고르지 않는다(2026-12-02). ?window= 는 서버가 받아도 쓰지 않는다
      const url = "/api/inventory";
      let res = await (fresh ? freshFetch(url, { signal: ctrl.signal }) : fetch(url, { signal: ctrl.signal }));
      let json = await res.json();
      // 배포 직후 5분 캐시에 판매 규모(scale)가 없는 옛 응답이 남아 있으면 캐시를 건너뛰고 다시 읽는다
      if (res.ok && !json.setupNeeded && (!("scale" in json) || !("coupang_options" in json))) {
        res = await freshFetch(url, { signal: ctrl.signal });
        json = await res.json();
      }
      if (!res.ok) throw new Error(json.message || json.error || String(res.status));
      if (!ctrl.signal.aborted) setData(json as InventoryResponse);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setFailed(e instanceof Error ? e.message : String(e));
    } finally {
      if (inflight.current === ctrl) setLoading(false);
    }
  }, []);
  useEffect(() => { load(false); return () => inflight.current?.abort(); }, [load]);

  const ready = data && !data.setupNeeded ? data : null;
  const tabs = useMemo(() => buildBrandTabs(ready?.rows ?? []), [ready]);
  const own = useMemo(() => ownSaipTabs(tabs), [tabs]);
  // 다시 읽어 탭이 사라졌으면(그 브랜드 SKU 가 0 이 됨) 전체로
  const activeTab = tabs.some((t) => t.key === tab) ? tab : "all";
  const rows = useMemo(() => (ready ? ready.rows.filter((r) => inBrandTab(r, activeTab, own)) : []), [ready, activeTab, own]);
  const cards = useMemo(() => buildCards(rows), [rows]);
  const viewRows = useMemo(() => (cardFilter ? filterByCard(rows, cardFilter) : rows), [rows, cardFilter]);
  // 상품 검색(12-15 김호 「검색란 좀 넣어줘」): 띄어쓰기·대소문자·전각·폭 없는 공백 무시, 이름·바코드·상품코드·SKU·공급사에서 찾는다.
  // 거르기·묶음 펼침·결과 수·문구는 모두 지연 값 q 하나에서 뽑는다(입력마다 표 전체를 바로 다시 그리지 않게)
  const q = normalizeQuery(useDeferredValue(applied));
  const shownRows = useMemo(() => filterByQuery(viewRows, q), [viewRows, q]);
  const filtering = !!cardFilter || !!q;
  const clearCardFilter = useCallback(() => { setCardFilter(null); setFilterClosed({}); }, []);
  const cardProps = (k: InvCardKey) => ({ active: cardFilter === k, onClick: () => pickCard(k) });

  return (
    <div className={view === "sheet" ? "space-y-2" : "space-y-4"}>
      {data?.mode === "dev-files" && (
        <div className="rounded-lg border px-3 py-2 text-xs" style={{ background: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)", color: "var(--sig-warn)" }}>
          개발용 원천 파일로 그린 화면입니다(볼트 위킵 원천 json). 운영 화면에서는 이 띠가 안 보이고 DB 표를 읽습니다.
        </div>
      )}
      {failed && (
        <div className="rounded-lg border p-3 text-sm" style={{ background: "var(--sig-danger-surface)", borderColor: "var(--sig-danger-border)", color: "var(--sig-danger)" }}>
          재고를 읽지 못했습니다. 못 읽은 것은 재고 0 이 아닙니다. ({failed})
          <button type="button" onClick={() => load(true)} className="ml-2 underline underline-offset-2">다시 읽기</button>
        </div>
      )}
      {data?.setupNeeded && <SetupNotice missing={data.missing} />}
      {!data && !failed && <InventoryLoading />}

      {ready && (
        <>
          <Freshness data={ready} loading={loading} onRefresh={() => load(true)} warningsOnly={view === "sheet"} />
          {/* 「가격」 보기에서는 재고 카드·재고 안내 줄을 숨겨 가격 결론이 위로 오게 한다(12-03 화면 리뷰) */}
          {view !== "price" && <CoupangRgNotice data={ready} />}

          {view === "sheet" && (
            <SheetSummary cards={cards} cardFilter={cardFilter} onPick={pickCard} data={ready} loading={loading} onRefresh={() => load(true)} />
          )}
          {(view === "product" || view === "options") && <section data-tour="inventory-cards" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 sm:gap-3">
            <CountCard status="soldout" n={cards.card.soldout} {...cardProps("soldout")}
              sub={`재고 합 0${cards.counts.late ? " · 입고 지연 포함" : ""}`} held={ready.scale ? cards.card.held_soldout : undefined} />
            <CountCard status="order" n={cards.card.order} {...cardProps("order")}
              sub={`남은 날 ≤ 주의 일수${cards.card.late ? ` · 입고 지연 ${cards.card.late} 포함` : ""}`} held={ready.scale ? cards.card.held_order : undefined} />
            <CountCard status="soon" n={cards.card.soon} {...cardProps("soon")} sub={`≤ 30일 · 입고 대기 ${cards.card.incoming}`} />
            <CountCard status="restock" n={cards.card.restock} {...cardProps("restock")} sub="쿠팡만 부족, 위킵엔 있음 · 발주 아님" />
            <CountCard status="over" n={cards.card.over} {...cardProps("over")} sub="남은 날 60일 넘음 (한 번 발주량 이하이고 120일 안이면 제외)" />
            <ValueCard cards={cards} />
          </section>}

          <div className="flex flex-wrap items-center gap-2 justify-between">
            <div data-tour="inventory-tabs" className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1">
              {tabs.map((b) => (
                <button key={b.key} type="button" onClick={() => setTab(b.key)} aria-pressed={activeTab === b.key}
                  className={`${view === "sheet" ? "px-2 py-0.5 text-xs sm:text-[13px]" : "px-2.5 sm:px-3 py-1 text-xs sm:text-sm"} rounded-md ${activeTab === b.key ? "bg-card shadow-sm text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                  {b.label} <span className="num text-muted-foreground">{b.count}</span>
                </button>
              ))}
            </div>
            <ViewToggle view={view} onChange={setView} data={ready} />
          </div>
          {/* 2026-12-03 김호 「이런 설명은 너무 읽기 싫은데」: 늘 보이는 건 한 줄, 계산식은 「자세히」 안(예전 문단 그대로).
              하루 출고 한 줄(inventory-window)은 요약 줄 앞부분으로 합쳤다(같은 말 두 번 안 하게) */}
          {view !== "price" && <>
          {/* 시트 보기는 계산 규칙 줄을 빼 표를 위로 올린다(회의 화면). 경고는 그대로 */}
          {view !== "sheet" && <FinePrint id="inventory-rule" tour="inventory-rule"
            summary={<>
              <span data-tour="inventory-window"
                title={`최근 ${RATE_DAYS}일 중 재고 있던 날의 위킵 출고 평균. 그런 날이 ${MIN_STOCK_DAYS}일 미만이면 ${RATE_DAYS_WIDE}일로 넓히고, 그래도 모자라면 판단 불가`}>
                하루 출고는 재고 있던 날 평균(발주서와 같은 기준)
              </span>
              {ready.scale ? " · 판매 규모 A·B·C = 최근 90일 매출 순" : ""}
            </>}
            after={<Link href="/settings?tab=inventory" data-tour="inventory-settings-link" className="underline underline-offset-2 text-foreground">쿠팡 재고·발주·기준 일수 입력 →</Link>}>
            <p>
              하루 출고 = 최근 {RATE_DAYS}일(~ {md(ready.daily_through)}) 중 팔 수 있는 위킵 재고가 있던 날(그날 시작 재고 − 못 파는 양 &gt; 0 이거나 출고가 있던 날)의 출고 평균,
              그런 날이 {MIN_STOCK_DAYS}일 미만이면 {RATE_DAYS_WIDE}일로 넓히고 그래도 모자라면 「판단 불가」(파미나·고네이티브 발주서와 같은 기준, 못 파는 양 = 사입은 (총재고 − 가용)과 (하자 + 유보) 중 큰 쪽, 너티는 하자 + 유보) · 남은 날 = (위킵 가용 + 이동 + 내부) ÷ 하루 출고.
              너티는 쿠팡 재고 ÷ 쿠팡 하루 판매도 따로 계산해 짧은 쪽으로 판정
              <CoupangRule data={ready} />.
              발주 필요 ≤ 주의 일수(사입 15 · 너티 20) · 곧 발주 ≤ 30 · 과재고 &gt; 60일(재고가 한 번 발주량 = 최근 3회 발주 중 최대 이하이고 남은 날 120일 이하이면 과재고 아님). 발주를 넣으면 입고 대기.
            </p>
            <ScaleRule data={ready} />
          </FinePrint>}
          <ScaleWarning data={ready} />
          <InputWarnings data={ready} />
          </>}

          {view === "options" && <CoupangOptionTable data={ready} tabKey={activeTab} />}
          {view === "price" && <PriceBoard tabKey={activeTab} own={own} invRows={ready.rows} />}

          {(view === "product" || view === "sheet") && (
            <div data-tour="inventory-search" className="flex items-center gap-2">
              <input type="search" value={query} onChange={onQueryChange} onCompositionStart={onCompositionStart} onCompositionEnd={onCompositionEnd}
                placeholder="상품 검색 (이름·바코드·상품코드·SKU·공급사)"
                aria-label="상품 검색" className="w-full sm:w-96 rounded-lg border bg-background px-3 py-1.5 text-sm" />
              {/* 결과 수는 늘 같은 자리에서 읽어 준다(검색어가 없으면 빈 글). 시트 보기는 표 머리에 개수가 있어 화면에서는 숨기고 읽기만.
                  카드 필터 중이면 아래 필터 띠가 「검색 결과 n / 상태 m」을 적고 읽어 주므로 여기는 비운다(같은 숫자 두 번 안 읽게) */}
              <span aria-live="polite" className={`num text-xs text-muted-foreground whitespace-nowrap ${view === "sheet" ? "sr-only" : ""}`}>
                {q && !cardFilter ? `검색 결과 ${shownRows.length}개` : ""}
              </span>
            </div>
          )}
          {(view === "product" || view === "sheet") && cardFilter && (
            <CardFilterBar k={cardFilter} n={viewRows.length} shown={q ? shownRows.length : null}
              late={shownRows.filter((r) => r.status === "late").length} cards={cards}
              tabLabel={activeTab === "all" ? null : tabs.find((t) => t.key === activeTab)?.label ?? null} onClear={clearCardFilter} />
          )}

          {view === "sheet" && (
            <SheetTable rows={shownRows} tabRows={rows} tabs={tabs} own={own} activeTab={activeTab} asOf={ready.as_of} />
          )}

          {view === "product" && <div className="space-y-3">
            {GROUPS.map((g) => {
              const list = shownRows.filter((r) => r.group === g.key);
              // 보류(inventory.ts isHeld)는 ① 안 맨 아래에 접어 둔다. 카드 필터 중에는 카드 숫자와 같게 보류가 빠져 있다
              const hold = g.key === "act" ? shownRows.filter((r) => r.group === "hold") : [];
              // 보류 펼침: 필터 중에는 찾은 보류를 보여 주려 펼치고(묶음처럼 눌러서 접을 수 있음), 필터가 없으면 「보류 펼치기」 상태
              const holdOpen = filtering ? !filterClosed.hold : showHold;
              const toggleHold = () => (filtering
                ? setFilterClosed((c) => ({ ...c, hold: !c.hold }))
                : setShowHold((v) => !v));
              const empty = list.length === 0 && hold.length === 0;
              // 필터 중: 걸린 행이 있는 묶음은 펼치고(눌러서 접을 수 있음) 없는 묶음은 제목만
              const isOpen = filtering ? !empty && !filterClosed[g.key] : open[g.key];
              const toggle = () => (filtering
                ? setFilterClosed((c) => ({ ...c, [g.key]: !c[g.key] }))
                : setOpen((o) => ({ ...o, [g.key]: !o[g.key] })));
              return (
                <section key={g.key} data-tour={`inventory-group-${g.key}`}
                  className={`rounded-xl border bg-card overflow-hidden ${filtering && empty ? "opacity-60" : ""}`}>
                  <button type="button" onClick={toggle} aria-expanded={isOpen} disabled={filtering && empty}
                    className="w-full flex items-center gap-2 px-3 sm:px-4 py-2.5 text-left hover:bg-muted/40 disabled:hover:bg-transparent disabled:cursor-default">
                    <span className="text-sm font-semibold">{g.no} {g.title}</span>
                    <span className="num text-sm text-muted-foreground">{list.length}</span>
                    {hold.length > 0 && <span className="num text-xs text-muted-foreground">+ 보류 {hold.length}</span>}
                    <span className="hidden sm:inline text-xs text-muted-foreground truncate" title={g.hintFull}>{g.hint}</span>
                    <span className="ml-auto text-xs text-muted-foreground">{filtering && empty ? "해당 없음" : isOpen ? "접기" : "펼치기"}</span>
                  </button>
                  {isOpen && (list.length > 0 || hold.length > 0) && (
                    <div className="border-t">
                      <HeaderRow />
                      {list.map((r, i) => (
                        <Fragment key={r.sku_no}>
                          <Row row={r} asOf={ready.as_of} first={g.key === "act" && i === 0} active={selected === r.sku_no} onSelect={toggleSelected} />
                          {selected === r.sku_no && <InventoryDetail row={r} asOf={ready.as_of} />}
                        </Fragment>
                      ))}
                      {list.length === 0 && <p className="px-4 py-3 text-xs text-muted-foreground">{q ? "검색 결과는 아래 보류에만 있음" : "보류 말고 손댈 것 없음"}</p>}
                      {hold.length > 0 && (
                        <div data-tour="inventory-hold" className="border-t bg-muted/20">
                          <button type="button" onClick={toggleHold} aria-expanded={holdOpen}
                            className="w-full px-4 py-2 text-left text-xs hover:bg-muted/40">
                            <span className="font-medium text-foreground">안 팔려서 보류 중일 수 있음 {hold.length}개</span>
                            <span className="text-muted-foreground"
                              title={`사입 품절·발주 필요 중 90일 판매 규모가 C·판매 없음·미상이고 최근 ${HOLD_QUIET_DAYS}일 위킵 출고도 0. 일부러 발주를 끊었을 수 있어 위에서 뺐습니다(판정은 그대로)`}>
                              {" "}· {holdOpen ? "접기" : "펼치기"} · 판매 규모 C 이하이고 최근 {HOLD_QUIET_DAYS}일 출고 0
                            </span>
                          </button>
                          {holdOpen && hold.map((r) => (
                            <Fragment key={r.sku_no}>
                              <Row row={r} asOf={ready.as_of} first={false} active={selected === r.sku_no} onSelect={toggleSelected} />
                              {selected === r.sku_no && <InventoryDetail row={r} asOf={ready.as_of} />}
                            </Fragment>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {isOpen && list.length === 0 && hold.length === 0 && <p className="border-t px-4 py-3 text-xs text-muted-foreground">해당 상품 없음</p>}
                </section>
              );
            })}
          </div>}
        </>
      )}
    </div>
  );
}

function SetupNotice({ missing }: { missing: string[] }) {
  return (
    <div className="rounded-xl border p-4 space-y-2 text-sm" style={{ background: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)" }}>
      <p className="font-semibold" style={{ color: "var(--sig-warn)" }}>재고 표가 아직 없습니다 (SQL 실행 필요)</p>
      <ol className="list-decimal pl-5 space-y-1 text-xs text-foreground">
        <li>Supabase SQL Editor 에서 대시보드 리포 docs/sql/2026-11-10-inventory.sql 을 실행합니다.</li>
        <li>회사 PC 에서 위킵 수집기로 1월부터의 날짜별 재고를 보냅니다(백필).</li>
        <li>다음 날부터 매일 수집이 돌면 이 화면이 채워집니다.</li>
      </ol>
      <p className="text-xs text-muted-foreground">없는 표: {missing.join(", ") || "-"}</p>
    </div>
  );
}

/** 기준 날짜 줄과 수집 멈춤 경고. warningsOnly = 시트 보기(날짜는 요약 줄 오른쪽에 작게, 경고 띠만 여기) */
function Freshness({ data, loading, onRefresh, warningsOnly = false }: { data: Exclude<InventoryResponse, { setupNeeded: true }>; loading: boolean; onRefresh: () => void; warningsOnly?: boolean }) {
  const today = data.today || kstDate();
  const stale = !data.as_of || data.as_of < addDays(today, -1);
  // 날짜별 입고·출고는 보통 어제까지. 2일 넘게 밀리면 빈 최근 날이 「출고 0 인 재고 있던 날」로 세져 하루 출고가 낮게 잡힌다
  const dailyStale = !data.daily_through || data.daily_through < addDays(today, -2);
  const readAt = data.read_at ? kstIso(data.read_at).replace("T", " ").slice(0, 16) : "-";
  if (warningsOnly && !stale && !dailyStale) return null;
  return (
    <div data-tour={warningsOnly ? undefined : "inventory-freshness"} className="space-y-2">
      {!stale && dailyStale && (
        <div className="rounded-lg border px-3 py-2 text-sm" style={{ background: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)", color: "var(--sig-warn)" }}>
          날짜별 입고·출고가 {data.daily_through ?? "없음"}까지만 들어와 있습니다. 그 뒤 날짜가 출고 0 으로 세져 하루 출고가 낮게(남은 날이 길게) 잡혔을 수 있습니다.
        </div>
      )}
      {stale && (
        <div className="rounded-lg border px-3 py-2 text-sm" style={{ background: "var(--sig-danger-surface)", borderColor: "var(--sig-danger-border)", color: "var(--sig-danger)" }}>
          위킵 재고 수집이 멈췄습니다. 마지막 재고 {data.as_of ?? "없음"} 기준이라 아래 판정이 오늘과 다를 수 있습니다. 위킵 로그인이 풀렸는지 확인하세요.
        </div>
      )}
      {!warningsOnly && <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span>위킵 재고 <b className="num text-foreground">{data.as_of ?? "-"}</b> (읽은 시각 {readAt} KST)</span>
        <span>날짜별 입고·출고 <b className="num text-foreground">{data.daily_through ?? "-"}</b>까지</span>
        <span>쿠팡 로켓그로스 <b className="num text-foreground">{data.coupang_rg?.date ?? "없음"}</b>{data.coupang_rg && !data.coupang_rg.fresh ? " (오래됨)" : ""}</span>
        <span>상품 {data.rows.length}개(위킵 SKU)</span>
        <ExpiryFreshness data={data} />
        <button type="button" onClick={onRefresh} disabled={loading} className="ml-auto px-2 py-0.5 rounded border bg-card hover:bg-muted disabled:opacity-50">
          {loading ? "읽는 중" : "새로 읽기"}
        </button>
      </div>}
    </div>
  );
}

/** 기준 날짜 줄의 유통기한 원장 시각. 원장이 없으면 「없음」, 못 읽었으면 주황 글씨 */
function ExpiryFreshness({ data }: { data: Exclude<InventoryResponse, { setupNeeded: true }> }) {
  if (data.expiry_error) return <span style={{ color: "var(--sig-warn)" }}>{data.expiry_error}</span>;
  const l = data.expiry_ledger;
  return (
    <span title={l?.unmatched.length ? `재고 표에 바코드가 없는 원장 상품 ${l.unmatched.length}개: ${l.unmatched.join(" / ")}` : undefined}>
      유통기한 원장 <b className="num text-foreground">{l ? kstMonthDayTime(l.pulled_at, "시각 없음") : "없음"}</b>{l ? ` · 상품 ${l.matched}개에 붙음${l.unmatched.length ? ` · ${l.unmatched.length}개는 재고 표에 없음` : ""}` : ""}
      {l && l.skipped > 0 && <span style={{ color: "var(--sig-warn)" }}>{` · 날짜를 못 읽은 원장 줄 ${l.skipped}개(시트 「유통기한원장」 확인)`}</span>}
    </span>
  );
}

/** 개수 카드. 누르면 아래 목록이 이 카드 숫자에 든 행만 남고, 다시 누르면 해제(0 개 카드는 못 누름, 걸려 있으면 해제는 됨) */
function CountCard({ status, n, sub, held, active, onClick }: {
  status: InvStatus; n: number; sub: string; held?: number; active: boolean; onClick: () => void;
}) {
  const t = STATUS_TONE[status];
  const tint = n > 0 || active;
  const style: CSSProperties = {
    ...(tint ? { borderColor: t.border, background: t.surface } : {}),
    ...(active ? { borderColor: t.color, boxShadow: `0 0 0 2px ${t.color}` } : {}),
  };
  return (
    <button type="button" onClick={onClick} aria-pressed={active} disabled={n === 0 && !active}
      title={active ? "다시 누르면 필터 해제" : n === 0 ? `${STATUS_LABEL[status]} 0개` : `누르면 아래 목록에서 ${STATUS_LABEL[status]}만 봅니다`}
      className="relative w-full h-full flex flex-col justify-start items-stretch text-left rounded-xl border bg-card p-3 transition-shadow hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:hover:shadow-none"
      style={style}>
      {active && (
        <span className="absolute top-2 right-2 rounded px-1.5 py-0.5 text-[10px] font-semibold text-white" style={{ background: t.color }}>보는 중</span>
      )}
      <p className="text-xs font-medium" style={{ color: tint ? t.color : "var(--muted-foreground)" }}>
        {STATUS_LABEL[status]}
      </p>
      <p className="num text-2xl font-bold leading-tight mt-0.5">
        {n}<span className="text-sm font-normal text-muted-foreground ml-0.5">개</span>
      </p>
      {held ? <p className="text-[11px] text-muted-foreground" title="사입 C·판매 없음·미상이고 최근 30일 출고 0 인 것은 ① 아래 보류로 보내 이 개수에서 뺐습니다">보류 {held}개 제외</p> : null}
      <p className="text-[11px] text-muted-foreground mt-0.5">{sub}</p>
    </button>
  );
}

/** 카드 필터가 걸려 있을 때 목록 위 한 줄: 무엇을 보는 중인지 · 몇 개인지 · 카드 숫자에 든 것·빠진 것 · 해제 */
/** 카드 필터 띠. n = 카드 숫자(필터 행 수), shown = 검색까지 건 행 수(검색 중이 아니면 null). late 는 지금 보이는 행 기준 */
function CardFilterBar({ k, n, shown, late, cards, tabLabel, onClear }: {
  k: InvCardKey; n: number; shown: number | null; late: number; cards: ReturnType<typeof buildCards>; tabLabel: string | null; onClear: () => void;
}) {
  const t = STATUS_TONE[k];
  const held = k === "soldout" ? cards.card.held_soldout : k === "order" ? cards.card.held_order : 0;
  const notes = [
    n === 0 ? `${tabLabel ? "이 탭에는" : "지금은"} 해당 상품 없음` : shown === 0 ? "검색어에 맞는 상품 없음" : null,
    late ?`입고 지연 ${late}개 포함(발주했는데 입고 예정일이 지남)` : null,
    held ? `보류 ${held}개는 카드 숫자처럼 빠짐(필터를 풀면 ① 아래 보류에 있음)` : null,
    k === "soon" && cards.card.incoming ? `발주를 넣은 입고 대기 ${cards.card.incoming}개는 빠짐` : null,
  ].filter(Boolean);
  return (
    <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border px-3 py-2 text-sm"
      style={{ borderColor: t.border, background: t.surface }}>
      <span className="font-semibold" style={{ color: t.color }}>{tabLabel ? `${tabLabel} · ` : ""}{STATUS_LABEL[k]}만 보는 중</span>
      <span className="num">· {shown === null ? `${n}개` : `검색 결과 ${shown} / ${STATUS_LABEL[k]} ${n}`}</span>
      {notes.length > 0 && <span className="text-xs text-muted-foreground">· {notes.join(" · ")}</span>}
      <button type="button" onClick={onClear} className="ml-auto rounded border bg-card px-2 py-0.5 text-xs hover:bg-muted">필터 해제</button>
    </div>
  );
}

/** 계산 재료가 빠진 경고(숨기지 않음): 발주 기록을 못 읽음 · 판매 구성표에 없는 쿠팡 판매(옛 방식일 때만 판정에 씀) */
function InputWarnings({ data }: { data: Exclude<InventoryResponse, { setupNeeded: true }> }) {
  const orders = data.order_lines_status && data.order_lines_status !== "ok";
  const unmapped = !data.coupang_rg?.fresh && data.coupang_unmapped ? data.coupang_unmapped : null;
  if (!orders && !unmapped) return null;
  return (
    <div className="space-y-0.5 text-xs" style={{ color: "var(--sig-warn)" }}>
      {orders && <p>발주 기록을 {data.order_lines_status === "missing" ? "찾지 못해(표 없음)" : "못 읽어"} 과재고 예외를 입고 기준으로 계산했습니다.</p>}
      {unmapped && (
        <p title={unmapped.products.join(" / ")}>
          판매 구성표에 없는 쿠팡 판매 상품 {unmapped.products.length}개({fmtInt(unmapped.qty)}개)는 낱개로 못 풀어 쿠팡 판매 속도에서 빠졌습니다.
        </p>
      )}
    </div>
  );
}

/** 판매 규모 등급을 못 낸 경고. 숨기지 않는다(「자세히」 밖) */
function ScaleWarning({ data }: { data: Exclude<InventoryResponse, { setupNeeded: true }> }) {
  if (data.scale) return null;
  return <p className="text-xs" style={{ color: "var(--sig-warn)" }}>판매 규모 등급을 계산하지 못해 등급 없이 보입니다(보류 묶음 없음){data.scale_error ? `: ${data.scale_error}` : ""}.</p>;
}

/** 「자세히」 안 판매 규모 설명 */
function ScaleRule({ data }: { data: Exclude<InventoryResponse, { setupNeeded: true }> }) {
  if (!data.scale) return null;
  const s = data.scale;
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return (
    <p>
      판매 규모 = {md(s.window.from)} ~ {md(s.window.to)}({s.window.days}일, 판매 동기화 지연 5일 앞) 판매 매출을 기본 품목으로 풀어 SKU 에 붙인 값(공구 채널 제외
      {s.gonggu_excluded.rows ? ` ${fmtInt(s.gonggu_excluded.rows)}행` : " 0행"}). 매출이 안 붙는 SKU 는 같은 기간 위킵 출고 × 원가(「출고 기준」).
      {" "}{SCALE_POOL_LABEL.saip}·{SCALE_POOL_LABEL.nutty} 각각 큰 순 누적 {pct(ABC_A_SHARE)}까지 A · {pct(ABC_B_SHARE)}까지 B · 나머지 C.
      {" "}사입 품절·발주 필요 중 C·판매 없음·미상이고 최근 {HOLD_QUIET_DAYS}일 위킵 출고도 0 인 것은 ① 아래 보류로 접음(너티는 보류 없음, C 라도 최근 출고가 있으면 ① 아래쪽).
      {s.unattached.components > 0 && (
        <span title={s.unattached.top.map((t) => `${t.name} ${fmtManWon(t.revenue)}`).join(" / ")}>
          {" "}위킵 SKU 가 없는 판매 {s.unattached.components}개 품목 {fmtManWon(s.unattached.revenue)}(닥터레이 영양제 등)은 등급 계산 밖.
        </span>
      )}
    </p>
  );
}

export function ScaleBadge({ row }: { row: InventoryRow }) {
  const g = row.scale.grade;
  if (!row.scale.pool && g === null) return <span className="text-muted-foreground">-</span>;
  const key = g ?? "unknown";
  const t = SCALE_TONE[key];
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold whitespace-nowrap border"
      style={{ color: t.color, background: t.surface, borderColor: t.border, borderStyle: key === "none" || key === "unknown" ? "dashed" : "solid" }}>
      {g ? SCALE_LABEL[g] : "미상"}
    </span>
  );
}

/** 판매 규모 칸: 등급 배지 + 90일 판매 금액(또는 출고 기준 값) */
function ScaleCell({ row }: { row: InventoryRow }) {
  const s = row.scale;
  return (
    <span className="text-right" title={scaleTitle(row)}>
      <ScaleBadge row={row} />
      <span className="block text-[10px] text-muted-foreground">
        {s.basis === "sales" ? fmtManWon(s.value ?? 0) : s.basis === "shipout" ? `출고 기준 ${fmtManWon(s.value ?? 0)}` : s.basis === "unknown" && s.pool ? "원가 없음" : ""}
      </span>
    </span>
  );
}

function ValueCard({ cards }: { cards: ReturnType<typeof buildCards> }) {
  const [open, setOpen] = useState(false);
  const brands = (Object.keys(cards.value_by_brand) as InvBrand[]).filter((b) => cards.value_by_brand[b] > 0 || cards.missing_cost_by_brand[b] > 0);
  return (
    <div data-tour="inventory-value-card" className="col-span-2 lg:col-span-1 rounded-xl border bg-card p-3">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full text-left">
        <p className="text-xs font-medium text-muted-foreground">재고 가치 (원가 × 재고) <span className="underline underline-offset-2">{open ? "접기" : "브랜드별"}</span></p>
        <p className="num text-2xl font-bold leading-tight mt-0.5">{fmtManWon(cards.value_total)}</p>
        <p className="text-[11px] text-muted-foreground mt-0.5">원가 없는 상품 {cards.missing_cost}개는 빠짐</p>
      </button>
      {open && (
        <ul className="mt-2 space-y-0.5 text-xs border-t pt-2">
          {brands.map((b) => (
            <li key={b} className="flex justify-between gap-2 num">
              <span>{BRAND_LABEL[b]}</span>
              <span>{fmtManWon(cards.value_by_brand[b])}{cards.missing_cost_by_brand[b] ? <span className="text-muted-foreground"> · 원가 없음 {cards.missing_cost_by_brand[b]}</span> : null}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function HeaderRow() {
  return (
    <div className={`hidden min-[1360px]:grid ${COLS} gap-2 items-end px-4 py-1.5 bg-muted/40 text-[11px] text-muted-foreground`}>
      <span>상품</span><span className="text-right">위킵</span><span className="text-right">쿠팡</span><span className="text-right">이동·내부</span>
      <span className="text-right">입고 예정</span><span className="text-right">하루 출고</span><RunwayAxis /><span className="text-right">소진일</span>
      <span>상태</span><span className="text-right" title="최근 90일 판매 매출 기준 ABC 등급">판매 규모</span><span className="text-right">재고 가치</span>
      <span className="hidden 2xl:block text-right" title="구글시트 「CS 문의·리뷰 이력」의 「유통기한원장」 탭. 지금 출고분 기준 가장 빠른 날짜">유통기한</span>
    </div>
  );
}

function Badge({ status, coupangMissing }: { status: InvStatus; coupangMissing?: boolean }) {
  const t = STATUS_TONE[status];
  return (
    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-medium whitespace-nowrap border"
      style={{ color: t.color, background: t.surface, borderColor: t.border === "transparent" ? "var(--border)" : t.border }}>
      {status === "soldout" && coupangMissing ? "위킵 품절" : STATUS_LABEL[status]}
      {status === "soldout" && coupangMissing && <span className="ml-1 font-normal opacity-80">(쿠팡 미입력)</span>}
    </span>
  );
}

const fmtDays = (n: number | null) => (n === null ? "계산 불가" : `${fmtSpeed(n)}일`);

// 검색어를 칠 때마다 표가 다시 그려져도 바뀌지 않은 행은 건너뛰게 memo(행 객체·onSelect 는 그대로 넘어온다)
const Row = memo(function Row({ row, asOf, first, active, onSelect }: { row: InventoryRowX; asOf: string | null; first: boolean; active: boolean; onSelect: (sku: string) => void }) {
  const other = row.transit === null && row.internal === null ? null : (row.transit ?? 0) + (row.internal ?? 0);
  // 너티에 쿠팡 재고가 들어 있으면 위킵 쪽·쿠팡 쪽 남은 날을 둘 다 보인다(판정은 짧은 쪽)
  const both = row.coupang !== null && row.coupang_per_day !== null;
  const name = (
    <span className="min-w-0">
      <ProductName name={row.bare_name} full={row.name}
        sub={[row.supplier, ...row.tags.filter((t) => t === "파손" || t === "마케팅용"), row.note ? `메모: ${row.note}` : null,
          row.confidence !== "확실" && !row.confirmed ? `매칭 ${row.confidence}` : null,
          row.held ? (row.last_shipout ? `마지막 출고 ${md(row.last_shipout)}` : "읽은 기간 출고 없음") : null].filter(Boolean).join(" · ") || BRAND_LABEL[row.brand]} />
      <OptionAlertBadge row={row} />
      <span className="hidden min-[1360px]:block 2xl:hidden"><ExpiryInline expiry={row.expiry} /></span>
    </span>
  );
  return (
    <button type="button" onClick={() => onSelect(row.sku_no)} aria-expanded={active} data-tour={first ? "inventory-row" : undefined}
      className={`w-full text-left border-t first:border-t-0 px-3 sm:px-4 py-2 hover:bg-muted/40 ${active ? "bg-muted/50" : ""}`}>
      {/* 데스크톱: 한 줄 */}
      <div className={`hidden min-[1360px]:grid ${COLS} gap-2 items-center num text-xs`}>
        {name}
        <span className="text-right">{fmtInt(row.available)}{both && <span className="block text-[10px] text-muted-foreground">{fmtDays(row.runway_wekeep)}</span>}</span>
        <span className="text-right text-muted-foreground" title={coupangTitle(row)}>
          {row.brand === "nutty" || row.coupang !== null ? coupangText(row) : ""}
          {both && <span className="block text-[10px]">{fmtDays(row.runway_coupang)}</span>}
          {coupangSourceLabel(row) && <span className="block text-[10px] whitespace-nowrap" style={row.coupang_source === "manual" ? { color: "var(--sig-warn)" } : undefined}>{coupangSourceLabel(row)}</span>}
        </span>
        <span className="text-right text-muted-foreground">{other === null ? "" : fmtInt(other)}</span>
        <span className="text-right" style={row.incoming ? { color: "#2563eb" } : undefined}>
          {row.incoming ? `${fmtInt(row.incoming.qty)} · ${md(row.incoming.expected_at)}` : ""}
        </span>
        <span className="text-right" title={row.speed.unknown ? `판단 불가: 최근 ${RATE_DAYS_WIDE}일 중 재고 있던 날 ${MIN_STOCK_DAYS}일 미만. 시트 방식: ${row.sheet_basis}` : `재고 있던 날 ${row.speed.days}일(최근 ${row.speed.window ?? RATE_DAYS}일 중) 위킵 출고 ${fmtInt(row.speed.total)}개 ÷ ${row.speed.days}일. 시트 방식: ${row.sheet_basis}`}>
          {row.speed.unknown ? <span className="text-muted-foreground">판단 불가</span> : fmtSpeed(row.speed.perDay)}
          <span className="block text-[10px] text-muted-foreground">시트 {fmtSpeed(row.sheet_per_day)}</span>
        </span>
        <span data-tour={first ? "inventory-bar" : undefined}><RunwayBar row={row} asOf={asOf} /></span>
        <span className="text-right">{md(row.stockout_date)}</span>
        <span><Badge status={row.status} coupangMissing={row.coupang_missing} /></span>
        <ScaleCell row={row} />
        <span className="text-right">{row.total_stock <= 0 ? <span className="text-muted-foreground">-</span> : row.value === null ? <span className="text-muted-foreground">원가 없음</span> : fmtWon(row.value)}</span>
        <span className="hidden 2xl:block text-right"><ExpiryCell expiry={row.expiry} /></span>
      </div>
      {/* 휴대폰: 세 줄 */}
      <div className="min-[1360px]:hidden space-y-1.5">
        <div className="flex items-start gap-2">{name}<span className="ml-auto shrink-0 flex items-center gap-1"><ScaleBadge row={row} /><Badge status={row.status} coupangMissing={row.coupang_missing} /></span></div>
        <RunwayBar row={row} asOf={asOf} />
        <p className="num text-[11px] text-muted-foreground">
          위킵 {fmtInt(row.available)}{both ? `(${fmtDays(row.runway_wekeep)})` : ""}{row.brand === "nutty" || row.coupang !== null ? ` · 쿠팡 ${coupangText(row)}${both ? `(${fmtDays(row.runway_coupang)})` : ""}${coupangSourceLabel(row) ? ` ${coupangSourceLabel(row)}` : ""}` : ""} · 하루 {row.speed.unknown ? "판단 불가" : fmtSpeed(row.speed.perDay)}(시트 {fmtSpeed(row.sheet_per_day)})
          · 소진 {md(row.stockout_date)} · {row.total_stock <= 0 ? "재고 0" : row.value === null ? "원가 없음" : fmtManWon(row.value)}
          {row.incoming ? ` · 입고 ${fmtInt(row.incoming.qty)}(${md(row.incoming.expected_at)})` : ""}
          {row.scale.basis === "sales" ? ` · 90일 판매 ${fmtManWon(row.scale.value ?? 0)}` : row.scale.basis === "shipout" ? ` · 출고 기준 ${fmtManWon(row.scale.value ?? 0)}` : ""}
          {expiryMobileText(row.expiry)}
        </p>
      </div>
    </button>
  );
});

/** 규칙 한 줄 안 쿠팡 근거. WING 값이 새로우면 그쪽, 아니면 손 입력 + 판매 원장(옛 방식) */
function CoupangRule({ data }: { data: Exclude<InventoryResponse, { setupNeeded: true }> }) {
  const rg = data.coupang_rg;
  if (rg?.fresh) {
    return (
      <span>
        (쿠팡 재고 = WING 로켓그로스 {md(rg.date)} 판매 가능 · 하루 판매 = 로켓그로스 최근 30일 판매(취소 뺌) ÷ 재고 있던 날, 옵션 묶음은 낱개로 풀어 셈.
        입고 중은 남은 날에 안 넣고 상세에 「입고 중 포함」으로 따로)
      </span>
    );
  }
  return (
    <span>
      (쿠팡 재고 = 설정 손 입력{rg ? ` · WING 값이 ${md(rg.date)} 기준이라 오래돼 안 씀` : ""} · 하루 판매 = 판매 원장 쿠팡
      {data.coupang_window ? ` ${md(data.coupang_window.from)} ~ ${md(data.coupang_window.to)}` : ""}, 묶음은 낱개로 풀어 셈. 판매자배송이 섞일 수 있음
      {data.coupang_unmapped ? <span title={data.coupang_unmapped.products.join(" / ")}> · 판매 구성표에 없는 쿠팡 판매 상품 {data.coupang_unmapped.products.length}개 · {fmtInt(data.coupang_unmapped.qty)}개는 낱개로 못 풀어 빠짐</span> : null})
    </span>
  );
}

/** 쿠팡 로켓그로스 경고: 짝 없는 옵션에 재고가 있음 · 값이 오래됨 */
function CoupangRgNotice({ data }: { data: Exclude<InventoryResponse, { setupNeeded: true }> }) {
  const rg = data.coupang_rg;
  if (!rg) {
    return data.coupang_rg_error ? (
      <div className="rounded-lg border px-3 py-2 text-sm" style={{ background: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)", color: "var(--sig-warn)" }}>
        쿠팡 로켓그로스 재고 표를 읽지 못해 손 입력 쿠팡 재고로 판정했습니다: {data.coupang_rg_error}
      </div>
    ) : null;
  }
  const stray = rg.unmapped_with_stock;
  return (
    <>
      {stray.length > 0 && (
        <div data-tour="inventory-coupang-unmapped" className="rounded-lg border px-3 py-2 text-sm" style={{ background: "var(--sig-danger-surface)", borderColor: "var(--sig-danger-border)", color: "var(--sig-danger)" }}>
          쿠팡 로켓그로스 옵션 {stray.length}개가 위킵 SKU 와 짝이 없어 쿠팡 재고에서 빠졌습니다(판매 가능 {fmtInt(stray.reduce((a, u) => a + u.orderable, 0))}묶음 · 입고 중 {fmtInt(stray.reduce((a, u) => a + u.inbound, 0))}묶음).
          <span className="block text-xs mt-0.5 text-foreground">{stray.map((u) => `${u.name} (옵션 ${u.vendor_item_id})`).join(" · ")}</span>
          <span className="block text-xs mt-0.5 text-muted-foreground">볼트 짝짓기 초안(settings/collectors/raw/coupang-rg/coupang-rg-sku-map.draft.json)에 줄을 더하고 수집기를 --push-only 로 다시 보내면 사라집니다.</span>
        </div>
      )}
      {!rg.fresh && (
        <div className="rounded-lg border px-3 py-2 text-sm" style={{ background: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)", color: "var(--sig-warn)" }}>
          쿠팡 로켓그로스 재고가 {rg.date} 기준({rg.age_days}일 전)이라 쓰지 않고 손 입력 쿠팡 재고로 판정했습니다. WING 로그인이 풀렸는지 확인하세요.
        </div>
      )}
    </>
  );
}

/** 이 브라우저에 기억한 보기. 없거나 모르는 값이면 null(마운트 뒤에 읽는다: 서버 그림과 어긋나지 않게). 판정은 src/lib/inventory-sheet.ts parseInvView */
function readSavedView(): InvView | null {
  try { return parseInvView(window.localStorage.getItem(INV_VIEW_KEY)); } catch { return null; }
}
function saveView(v: InvView) {
  try { window.localStorage.setItem(INV_VIEW_KEY, v); } catch { /* 저장 못 해도 화면은 그대로 */ }
}

/** 「제품별 / 쿠팡 옵션별 / 가격」 보기 전환. 옵션 쪽 버튼에 품절임박·품절 옵션 수를 같이 보인다 */
function ViewToggle({ view, onChange, data }: { view: InvView; onChange: (v: InvView) => void; data: Exclude<InventoryResponse, { setupNeeded: true }> }) {
  // WING 원천이 오래되면(fresh=false) 옛 기준일 숫자를 오늘 것처럼 띄우지 않는다. 표 안에서는 「오래됨」과 같이 보인다
  const opts = data.coupang_rg?.fresh ? data.coupang_options ?? [] : [];
  const soon = opts.filter((o) => o.status === "soon").length;
  const soldout = opts.filter((o) => o.status === "soldout" && !o.no_sales_30d).length;
  const btn = (v: InvView) => `px-2 py-0.5 rounded ${view === v ? "bg-card shadow-sm text-foreground" : "text-muted-foreground"}`;
  return (
    <div data-tour="inventory-view" className="flex items-center gap-1 text-xs">
      <span className="text-muted-foreground">보기</span>
      <div className="flex gap-0.5 rounded-md bg-muted p-0.5" role="group" aria-label="표 보기">
        <button type="button" onClick={() => onChange("product")} aria-pressed={view === "product"} className={btn("product")}>제품별</button>
        <button type="button" onClick={() => onChange("sheet")} aria-pressed={view === "sheet"} className={btn("sheet")}
          title="옛 구글시트처럼 한 상품 한 줄. 브랜드 → 제품명 → 용량 순, 머리를 누르면 그 칸으로 정렬">시트처럼</button>
        <button type="button" onClick={() => onChange("options")} aria-pressed={view === "options"} className={btn("options")}
          title="쿠팡 로켓그로스 옵션(세트) 하나에 한 줄. 세트마다 재고·입고·품절이 따로입니다">
          쿠팡 옵션별
          {soldout > 0 && <span className="num ml-1" style={{ color: RG_OPTION_TONE.soldout.color }}>품절 {soldout}</span>}
          {soon > 0 && <span className="num ml-1" style={{ color: RG_OPTION_TONE.soon.color }}>임박 {soon}</span>}
        </button>
        <button type="button" onClick={() => onChange("price")} aria-pressed={view === "price"} className={btn("price")}
          title="같은 제품을 판매처별로 묶어 판매가·개당가를 나란히 봅니다">가격</button>
      </div>
    </div>
  );
}

/** 제품별 표 너티 행: 쿠팡 옵션 중 품절(30일 판매 있던 것)·품절임박이 있으면 작게. 행을 누르면 상세에 옵션별 표가 있다 */
function OptionAlertBadge({ row }: { row: InventoryRow }) {
  const a = row.coupang_rg?.option_alerts;
  if (!a || (a.soon === 0 && a.soldout === 0)) return null;
  const parts = [a.soon ? `품절임박 ${a.soon}` : null, a.soldout ? `품절 ${a.soldout}` : null].filter(Boolean).join(" · ");
  const tone = a.soldout ? RG_OPTION_TONE.soldout : RG_OPTION_TONE.soon;
  return (
    <span className="mt-0.5 inline-flex items-center px-1.5 py-px rounded text-[10px] font-medium whitespace-nowrap border"
      style={{ color: tone.color, background: tone.surface, borderColor: tone.border }}
      title="쿠팡 로켓그로스 세트 옵션 중 품절·품절임박인 것. 행을 누르면 상세에 옵션별 표, 위 「쿠팡 옵션별」 보기에서 전체 옵션">
      쿠팡 옵션 {parts}
    </span>
  );
}

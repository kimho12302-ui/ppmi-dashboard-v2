"use client";

// 재고 화면 「가격」 보기 (2026-12-03). 기획: 볼트 Work/PPMI/projects/마케팅-대시보드/판매가-관리판-기획-2026-12-03.md 4절.
// 2026-12-04 김호가 고른 시안 B 「깔끔한 표형」으로 다시 그림:
//   ① 맨 위 「고칠 것 N」: 같은 묶음에서 가장 싼 판매처보다 개당 15% 이상 비싼 곳, 개당 차이 금액 큰 순. 누르면 표의 그 줄로 가서 펼침
//   ② 「여러 판매처에서 파는 제품」 표(price-grid.tsx, 640px 미만은 카드 price-mobile.tsx): 칸에는 개당가 하나, 비싼 칸만 주황
//   ③ 접힌 한 줄 세 개(price-buckets.tsx): 한 곳에서만 파는 제품 · 지금 파는 판매처가 없는 제품 · 연결 안 된 판매중 상품(연결 확인 표)
//   설명 문장은 「도움말」 하나로 접고, 지금 손댈 경고(수집 멈춤·수집 누락·위킵 7일 넘어 자동 끔·재료 표 못 읽음)만 밖에 한 줄씩.
//   분류·「고칠 것」은 src/lib/price-board-view.ts(서버 판정 rep·flag·alert·compare 를 그대로 씀), 계산은 src/lib/price-board-core.ts(서버).
//   가격 쓰기(대시보드에서 판매처 가격 바꾸기)는 없다(김호 결정 대기).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { inBrandTab } from "@/lib/inventory";
import { SPREAD_ALERT_PCT, isStaleColumn } from "@/lib/price-board-core";
import { classifyBoard, shownCompare, storeGroupName, usedColumns, type FixItem } from "@/lib/price-board-view";
import { fmtInt, md, type InventoryRowX } from "../inventory-ui";
import { AutoMark, FLAG_TONE } from "./price-cell";
import { PriceGrid } from "./price-grid";
import { PriceMobile } from "./price-mobile";
import { Bucket, ProductList } from "./price-buckets";
import { bundleLabel, columnLabelOf, pctLabel } from "./price-text";
import { UnmatchedTable, type MapPayload } from "./unmatched-table";
import type { UnlinkTarget } from "./price-history";
import type { PriceBoardReady, PriceBoardResponse, StockInfo } from "./types";

type RemoveItem = { channel: string; store: string; product_id: string; option_id: string; remove: true };
type SaveItem = MapPayload | RemoveItem;
/** 저장 뒤 알림. undoText = 「되돌리기」를 눌렀을 때 띄울 문구(자동 연결 칸을 풀었다 되돌리면 직접 확인으로 저장된다) */
type Notice = { text: string; error: boolean; undo: SaveItem[] | null; undoText?: string };
const keyOf = (i: { channel: string; store: string; product_id: string; option_id: string }) => ({ channel: i.channel, store: i.store, product_id: i.product_id, option_id: i.option_id });

export function PriceBoard({ tabKey, own, invRows }: { tabKey: string; own: readonly string[]; invRows: readonly InventoryRowX[] }) {
  const [data, setData] = useState<PriceBoardResponse | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const inflight = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    inflight.current?.abort();
    const ctrl = new AbortController();
    inflight.current = ctrl;
    setFailed(null);
    try {
      const res = await fetch("/api/price-board", { cache: "no-store", signal: ctrl.signal });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || String(res.status));
      if (!ctrl.signal.aborted) setData(json as PriceBoardResponse);
    } catch (e) {
      if (!ctrl.signal.aborted) setFailed(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => { load(); return () => inflight.current?.abort(); }, [load]);

  /** 저장. undo = 이 저장을 되돌리는 요청(알림의 「되돌리기」) */
  const save = useCallback(async (items: SaveItem[], undo: SaveItem[] | null, opts: { text?: string; undoText?: string } = {}) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/price-board/map", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error([json.error, ...(json.details ?? [])].filter(Boolean).join(" · ") || String(res.status));
      setNotice({ text: opts.text ?? (json.removed ? `연결 ${json.removed}개를 풀었습니다` : `${json.saved}개를 확인했습니다`), error: false, undo, undoText: opts.undoText });
      await load();
    } catch (e) {
      setNotice({ text: `저장 못 함: ${e instanceof Error ? e.message : String(e)}`, error: true, undo: null });
    } finally {
      setBusy(false);
    }
  }, [load]);

  const stock = useMemo(() => {
    const m = new Map<string, StockInfo>();
    for (const r of invRows) m.set(r.sku_no, { per_day: r.speed.unknown ? null : r.speed.perDay, runway: r.runway, name: r.name });
    return m;
  }, [invRows]);

  if (failed) {
    return (
      <div className="rounded-lg border p-3 text-sm" style={{ background: "var(--sig-danger-surface)", borderColor: "var(--sig-danger-border)", color: "var(--sig-danger)" }}>
        가격판을 읽지 못했습니다. ({failed})
        <button type="button" onClick={load} className="ml-2 min-h-7 underline underline-offset-2">다시 읽기</button>
      </div>
    );
  }
  if (!data) return <div className="h-40 rounded-xl border bg-muted/30 animate-pulse" />;
  if (data.setupNeeded) {
    return (
      <div className="rounded-lg border px-3 py-2 text-sm" style={{ background: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)", color: "var(--sig-warn)" }}>
        가격판 준비 전입니다: {data.why}. Supabase SQL Editor 에서 <code>docs/sql/2026-12-03-price-board.sql</code> 을 실행하고, 아침 수집이 가격을 한 번 보내면 표가 보입니다.
      </div>
    );
  }
  if (data.latest === null) {
    return (
      <div className="rounded-lg border px-3 py-2 text-sm text-muted-foreground">
        아직 수집된 판매처 가격이 없습니다. 아침 수집(판매처 3곳 가격 읽기)이 한 번 돌면 표가 보입니다.
        <button type="button" onClick={load} className="ml-2 min-h-7 underline underline-offset-2 text-foreground">다시 읽기</button>
      </div>
    );
  }
  return (
    <>
      <Ready data={data} tabKey={tabKey} own={own} stock={stock} busy={busy} save={save} reload={load} />
      {notice && <NoticeToast notice={notice} busy={busy} save={save} onClose={() => setNotice(null)} />}
    </>
  );
}

function Ready({ data, tabKey, own, stock, busy, save, reload }: {
  data: PriceBoardReady; tabKey: string; own: readonly string[]; stock: Map<string, StockInfo>; busy: boolean;
  save: (items: SaveItem[], undo: SaveItem[] | null, opts?: { text?: string; undoText?: string }) => void; reload: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [folds, setFolds] = useState<Set<string>>(new Set());
  const [alertOnly, setAlertOnly] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [buckets, setBuckets] = useState<Set<"single" | "none" | "unmatched">>(new Set());
  const flip = (k: "single" | "none" | "unmatched") => setBuckets((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const label = useMemo(() => columnLabelOf(data.columns), [data.columns]);

  const groups = useMemo(() => data.groups.filter((g) => inBrandTab({ brand: g.brand, supplier: g.supplier }, tabKey, own)), [data.groups, tabKey, own]);
  const view = useMemo(() => classifyBoard(groups, data.columns.map((c) => c.key)), [groups, data.columns]);
  const shown = shownCompare(view.compare, alertOnly, view.fixes.length);
  const cols = usedColumns(data.columns, shown);
  const hiddenCols = data.columns.filter((c) => !cols.includes(c));
  const stale = data.columns.filter((c) => c.snap_date && isStaleColumn(c.snap_date, data.today));

  const unmatched = useMemo(() => data.unmatched.filter((u) => tabKey === "all" || (!!u.tab && inBrandTab(u.tab, tabKey, own))), [data.unmatched, tabKey, own]);
  const unmatchedOn = unmatched.filter((u) => u.on_sale).length;
  const untabbed = tabKey === "all" ? 0 : data.unmatched.filter((u) => !u.tab).length;
  const connected = groups.reduce((n, g) => n + g.rows.reduce((m, r) => m + Object.values(r.cells).flat().length, 0), 0);
  // 이 탭에서 위킵 매칭으로 자동 연결된 판매처 상품 수(서버 전체 수가 아니라 탭 기준)
  const autoCount = groups.reduce((n, g) => n + g.rows.reduce((m, r) => m + Object.values(r.cells).flat().filter((c) => c.auto).length, 0), 0);

  const toggleFold = (k: string) => setFolds((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const jump = (f: FixItem) => {
    const id = `${f.product_key}|${f.bundle_qty ?? "set"}`;
    setAlertOnly(false);
    if (f.folded) setFolds((s) => new Set(s).add(f.product_key));
    setOpen(id);
    // 넓은 표와 좁은 카드가 둘 다 DOM 에 있으므로 보이는 쪽을 고른다
    setTimeout(() => {
      const el = [...document.querySelectorAll<HTMLElement>(`[data-price-row="${CSS.escape(id)}"]`)].find((e) => e.offsetParent !== null);
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
  };
  const unlink = (t: UnlinkTarget) => save([{ ...keyOf(t.cell), remove: true }],
    [{ ...keyOf(t.cell), product_key: t.product_key, sku_no: t.sku_no, bundle_qty: t.bundle_qty }],
    t.cell.auto ? { text: "자동 연결을 풀었습니다. 다음 수집에도 다시 붙지 않습니다", undoText: "되돌렸습니다. 이 상품은 이제 직접 확인으로 저장됐습니다(위킵 자동 연결 아님)" } : {});
  const gridProps = { products: shown, cols, label, stock, open, setOpen, folds, toggleFold, busy, onUnlink: unlink };
  const noneCount = view.none.length;

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h2 className="text-lg font-semibold">판매처 가격</h2>
        <p className="text-xs sm:text-sm text-muted-foreground">
          <span className="num">{data.latest}</span> 아침 수집 기준 · 제품 <span className="num">{groups.length}</span>개: 비교 <span className="num">{view.compare.length}</span>
          {" "}· 한 곳 <span className="num">{view.single.length}</span> · 판매처 없음 <span className="num">{noneCount}</span>
        </p>
        <button type="button" data-tour="inventory-price-rule" onClick={() => setHelpOpen((v) => !v)} aria-expanded={helpOpen}
          className="min-h-8 inline-flex items-center gap-1.5 rounded text-sm text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2">
          <span aria-hidden className="inline-flex h-4 w-4 items-center justify-center rounded-full border text-[11px]">?</span>도움말
        </button>
        {helpOpen && <Help data={data} hiddenCols={groups.length ? hiddenCols.map((c) => `${c.label}${c.snap_date ? "" : "(수집 없음)"}`) : []} autoCount={autoCount} reload={reload} />}
      </header>

      {/* 지금 손댈 경고는 도움말에 접지 않고 한 줄씩 */}
      {data.warnings.map((w) => <Alert key={w}>{w}</Alert>)}
      {data.wekeep?.state === "off" && data.wekeep.snap_date && (
        <Alert>위킵 매칭표가 {md(data.wekeep.snap_date)} 뒤로 안 바뀌어(7일 넘음) 자동 연결을 껐습니다. 아래 「연결 안 된 판매중 상품」에 제안으로 보입니다.</Alert>
      )}
      {Object.keys(data.dropped ?? {}).length > 0 && (
        <Alert>직전 수집에 있던 상품이 이번에 안 들어옴(판매가를 못 읽었을 수 있음): {Object.entries(data.dropped ?? {}).map(([k, v]) => `${label(k)} ${v.missing}개(${md(v.prev_date)} → ${md(v.date)})`).join(", ")}</Alert>
      )}
      {data.wekeep?.state === "stale" && data.wekeep.snap_date && (
        <Alert tone="muted">위킵 매칭표가 {md(data.wekeep.snap_date)} 뒤로 3일 넘게 안 바뀌었습니다. 그 뒤 위킵에서 바꾼 연결은 자동 연결에 빠졌을 수 있습니다.</Alert>
      )}
      {stale.length > 0 && <Alert>수집이 멈췄을 수 있는 판매처: {stale.map((c) => `${c.label}(${md(c.snap_date)} 읽음)`).join(", ")}</Alert>}

      <FixList fixes={view.fixes} empty={groups.length === 0} label={label} onPick={jump} />

      <section data-tour="inventory-price-table" className="rounded-xl border bg-card overflow-hidden">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pt-4 pb-3">
          <h3 className="text-base font-semibold">여러 판매처에서 파는 제품 <span className="num">{view.compare.length}</span></h3>
          <p className="text-xs text-muted-foreground">칸 숫자 = 개당가(원). 줄을 누르면 판매가·정상가·연결 근거가 열립니다.</p>
          {(() => {
            const on = alertOnly && view.fixes.length > 0;
            return (
              <button type="button" onClick={() => setAlertOnly(!alertOnly)} aria-pressed={on} disabled={view.fixes.length === 0}
                title={view.fixes.length === 0 ? `판매처끼리 ${SPREAD_ALERT_PCT}% 이상 차이 나는 제품이 없어 거를 것이 없습니다` : undefined}
                className="ml-auto min-h-7 rounded-md border px-2 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50 disabled:hover:text-muted-foreground"
                style={on ? { color: FLAG_TONE.high.color, borderColor: FLAG_TONE.high.border, background: FLAG_TONE.high.surface } : undefined}>
                차이 {SPREAD_ALERT_PCT}% 이상만
              </button>
            );
          })()}
        </div>
        {shown.length === 0 ? (
          <p className="border-t px-4 py-3 text-xs text-muted-foreground">
            {groups.length === 0 ? "이 탭에 연결 확정된 상품이 아직 없습니다. 아래 「연결 안 된 판매중 상품」에서 확인하면 여기 들어옵니다." : "두 곳 이상에서 파는 제품이 없습니다. 아래 「한 곳에서만 파는 제품」을 보세요."}
          </p>
        ) : (
          <>
            <div className="hidden lg:block border-t"><PriceGrid {...gridProps} /></div>
            <div className="lg:hidden border-t"><PriceMobile {...gridProps} /></div>
          </>
        )}
      </section>

      <div className="space-y-2">
        <Bucket title={<>한 곳에서만 파는 제품 <span className="num">{view.single.length}</span>개</>} sub="비교할 판매처가 없어 가격 차이를 따지지 않습니다 · 펼쳐 보기"
          open={buckets.has("single")} onToggle={() => flip("single")}>
          <ProductList products={view.single} mode="single" label={label} stock={stock} busy={busy} onUnlink={unlink} />
        </Bucket>
        <Bucket title={<>지금 파는 판매처가 없는 제품 <span className="num">{noneCount}</span>개</>} sub="품절·판매 중지·세트 등 · 펼쳐 보기"
          open={buckets.has("none")} onToggle={() => flip("none")}>
          <ProductList products={view.none} mode="none" label={label} stock={stock} busy={busy} onUnlink={unlink} />
        </Bucket>
        <Bucket tour="inventory-price-unmatched" title={<>연결 안 된 판매중 상품 <span className="num">{fmtInt(unmatchedOn)}</span>개</>} sub="확인하기"
          open={buckets.has("unmatched")} onToggle={() => flip("unmatched")}>
          {untabbed > 0 && <p className="px-4 pt-2 text-xs text-muted-foreground">브랜드를 못 정한 연결 안 된 상품 {untabbed}개는 「전체」 탭에서 보입니다.</p>}
          <UnmatchedTable embedded items={unmatched} catalog={data.catalog} columnLabel={label} busy={busy} connected={connected} autoConnected={autoCount}
            onSave={(p) => save(p, p.map((x) => ({ ...keyOf(x), remove: true as const })))} />
        </Bucket>
      </div>
    </div>
  );
}

/** 도움말 밖 한 줄 알림. warn = 지금 손댈 것(주황), muted = 알아 둘 것(회색) */
function Alert({ children, tone = "warn" }: { children: ReactNode; tone?: "warn" | "muted" }) {
  return tone === "warn"
    ? <p className="rounded-lg border px-3 py-2 text-xs" style={{ background: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)", color: "var(--sig-warn)" }}>{children}</p>
    : <p className="rounded-lg border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">{children}</p>;
}

/** 「고칠 것 N」: 줄마다 제품 ×묶음 · 비싼 곳 가격 · 싼 곳 가격 · +금액(%). 누르면 표의 그 줄로 */
function FixList({ fixes, empty, label, onPick }: { fixes: readonly FixItem[]; empty: boolean; label: (k: string) => string; onPick: (f: FixItem) => void }) {
  return (
    <section data-tour="inventory-price-summary" aria-labelledby="price-fix-h" className="rounded-xl border bg-card px-4 py-4 sm:px-6">
      <h3 id="price-fix-h" className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-lg font-bold">고칠 것 <span className="num" style={fixes.length ? { color: FLAG_TONE.high.color } : undefined}>{fixes.length}</span></span>
        <span className="text-xs font-normal text-muted-foreground">가장 싼 판매처보다 개당 {SPREAD_ALERT_PCT}% 이상 비싼 묶음 · 차이 큰 순</span>
      </h3>
      {empty ? (
        <p className="mt-2 text-sm text-muted-foreground">연결된 상품이 없어 아직 비교 전입니다. 아래 「연결 안 된 판매중 상품」에서 확인하면 비교됩니다.</p>
      ) : fixes.length === 0 ? (
        <p className="mt-2 text-sm text-muted-foreground">판매처끼리 {SPREAD_ALERT_PCT}% 이상 차이 나는 제품이 없습니다</p>
      ) : (
        <ol className="mt-2 divide-y">
          {fixes.map((f, i) => (
            <li key={`${f.product_key}|${f.bundle_qty}`}>
              <button type="button" onClick={() => onPick(f)} title="표에서 이 줄 보기"
                className="min-h-10 w-full grid grid-cols-[20px_minmax(0,1fr)] sm:grid-cols-[28px_220px_minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 py-2 text-left text-sm rounded hover:bg-muted/40 focus-visible:outline focus-visible:outline-2">
                <span className="num text-muted-foreground">{i + 1}</span>
                <b className="font-semibold">{f.product_key} {bundleLabel(f.bundle_qty)}</b>
                <span className="col-start-2 sm:col-start-auto">
                  <span className="whitespace-nowrap">{storeGroupName(f.dear_columns, label)} <b className="num">{fmtInt(f.dear_unit)}</b></span>
                  <span className="text-muted-foreground"> · </span>
                  <span className="whitespace-nowrap">{storeGroupName(f.cheap_columns, label)} <b className="num">{fmtInt(f.cheap_unit)}</b></span>
                </span>
                <span className="num col-start-2 sm:col-start-auto font-semibold sm:text-right" style={{ color: FLAG_TONE.high.color }}>
                  +{fmtInt(f.diff_won)}원 ({pctLabel(f.diff_pct)})
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** 도움말: 소제목 넷(칸 숫자 / 주황 칸 / 비교에서 빠지는 것 / 자동 연결), 문단당 두 문장. 숨긴 열·범위 밖 스토어(밸런스랩·카페24 3번 몰) 제외·새로 읽기는 끝에 */
function Help({ data, hiddenCols, autoCount, reload }: { data: PriceBoardReady; hiddenCols: string[]; autoCount: number; reload: () => void }) {
  const w = data.wekeep;
  return (
    <div className="mt-1 grid gap-3 rounded-lg border bg-card px-4 py-3 text-xs text-muted-foreground leading-relaxed sm:grid-cols-2">
      <HelpPart title="칸 숫자">
        개당가 = 판매가 ÷ 묶음 수이고, 판매가는 판매자 즉시할인을 뺀 상품 페이지 값입니다. 판매처마다 판매 중인 옵션 중 개당가가 가장 낮은 하나로 비교합니다(쿠팡 로켓그로스는 위너 옵션 우선).
      </HelpPart>
      <HelpPart title={<><span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border align-middle" style={{ background: FLAG_TONE.high.surface, borderColor: FLAG_TONE.high.border }} />주황 칸</>}>
        같은 묶음에서 가장 싼 판매처보다 개당 {SPREAD_ALERT_PCT}% 이상 비싼 칸이고, 「고칠 것」에 모입니다. 「차이」는 (가장 비싼 곳 − 가장 싼 곳) ÷ 가장 싼 곳이며 판매가로만 냅니다.
      </HelpPart>
      <HelpPart title="비교에서 빠지는 것">
        품절·판매 중지, 이벤트·샘플가(다른 판매처의 10% 미만이거나 이름에 「100원딜」), 0원(못 읽은 값), 섞음 세트는 표 칸에 흐린 한 단어로만 보입니다. 마진은 판매가 − 원가 × 묶음 수로, 판매처 수수료·배송비를 빼기 전입니다.
      </HelpPart>
      <HelpPart title="자동 연결">
        {!w || !w.snap_date || w.state === "none"
          ? <>위킵 매칭표가 아직 없어 자동 연결이 꺼져 있습니다. 아침 수집이 한 번 돌면 켜집니다.</>
          : w.state === "off"
            ? <>위킵 매칭표가 7일 넘게 안 바뀌어 자동 연결을 껐습니다. 연결 안 된 상품은 맨 아래 「연결 안 된 판매중 상품」에서 확인합니다.</>
            : <><AutoMark /> 은 위킵 매칭관리({md(w.snap_date)} 기준)로 자동 연결한 판매처 상품입니다(이 탭 {fmtInt(autoCount)}개). 틀리면 줄을 눌러 그 판매처의 「연결 풀기」를 누르면 다시 붙지 않습니다.</>}
      </HelpPart>
      <div className="sm:col-span-2 space-y-1">
        {hiddenCols.length > 0 && <p>두 곳 이상 비교되는 상품이 없는 판매처 열은 표에서 숨겼습니다: {hiddenCols.join(", ")}.</p>}
        {data.out_of_scope > 0 && <p>밸런스랩 스토어와 안 쓰는 카페24 3번 몰의 상품 {fmtInt(data.out_of_scope)}개는 비교에서 뺐습니다.</p>}
        <p>가격은 아침 수집이 하루 한 번 쌓습니다. 대시보드에서 판매처 가격을 바꾸는 기능은 아직 없습니다.</p>
        <p className="flex flex-wrap gap-3 pt-0.5">
          <button type="button" onClick={reload} className="min-h-7 underline underline-offset-2 text-foreground">새로 읽기</button>
          <a href="/settings?tab=products" className="min-h-7 inline-flex items-center underline underline-offset-2 text-foreground">제품 목록</a>
        </p>
      </div>
    </div>
  );
}

function HelpPart({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div>
      <p className="mb-0.5 text-sm font-semibold text-foreground">{title}</p>
      <p>{children}</p>
    </div>
  );
}

/** 저장 알림(화면 아래 고정). 맨 아래 「연결 안 된」 목록에서 눌러도 보이게 */
function NoticeToast({ notice, busy, save, onClose }: {
  notice: Notice; busy: boolean; save: (items: SaveItem[], undo: SaveItem[] | null, opts?: { text?: string }) => void; onClose: () => void;
}) {
  return (
    <div role="status" aria-live="polite"
      className="fixed inset-x-3 bottom-20 lg:bottom-4 z-50 mx-auto flex max-w-xl flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 text-xs shadow-lg"
      style={{ color: notice.error ? "var(--sig-danger)" : "var(--foreground)" }}>
      <span className="min-w-0 flex-1">{notice.text}</span>
      {notice.undo && <button type="button" disabled={busy} onClick={() => save(notice.undo!, null, notice.undoText ? { text: notice.undoText } : {})} className="min-h-7 rounded border px-2 text-foreground hover:bg-muted disabled:opacity-50">되돌리기</button>}
      <button type="button" onClick={onClose} aria-label="알림 닫기" className="min-h-7 rounded px-2 text-muted-foreground hover:bg-muted">닫기</button>
    </div>
  );
}

"use client";

// 재고 화면 「가격」 보기 (2026-12-03). 기획: 볼트 Work/PPMI/projects/마케팅-대시보드/판매가-관리판-기획-2026-12-03.md 4절.
//   ★ 김호 12-03 확정: 같은 제품을 묶어서 같이 봐야 가격 비교·조정이 된다 → 제품 머리줄 아래 묶음 수 행, 열 = 판매처, 칸 = 판매가·개당가.
//   12-03 화면 리뷰 반영: 표 위에 결론 3줄(누르면 그 줄로), 경보 제품 → 차이 큰 순, 판매 중인 칸 없는 제품은 맨 아래 접힘,
//   칸이 하나도 없는 판매처 열은 숨기고 한 줄 안내, 640px 미만은 카드 목록(price-mobile.tsx).
//   계산은 src/lib/price-board-core.ts(서버). 하루 출고·남은 날은 재고 화면이 이미 가진 행(sku_no)에서 붙인다.
//   가격 쓰기(대시보드에서 판매처 가격 바꾸기)는 없다(김호 결정 대기). 칸 부품(price-cell.tsx)에 「수정」 자리만 둔다.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { inBrandTab } from "@/lib/inventory";
import { SPREAD_ALERT_PCT, isStaleColumn, type BoardGroup } from "@/lib/price-board-core";
import { FinePrint } from "@/components/ui/fine-print";
import { md, type InventoryRowX } from "../inventory-ui";
import { AutoMark, FLAG_TONE } from "./price-cell";
import { PriceTable } from "./price-table";
import { PriceMobile } from "./price-mobile";
import { columnLabelOf, groupSentence, rowId } from "./price-text";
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
  return <Ready data={data} tabKey={tabKey} own={own} stock={stock} busy={busy} notice={notice} save={save} reload={load} />;
}

function Ready({ data, tabKey, own, stock, busy, notice, save, reload }: {
  data: PriceBoardReady; tabKey: string; own: readonly string[]; stock: Map<string, StockInfo>; busy: boolean;
  notice: Notice | null;
  save: (items: SaveItem[], undo: SaveItem[] | null, opts?: { text?: string; undoText?: string }) => void; reload: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [alertOnly, setAlertOnly] = useState(false);
  const [showIdle, setShowIdle] = useState(false);
  const label = useMemo(() => columnLabelOf(data.columns), [data.columns]);

  const groups = useMemo(() => data.groups.filter((g) => inBrandTab({ brand: g.brand, supplier: g.supplier }, tabKey, own)), [data.groups, tabKey, own]);
  const live = groups.filter((g) => g.live);
  const idle = groups.filter((g) => !g.live);
  const shown = alertOnly ? live.filter((g) => g.alert) : live;
  const alerts = live.filter((g) => g.alert);
  // 칸이 하나도 없는 판매처 열은 숨긴다(이 탭 기준)
  // 화면에 실제로 그리는 제품(접힌 「판매 중인 칸 없는 제품」은 펼쳤을 때만) 기준으로 열을 고른다(카페24 열이 통째로 「-」로 남던 것, 12-03 2차 리뷰)
  const drawn = [...shown, ...(showIdle && !alertOnly ? idle : [])];
  const used = new Set(drawn.flatMap((g) => g.rows.flatMap((r) => Object.keys(r.cells).filter((k) => r.cells[k].length))));
  const cols = data.columns.filter((c) => used.has(c.key));
  const hiddenCols = data.columns.filter((c) => !used.has(c.key));
  const showCost = groups.some((g) => g.rows.some((r) => r.bundle_cost !== null));
  const stale = data.columns.filter((c) => c.snap_date && isStaleColumn(c.snap_date, data.today));

  const unmatched = useMemo(() => data.unmatched.filter((u) => tabKey === "all" || (!!u.tab && inBrandTab(u.tab, tabKey, own))), [data.unmatched, tabKey, own]);
  const untabbed = tabKey === "all" ? 0 : data.unmatched.filter((u) => !u.tab).length;
  const connected = groups.reduce((n, g) => n + g.rows.reduce((m, r) => m + Object.values(r.cells).flat().length, 0), 0);
  // 이 탭에서 위킵 매칭으로 자동 연결된 판매처 상품 수(리뷰 L3: 서버 전체 수가 아니라 탭 기준)
  const autoCount = groups.reduce((n, g) => n + g.rows.reduce((m, r) => m + Object.values(r.cells).flat().filter((c) => c.auto).length, 0), 0);

  const jump = (g: BoardGroup) => {
    const row = g.rows.find((r) => r.bundle_qty === g.top_bundle && r.alert);
    if (!row) return;
    const id = rowId(g, row);
    setAlertOnly(false);
    setOpen(id);
    requestAnimationFrame(() => document.querySelector(`[data-price-row="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };
  const unlink = (t: UnlinkTarget) => save([{ ...keyOf(t.cell), remove: true }],
    [{ ...keyOf(t.cell), product_key: t.product_key, sku_no: t.sku_no, bundle_qty: t.bundle_qty }],
    t.cell.auto ? { text: "자동 연결을 풀었습니다. 다음 수집에도 다시 붙지 않습니다", undoText: "되돌렸습니다. 이 상품은 이제 직접 확인으로 저장됐습니다(위킵 자동 연결 아님)" } : {});

  return (
    <div className="space-y-3">
      {/* 결론 3줄: 어느 제품·묶음·판매처가 몇 % 비싼지. 누르면 그 줄로 */}
      <section data-tour="inventory-price-summary" className="rounded-xl border bg-card px-3 sm:px-4 py-2.5 space-y-1">
        {groups.length === 0 ? (
          <p className="text-sm text-muted-foreground">연결된 상품이 없어 아직 비교 전입니다. 아래 「연결 확인 필요」에서 확인하면 비교됩니다.</p>
        ) : alerts.length === 0 ? (
          <p className="text-sm text-muted-foreground">판매처끼리 개당가가 {SPREAD_ALERT_PCT}% 이상 차이 나는 제품 없음</p>
        ) : (
          <>
            <p className="text-sm font-semibold">판매처끼리 {SPREAD_ALERT_PCT}% 이상 차이 나는 제품 {alerts.length}개</p>
            <ul className="space-y-0.5">
              {alerts.slice(0, 3).map((g) => (
                <li key={g.product_key}>
                  <button type="button" onClick={() => jump(g)} className="min-h-7 text-left text-sm hover:underline underline-offset-2">
                    <span className="font-medium">{g.product_key}</span>{" "}
                    <span style={{ color: FLAG_TONE.high.color }}>{groupSentence(g, label)}</span>
                  </button>
                </li>
              ))}
            </ul>
            {alerts.length > 3 && <p className="text-xs text-muted-foreground">그 밖 {alerts.length - 3}개는 표 위쪽에 차이 큰 순으로 있습니다</p>}
          </>
        )}
      </section>

      <FinePrint id="inventory-price-rule" tour="inventory-price-rule"
        summary={<>개당가 = 판매가 ÷ 묶음 수 · 판매처마다 판매 중 최저 하나로 비교 · 마진은 수수료 빼기 전</>}
        after={<>
          <button type="button" onClick={reload} className="min-h-7 underline underline-offset-2 text-foreground">새로 읽기</button>
          <a href="/settings?tab=products" className="ml-2 min-h-7 underline underline-offset-2 text-foreground">제품 목록</a>
        </>}>
        <p>
          칸의 큰 숫자는 묶음이면 개당가, 낱개면 판매가(판매자 즉시할인을 뺀, 상품 페이지에 보이는 값)입니다. 작은 줄: 판매가·할인율, 정상가(할인 전), 쿠폰까지 뺀 고객가(판매처가 알려 줄 때만).
          판매처끼리 비교는 판매처마다 대표값 하나로만 합니다: 판매 중인 옵션 중 개당가 최저(쿠팡 로켓그로스는 위너인 옵션 우선). 같은 판매처의 다른 옵션·판매 안 하는 옵션은 접혀 있고 비교·색에서 빠집니다.
          판매 중인 판매처가 2곳 미만이면 「비교 대상 없음」. 차이 경보: 최고 대표값이 최저의 {SPREAD_ALERT_PCT}% 이상 비쌈(최저 칸 파랑, 비싼 칸 주황). 개당가 비교는 판매가로만 냅니다(쿠팡만 고객가를 알아서 고객가로 비교하면 쿠팡만 싸게 보임).
          다른 판매처·정상가의 10% 미만이거나 이름에 「100원딜」처럼 가격이 박힌 칸은 「이벤트·샘플가」로 보이고 대표값·경보·마진에서 빠집니다. 이름에 맛보기·샘플·이벤트 등만 있으면 「이벤트·샘플?」 표시만 하고 비교에 넣습니다. 판매처 상태가 판매 중이어도 재고 0(품절)인 칸은 대표값에서 빠집니다. 판매가 0원은 못 읽은 값으로 보고 「0원(확인 필요)」로 보이며 개당가·마진·비교·변경 이력에서 뺍니다. 원가는 설정 &gt; 재고 &gt; 원가 × 묶음 수, 마진 = 판매 중 최저 판매가 − 원가(판매처 수수료·배송비 빼기 전).
          가격은 아침 수집이 하루 한 번 쌓고, 전날과 다르면 「바뀐 가격」 이력에 남습니다. 대시보드에서 판매처 가격을 바꾸는 기능은 아직 없습니다.
        </p>
      </FinePrint>
      {data.warnings.length > 0 && (
        <div className="rounded-lg border px-3 py-2 text-xs space-y-0.5" style={{ background: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)", color: "var(--sig-warn)" }}>
          {data.warnings.map((w) => <p key={w}>{w}</p>)}
        </div>
      )}
      {data.wekeep && <WekeepLine w={data.wekeep} auto={autoCount} />}
      {Object.keys(data.dropped ?? {}).length > 0 && (
        <p className="text-xs" style={{ color: "var(--sig-warn)" }}>
          직전 수집에 있던 상품이 이번에 안 들어옴(판매가를 못 읽었을 수 있음): {Object.entries(data.dropped ?? {}).map(([k, v]) => `${label(k)} ${v.missing}개(${md(v.prev_date)} → ${md(v.date)})`).join(", ")}
        </p>
      )}
      {stale.length > 0 && (
        <p className="text-xs" style={{ color: "var(--sig-warn)" }}>
          수집이 멈췄을 수 있는 판매처: {stale.map((c) => `${c.label}(${md(c.snap_date)} 읽음)`).join(", ")}
        </p>
      )}
      {notice && (
        <p className="text-xs flex items-center gap-2" style={{ color: notice.error ? "var(--sig-danger)" : "var(--muted-foreground)" }}>
          {notice.text}
          {notice.undo && <button type="button" disabled={busy} onClick={() => save(notice.undo!, null, notice.undoText ? { text: notice.undoText } : {})} className="min-h-7 rounded border px-2 text-foreground hover:bg-muted disabled:opacity-50">되돌리기</button>}
        </p>
      )}

      <section data-tour="inventory-price-table" className="rounded-xl border bg-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2.5">
          <span className="text-sm font-semibold">제품별 판매처 가격</span>
          <span className="num text-sm text-muted-foreground">{live.length}</span>
          {alerts.length > 0 && (
            <button type="button" onClick={() => setAlertOnly(!alertOnly)} aria-pressed={alertOnly}
              className="min-h-7 rounded-md border px-2 text-xs" style={{ color: FLAG_TONE.high.color, borderColor: FLAG_TONE.high.border, background: alertOnly ? FLAG_TONE.high.surface : undefined }}>
              {alertOnly ? "전체 보기" : `차이 ${SPREAD_ALERT_PCT}% 이상만`}
            </button>
          )}
          {/* 범례 */}
          <span className="ml-auto flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground" aria-label="색 범례">
            <Legend tone={FLAG_TONE.low} text="판매처끼리 최저" />
            <Legend tone={FLAG_TONE.high} text={`${SPREAD_ALERT_PCT}% 이상 비쌈`} />
            <span className="inline-flex items-center gap-1"><span className="inline-block h-2.5 w-2.5 rounded-sm border" />판매 안 함(글씨 흐림)</span>
            <span className="inline-flex items-center gap-1"><AutoMark />= 위킵 매칭으로 자동 연결</span>
          </span>
        </div>
        {((hiddenCols.length > 0 && groups.length > 0) || data.out_of_scope > 0) && (
          <p className="px-3 sm:px-4 pb-2 text-xs text-muted-foreground">
            {hiddenCols.length > 0 && groups.length > 0 && <>이 탭에 상품이 없는 판매처 열 숨김: {hiddenCols.map((c) => `${c.label}${c.snap_date ? "" : "(수집 없음)"}`).join(", ")}. </>}
            {data.out_of_scope > 0 && <>밸런스랩 스토어 {data.out_of_scope}개 제외(재고 화면 범위 밖).</>}
          </p>
        )}
        {shown.length === 0 ? (
          <p className="border-t px-4 py-3 text-xs text-muted-foreground">
            {groups.length === 0 ? "이 탭에 연결 확정된 상품이 아직 없습니다. 아래 「연결 확인 필요」에서 확인하면 여기 들어옵니다." : "차이 경보 난 제품 없음"}
          </p>
        ) : (
          <>
            <div className="hidden sm:block">
              <PriceTable groups={shown} cols={cols} label={label} stock={stock} open={open} setOpen={setOpen} busy={busy} onUnlink={unlink} showCost={showCost} />
            </div>
            <div className="sm:hidden"><PriceMobile groups={shown} cols={cols} label={label} busy={busy} onUnlink={unlink} /></div>
          </>
        )}
        {idle.length > 0 && !alertOnly && (
          <div className="border-t">
            <button type="button" onClick={() => setShowIdle((v) => !v)} aria-expanded={showIdle}
              className="min-h-7 w-full px-3 sm:px-4 py-2 text-left text-xs text-muted-foreground hover:bg-muted/40">
              판매 중인 칸이 하나도 없는 제품 {idle.length}개 {showIdle ? "▾" : "▸"}
            </button>
            {showIdle && (
              <>
                <div className="hidden sm:block">
                  <PriceTable groups={idle} cols={cols} label={label} stock={stock} open={open} setOpen={setOpen} busy={busy} onUnlink={unlink} showCost={showCost} />
                </div>
                <div className="sm:hidden"><PriceMobile groups={idle} cols={cols} label={label} busy={busy} onUnlink={unlink} /></div>
              </>
            )}
          </div>
        )}
      </section>

      {untabbed > 0 && <p className="text-xs text-muted-foreground">브랜드를 못 정한 연결 안 된 상품 {untabbed}개는 「전체」 탭에서 보입니다.</p>}
      <UnmatchedTable items={unmatched} catalog={data.catalog} columnLabel={label} busy={busy} connected={connected} autoConnected={autoCount}
        onSave={(p) => save(p, p.map((x) => ({ ...keyOf(x), remove: true as const })))} />
    </div>
  );
}

/** 위킵 매칭 안내 한 줄. 오래됨·자동 끔 알림도 이 자리에 한 줄로(주황 상자 아님) */
function WekeepLine({ w, auto }: { w: NonNullable<PriceBoardReady["wekeep"]>; auto: number }) {
  const how = "근거는 「자동」 표시에 마우스를 올리면(좁은 화면은 줄을 누르면) 보입니다. 틀리면 그 줄 왼쪽 ▸ 를 눌러 「연결 풀기」";
  if (!w.snap_date || w.state === "none") return <p className="text-xs text-muted-foreground">위킵 매칭표가 아직 없어 자동 연결이 꺼져 있습니다(아침 수집이 한 번 돌면 켜짐).</p>;
  if (w.state === "off") {
    return <p className="text-xs" style={{ color: "var(--sig-warn)" }}>위킵 매칭표가 {md(w.snap_date)} 뒤로 안 바뀌어(7일 넘음) 자동 연결을 껐습니다. 아래 「연결 확인 필요」에 제안으로 보입니다.</p>;
  }
  return (
    <p className="text-xs text-muted-foreground" title="위킵 매칭관리(판매처 상품 → 위킵 제품 × 개수)와 상품 번호·지금 이름이 같거나 이름·옵션이 정확히 같은 상품은 직접 확인 없이 연결합니다. 직접 확인한 연결이 언제나 이기고, 「연결 풀기」 한 상품은 다시 붙지 않습니다">
      위킵 매칭관리({md(w.snap_date)} 기준)로 판매처 상품 {auto}개를 자동으로 연결했습니다
      {w.state === "stale" && <span style={{ color: "var(--sig-warn)" }}>(매칭표가 3일 넘게 안 바뀜, 그 뒤 위킵에서 바꾼 것은 빠졌을 수 있음)</span>}. {how}.
    </p>
  );
}

function Legend({ tone, text }: { tone: { color: string; surface: string; border: string }; text: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="inline-block h-2.5 w-2.5 rounded-sm border" style={{ background: tone.surface, borderColor: tone.border }} />
      <span style={{ color: tone.color }}>{text}</span>
    </span>
  );
}

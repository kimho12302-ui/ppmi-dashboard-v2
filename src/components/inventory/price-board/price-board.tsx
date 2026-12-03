"use client";

// 재고 화면 「가격」 보기 (2026-12-03). 기획: 볼트 Work/PPMI/projects/마케팅-대시보드/판매가-관리판-기획-2026-12-03.md 4절.
//   ★ 김호 12-03 확정: 같은 제품을 묶어서 같이 봐야 가격 비교·조정이 된다 → 제품 머리줄 아래 묶음 수 행, 열 = 판매처, 칸 = 판매가·개당가.
//   표 한 장, 그래프 없음. 행을 누르면 그 행의 변경 이력. 아래 「연결 확인 필요」 표.
//   계산은 src/lib/price-board-core.ts(서버). 하루 출고·남은 날은 재고 화면이 이미 가진 행(sku_no)에서 붙인다(서버에서 재고 계산을 다시 돌리지 않게).
//   가격 쓰기(대시보드에서 판매처 가격 바꾸기)는 없다(김호 결정 대기). 칸 부품(price-cell.tsx)에 「수정」을 붙일 자리만 둔다.
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { inBrandTab } from "@/lib/inventory";
import { SPREAD_ALERT_PCT, isStaleColumn, type BoardRow, type Cell } from "@/lib/price-board-core";
import { FinePrint } from "@/components/ui/fine-print";
import { fmtInt, fmtSpeed, md, type InventoryRowX } from "../inventory-ui";
import { PriceCell, FLAG_TONE } from "./price-cell";
import { PriceHistory } from "./price-history";
import { UnmatchedTable, type MapPayload } from "./unmatched-table";
import type { PriceBoardReady, PriceBoardResponse, StockInfo } from "./types";

const won = (n: number | null | undefined) => (n === null || n === undefined ? "-" : `${fmtInt(n)}원`);
const pctText = (n: number | null | undefined) => (n === null || n === undefined ? "-" : `${n.toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`);
const days = (n: number | null | undefined) => (n === null || n === undefined || !Number.isFinite(n) ? "-" : `${Math.round(n)}일`);

export function PriceBoard({ tabKey, own, invRows }: { tabKey: string; own: readonly string[]; invRows: readonly InventoryRowX[] }) {
  const [data, setData] = useState<PriceBoardResponse | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [alertOnly, setAlertOnly] = useState(false);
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

  const save = useCallback(async (items: (MapPayload | { channel: string; store: string; product_id: string; option_id: string; remove: true })[]) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/price-board/map", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error([json.error, ...(json.details ?? [])].filter(Boolean).join(" · ") || String(res.status));
      setNotice(json.removed ? `연결 ${json.removed}개를 풀었습니다` : `${json.saved}개를 확인했습니다`);
      await load();
    } catch (e) {
      setNotice(`저장 못 함: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  }, [load]);

  const stock = useMemo(() => {
    const m = new Map<string, StockInfo>();
    for (const r of invRows) m.set(r.sku_no, { per_day: r.speed.unknown ? null : r.speed.perDay, runway: r.runway, name: r.bare_name || r.name });
    return m;
  }, [invRows]);

  if (failed) {
    return (
      <div className="rounded-lg border p-3 text-sm" style={{ background: "var(--sig-danger-surface)", borderColor: "var(--sig-danger-border)", color: "var(--sig-danger)" }}>
        가격판을 읽지 못했습니다. ({failed})
        <button type="button" onClick={load} className="ml-2 underline underline-offset-2">다시 읽기</button>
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
        <button type="button" onClick={load} className="ml-2 underline underline-offset-2 text-foreground">다시 읽기</button>
      </div>
    );
  }
  return <Ready data={data} tabKey={tabKey} own={own} stock={stock} busy={busy} notice={notice} open={open} setOpen={setOpen}
    alertOnly={alertOnly} setAlertOnly={setAlertOnly} save={save} reload={load} />;
}

function Ready({ data, tabKey, own, stock, busy, notice, open, setOpen, alertOnly, setAlertOnly, save, reload }: {
  data: PriceBoardReady; tabKey: string; own: readonly string[]; stock: Map<string, StockInfo>; busy: boolean; notice: string | null;
  open: string | null; setOpen: (f: (o: string | null) => string | null) => void; alertOnly: boolean; setAlertOnly: (v: boolean) => void;
  save: (items: (MapPayload | { channel: string; store: string; product_id: string; option_id: string; remove: true })[]) => void; reload: () => void;
}) {
  const groups = useMemo(() => data.groups.filter((g) => inBrandTab({ brand: g.brand, supplier: g.supplier }, tabKey, own)), [data.groups, tabKey, own]);
  const shown = alertOnly ? groups.filter((g) => g.alert) : groups;
  const alerts = groups.filter((g) => g.alert).length;
  // 브랜드 탭은 서버가 정한다(u.tab: 제안 제품 → 수집기 brand 글자·상품명). 못 정한 것은 「전체」 탭에만 보이고 다른 탭에서는 개수만
  const unmatched = useMemo(() => data.unmatched.filter((u) => tabKey === "all" || (!!u.tab && inBrandTab(u.tab, tabKey, own))), [data.unmatched, tabKey, own]);
  const untabbed = tabKey === "all" ? 0 : data.unmatched.filter((u) => !u.tab).length;
  const cols = data.columns;
  const colLabel = (k: string) => cols.find((c) => c.key === k)?.label ?? k;
  const stale = (d: string | null) => isStaleColumn(d, data.today);

  return (
    <div className="space-y-3">
      <FinePrint id="inventory-price-rule" tour="inventory-price-rule"
        summary={<>개당가 = 판매가 ÷ 묶음 수 · 판매처끼리 {SPREAD_ALERT_PCT}% 이상 차이 나면 색 · 마진은 수수료 빼기 전</>}
        after={<button type="button" onClick={reload} className="underline underline-offset-2 text-foreground">새로 읽기</button>}>
        <p>
          칸의 큰 숫자는 판매가(판매자 즉시할인을 뺀, 상품 페이지에 보이는 값)입니다. 작은 줄: 정상가(할인 전)와 할인율, 묶음이면 개당가, 쿠폰까지 뺀 고객가(판매처가 알려 줄 때만, 판매가와 다를 때).
          판매가 0원은 못 읽은 값으로 보고 「0원(확인 필요)」로 보이며 개당가·마진·비교·변경 이력에서 뺍니다. 개당가 비교와 차이 경보는 판매가로만 냅니다(쿠팡만 고객가를 알아서 고객가로 비교하면 쿠팡만 싸게 보임). 판매중지·품절 칸은 흐리게 보이고 비교에서 빠집니다.
          차이 경보: 같은 묶음 수 줄에서 판매 중인 판매처가 둘 이상이고 최저 개당가 대비 최고가 {SPREAD_ALERT_PCT}% 이상. 최저 칸은 파랑, 기준 넘게 비싼 칸은 주황.
          원가는 설정 &gt; 재고 &gt; 원가(시트 정본) × 묶음 수, 마진 = 판매 중 최저 판매가 − 원가(판매처 수수료·배송비 빼기 전). 하루 출고·남은 날은 재고 표와 같은 값입니다.
          가격은 아침 수집이 판매처 화면에서 읽어 하루 한 번 쌓이고, 전날과 다르면 「바뀐 가격」 이력에 남습니다. 대시보드에서 판매처 가격을 바꾸는 기능은 아직 없습니다.
        </p>
      </FinePrint>
      {data.warnings.length > 0 && (
        <div className="rounded-lg border px-3 py-2 text-xs" style={{ background: "var(--sig-warn-surface)", borderColor: "var(--sig-warn-border)", color: "var(--sig-warn)" }}>
          {data.warnings.join(" · ")}
        </div>
      )}
      {notice && <p className="text-xs" style={{ color: notice.startsWith("저장 못 함") ? "var(--sig-danger)" : "var(--muted-foreground)" }}>{notice}</p>}

      <section data-tour="inventory-price-table" className="rounded-xl border bg-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2.5">
          <span className="text-sm font-semibold">제품별 판매처 가격</span>
          <span className="num text-sm text-muted-foreground">{groups.length}</span>
          {alerts > 0 && (
            <button type="button" onClick={() => setAlertOnly(!alertOnly)} aria-pressed={alertOnly}
              className="rounded-md border px-2 py-0.5 text-xs" style={{ color: FLAG_TONE.high.color, borderColor: FLAG_TONE.high.border, background: alertOnly ? FLAG_TONE.high.surface : undefined }}>
              차이 {SPREAD_ALERT_PCT}% 이상 제품 {alerts}{alertOnly ? " · 전체 보기" : ""}
            </button>
          )}
          {data.out_of_scope > 0 && <span className="ml-auto text-xs text-muted-foreground" title="밸런스랩 스토어는 재고 화면 범위 밖이라 표에 넣지 않음">범위 밖 {data.out_of_scope}개 제외</span>}
        </div>
        {shown.length === 0 ? (
          <p className="border-t px-4 py-3 text-xs text-muted-foreground">
            {groups.length === 0 ? "이 탭에 연결 확정된 상품이 아직 없습니다. 아래 「연결 확인 필요」에서 확인하면 여기 들어옵니다." : "차이 경보 난 제품 없음"}
          </p>
        ) : (
          <div className="border-t overflow-x-auto">
            <table className="w-full text-xs min-w-[880px]">
              <thead>
                <tr className="border-b text-muted-foreground">
                  <th className="sticky left-0 bg-card text-left font-normal px-3 py-1.5 w-[200px]">제품 · 묶음</th>
                  {cols.map((c) => (
                    <th key={c.key} className="text-left font-normal px-1.5 py-1.5 min-w-[130px]">
                      <span className="block text-foreground">{c.label}</span>
                      <span className="num text-[10px]" style={stale(c.snap_date) ? { color: "var(--sig-warn)" } : undefined}
                        title={!c.snap_date ? "이 판매처 가격 수집이 아직 없습니다" : stale(c.snap_date) ? "읽은 날이 한국 날짜 오늘보다 하루 넘게 지났습니다(수집이 멈췄을 수 있음)" : "이 판매처 가격을 읽은 날"}>
                        {c.snap_date ? `${md(c.snap_date)} 읽음` : "수집 없음"}
                      </span>
                    </th>
                  ))}
                  <th className="text-right font-normal px-2 whitespace-nowrap">개당가 차이</th>
                  <th className="text-right font-normal px-3 whitespace-nowrap">원가 · 마진</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((g) => {
                  const s = g.sku_no ? stock.get(g.sku_no) : undefined;
                  return (
                    <Fragment key={g.product_key}>
                      <tr className="border-b bg-muted/30">
                        <td colSpan={cols.length + 3} className="px-3 py-1.5">
                          {/* 이름은 재고 표와 같게(위킵 이름). 연결 이름(product_key)은 마우스 올림 */}
                          <span className="font-semibold text-sm" title={`연결 이름: ${g.product_key}`}>{s?.name ?? g.product_key}</span>
                          <span className="num ml-2 text-muted-foreground">개당 {won(g.min_unit)}{g.max_unit !== g.min_unit ? ` ~ ${won(g.max_unit)}` : ""}</span>
                          {g.alert && <span className="ml-2 rounded px-1.5 py-px text-[10px] font-medium border" style={{ color: FLAG_TONE.high.color, borderColor: FLAG_TONE.high.border, background: FLAG_TONE.high.surface }}>판매처 차이</span>}
                          <span className="num ml-2 text-muted-foreground">원가 {g.unit_cost === null ? "-" : won(g.unit_cost)}</span>
                          {s && <span className="num ml-2 text-muted-foreground">하루 출고 {fmtSpeed(s.per_day)} · 남은 날 {days(s.runway)}</span>}
                        </td>
                      </tr>
                      {g.rows.map((r) => {
                        const id = `${g.product_key}|${r.bundle_qty ?? "set"}`;
                        return (
                          <Fragment key={id}>
                            <BundleRow row={r} cols={cols.map((c) => c.key)} active={open === id} onClick={() => setOpen((o) => (o === id ? null : id))} />
                            {open === id && (
                              <tr className="border-b"><td colSpan={cols.length + 3} className="p-0">
                                <PriceHistory row={r} columns={cols} busy={busy}
                                  onUnlink={(c: Cell) => save([{ channel: c.channel, store: c.store, product_id: c.product_id, option_id: c.option_id, remove: true }])} />
                              </td></tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {untabbed > 0 && <p className="text-xs text-muted-foreground">브랜드를 못 정한 연결 안 된 상품 {untabbed}개는 「전체」 탭에서 보입니다.</p>}
      <UnmatchedTable items={unmatched} catalog={data.catalog} columnLabel={colLabel} busy={busy} onSave={(p) => save(p)} />
    </div>
  );
}

function BundleRow({ row, cols, active, onClick }: { row: BoardRow; cols: readonly string[]; active: boolean; onClick: () => void }) {
  return (
    <tr onClick={onClick} aria-expanded={active} className={`border-b align-top cursor-pointer hover:bg-muted/30 ${active ? "bg-muted/40" : ""}`}>
      <td className="sticky left-0 bg-card px-3 py-1.5 whitespace-nowrap">
        <span className="num text-sm">{row.bundle_qty === null ? "세트" : `×${row.bundle_qty}`}</span>
        {row.changes.length > 0 && <span className="ml-1 text-[10px] text-muted-foreground">변경 {row.changes.length}</span>}
      </td>
      {cols.map((k) => (
        <td key={k} className="px-1.5 py-1.5">
          {row.cells[k]?.length ? (
            <div className="space-y-1">{row.cells[k].map((c) => <PriceCell key={c.listing} cell={c} bundle={row.bundle_qty} />)}</div>
          ) : <span className="text-muted-foreground">-</span>}
        </td>
      ))}
      <td className="num px-2 py-1.5 text-right whitespace-nowrap" style={row.alert ? { color: FLAG_TONE.high.color, fontWeight: 600 } : undefined}
        title={row.min_unit !== null ? `판매 중 개당가 ${won(row.min_unit)} ~ ${won(row.max_unit)}` : "판매 중인 칸 없음"}>
        {row.bundle_qty === null ? "-" : pctText(row.spread_pct)}
      </td>
      <td className="num px-3 py-1.5 text-right whitespace-nowrap">
        {row.bundle_cost === null ? <span className="text-muted-foreground">-</span> : (
          <>
            <span className="block text-muted-foreground">원가 {won(row.bundle_cost)}</span>
            <span className="block" style={row.margin_min !== null && row.margin_min < 0 ? { color: "var(--sig-danger)" } : undefined}
              title="판매 중 최저 판매가 − 원가 × 묶음 수. 판매처 수수료·배송비 빼기 전">
              {won(row.margin_min)} ({pctText(row.margin_min_pct)})
            </span>
          </>
        )}
      </td>
    </tr>
  );
}

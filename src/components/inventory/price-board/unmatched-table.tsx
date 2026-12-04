"use client";

// 「가격」 보기 아래 「연결 확인 필요」: 제품·묶음 수가 확정 안 된 판매처 상품. 숨기지 않는다.
//   서버 제안(src/lib/price-board-match.ts)을 「확인」하면 listing_map 에 확정된다. 「수정」으로 제품·묶음 수를 고쳐 확정한다.
//   12-03 화면 리뷰: 검색·판매처 거르기, 체크박스 + 「고른 것 확인」, 확신 점 3단계 + 근거 한 줄, 제안 없음은 접힌 묶음, 「연결됨 N / 전체 M」
import { useMemo, useState } from "react";
import type { UnmatchedListing } from "@/lib/price-board-core";
import type { Confidence } from "@/lib/price-board-match";
import { fmtInt } from "../inventory-ui";
import type { CatalogEntry } from "./types";

const CONF: Record<Confidence, { label: string; color: string; dots: number }> = {
  high: { label: "확신 높음", color: "var(--sig-ok)", dots: 3 },
  medium: { label: "확인 필요", color: "var(--muted-foreground)", dots: 2 },
  low: { label: "의심", color: "var(--sig-warn)", dots: 1 },
};

export interface MapPayload { channel: string; store: string; product_id: string; option_id: string; product_key: string; sku_no: string | null; bundle_qty: number | null }

const toPayload = (u: UnmatchedListing): MapPayload | null => (u.suggested ? {
  channel: u.channel, store: u.store, product_id: u.product_id, option_id: u.option_id,
  product_key: u.suggested.product_key, sku_no: u.suggested.sku_no, bundle_qty: u.suggested.bundle_qty,
} : null);
const btn = "min-h-7 rounded border px-2 hover:bg-muted disabled:opacity-50";

export function UnmatchedTable({ items, catalog, columnLabel, busy, connected, autoConnected = 0, onSave, embedded = false }: {
  items: readonly UnmatchedListing[]; catalog: readonly CatalogEntry[]; columnLabel: (key: string) => string; busy: boolean; connected: number; autoConnected?: number;
  /** 바깥 접힌 줄(「연결 안 된 판매중 상품」) 안에 넣을 때: 제목·테두리·data-tour 없이(2026-12-04 시안 B) */
  embedded?: boolean;
  onSave: (payload: MapPayload[]) => void;
}) {
  const [showOff, setShowOff] = useState(false);
  const [showNone, setShowNone] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [col, setCol] = useState("all");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const columns = useMemo(() => [...new Set(items.map((u) => u.column))], [items]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return items.filter((u) => (showOff || u.on_sale) && (col === "all" || u.column === col)
      && (!needle || `${u.product_name ?? ""} ${u.option_name ?? ""} ${u.suggested?.product_key ?? ""}`.toLowerCase().includes(needle)));
  }, [items, showOff, col, q]);
  const withSug = filtered.filter((u) => u.suggested);
  const noSug = filtered.filter((u) => !u.suggested);
  const off = items.filter((u) => !u.on_sale).length;
  const bulk = withSug.filter((u) => u.suggested!.confidence === "high");
  const pickedItems = withSug.filter((u) => picked.has(u.listing));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const confirm = (list: readonly UnmatchedListing[]) => {
    const p = list.map(toPayload).filter((x): x is MapPayload => !!x);
    if (p.length) { onSave(p); setPicked(new Set()); }
  };
  const total = connected + items.length;

  const row = (u: UnmatchedListing) => (
    <tr key={u.listing} className={`border-b last:border-0 align-top ${u.on_sale ? "" : "text-muted-foreground"}`}>
      <td className="px-2 py-1.5">
        {u.suggested && <input type="checkbox" className="h-4 w-4" checked={picked.has(u.listing)} onChange={() => toggle(u.listing)}
          aria-label={`${u.product_name ?? "상품"} 고르기`} />}
      </td>
      <td className="px-2 py-1.5 whitespace-nowrap text-muted-foreground">{columnLabel(u.column)}</td>
      <td className="px-2 py-1.5 max-w-[340px]">
        <span className="block truncate" title={u.product_name ?? ""}>{u.product_name ?? "-"}</span>
        {u.option_name && <span className="block truncate text-muted-foreground" title={u.option_name}>{u.option_name}</span>}
      </td>
      <td className="num px-2 py-1.5 text-right whitespace-nowrap">{u.sale_price > 0 ? `${fmtInt(u.sale_price)}원` : "0원(확인 필요)"}</td>
      <td className="px-2 py-1.5">
        {editing === u.listing ? (
          <EditForm u={u} catalog={catalog} busy={busy} onCancel={() => setEditing(null)} onSave={(p) => { setEditing(null); onSave([p]); }} />
        ) : u.suggested ? (
          <span className="block">
            <span className="font-medium">{u.suggested.product_key}</span>{" "}
            <span className="num">{u.suggested.bundle_qty === null ? "세트" : `×${u.suggested.bundle_qty}`}</span>{" "}
            <ConfDots c={u.suggested.confidence} />
            <span className="block text-[11px] text-muted-foreground truncate max-w-[360px]" title={u.suggested.basis.join("\n")}>{u.suggested.basis[0]}</span>
            {u.suggested.candidates?.length ? <span className="block text-[11px] text-muted-foreground">다른 후보: {u.suggested.candidates.join(", ")}</span> : null}
          </span>
        ) : <span className="text-muted-foreground">제안 없음</span>}
      </td>
      <td className="px-3 py-1.5 whitespace-nowrap text-right">
        {editing !== u.listing && (
          <span className="inline-flex gap-1">
            {u.suggested && <button type="button" disabled={busy} onClick={() => confirm([u])} className={btn}>확인</button>}
            <button type="button" disabled={busy} onClick={() => setEditing(u.listing)} className={btn}>{u.suggested ? "수정" : "연결"}</button>
          </span>
        )}
      </td>
    </tr>
  );
  const head = (
    <thead className="text-muted-foreground">
      <tr className="border-b">
        <th className="w-8 px-2" aria-label="고르기" />
        <th className="text-left font-normal px-2 py-1.5 whitespace-nowrap">판매처</th>
        <th className="text-left font-normal px-2">판매처 상품</th>
        <th className="text-right font-normal px-2 whitespace-nowrap">판매가</th>
        <th className="text-left font-normal px-2">제안</th>
        <th className="px-3" />
      </tr>
    </thead>
  );

  return (
    <section data-tour={embedded ? undefined : "inventory-price-unmatched"} className={embedded ? "" : "rounded-xl border bg-card overflow-hidden"}>
      <div className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2.5">
        {!embedded && <span className="text-sm font-semibold">연결 확인 필요</span>}
        <span className="num text-sm text-muted-foreground">연결됨 {fmtInt(connected)}{autoConnected > 0 ? `(자동 ${fmtInt(autoConnected)} 포함)` : ""} / 전체 {fmtInt(total)}</span>
        <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="상품 이름 찾기" aria-label="연결 안 된 상품 찾기"
            className="min-h-7 w-40 rounded border bg-background px-2" />
          <select value={col} onChange={(e) => setCol(e.target.value)} aria-label="판매처 거르기" className="min-h-7 rounded border bg-background px-1">
            <option value="all">판매처 전체</option>
            {columns.map((c) => <option key={c} value={c}>{columnLabel(c)}</option>)}
          </select>
          {off > 0 && (
            <label className="flex items-center gap-1 text-muted-foreground">
              <input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> 판매 안 하는 상품 {off}개 포함
            </label>
          )}
          {pickedItems.length > 0 && <button type="button" disabled={busy} onClick={() => confirm(pickedItems)} className={btn}>고른 것 {pickedItems.length}개 확인</button>}
          {bulk.length > 0 && <button type="button" disabled={busy} onClick={() => confirm(bulk)} className={btn}>확신 높음 {bulk.length}개 모두 확인</button>}
        </div>
      </div>
      {withSug.length === 0 && noSug.length === 0 ? <p className="border-t px-4 py-3 text-xs text-muted-foreground">{items.length ? "찾는 조건에 맞는 상품 없음" : "모두 연결됨"}</p> : (
        <div className="border-t overflow-x-auto">
          {withSug.length > 0 && <table className="w-full text-xs">{head}<tbody>{withSug.map(row)}</tbody></table>}
          {noSug.length > 0 && (
            <div className="border-t">
              <button type="button" onClick={() => setShowNone((v) => !v)} aria-expanded={showNone}
                className="min-h-7 w-full px-3 sm:px-4 py-2 text-left text-xs text-muted-foreground hover:bg-muted/40">
                제안 없음 {noSug.length}개(이벤트 글·처음 보는 상품 등) {showNone ? "▾" : "▸"}
              </button>
              {showNone && <table className="w-full text-xs">{head}<tbody>{noSug.map(row)}</tbody></table>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function ConfDots({ c }: { c: Confidence }) {
  const t = CONF[c];
  return (
    <span className="inline-flex items-center gap-0.5 align-middle text-[11px]" style={{ color: t.color }} title={t.label}>
      {[1, 2, 3].map((i) => <span key={i} aria-hidden className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: i <= t.dots ? t.color : "var(--border)" }} />)}
      <span className="ml-0.5">{t.label}</span>
    </span>
  );
}

/** 제품 고르기(위킵 SKU 목록에서 고르거나 직접 이름) + 묶음 수(세트면 체크) */
function EditForm({ u, catalog, busy, onCancel, onSave }: {
  u: UnmatchedListing; catalog: readonly CatalogEntry[]; busy: boolean; onCancel: () => void; onSave: (p: MapPayload) => void;
}) {
  const [name, setName] = useState(u.suggested?.product_key ?? "");
  const [qty, setQty] = useState(String(u.suggested?.bundle_qty ?? 1));
  const [isSet, setIsSet] = useState(u.suggested ? u.suggested.bundle_qty === null : false);
  const listId = `price-catalog-${u.listing.replace(/[^a-zA-Z0-9]/g, "")}`;
  const hit = catalog.find((c) => c.key === name.trim());
  const n = Number(qty);
  const valid = name.trim().length > 0 && name.trim().length <= 80 && (isSet || (Number.isInteger(n) && n >= 1 && n <= 999));
  return (
    <span className="flex flex-wrap items-center gap-1">
      <input list={listId} value={name} onChange={(e) => setName(e.target.value)} placeholder="제품 이름"
        className="min-h-7 w-56 rounded border bg-background px-1.5" aria-label="제품" />
      <datalist id={listId}>{catalog.map((c) => <option key={c.sku_no} value={c.key} />)}</datalist>
      {!isSet && <input type="number" min={1} max={999} value={qty} onChange={(e) => setQty(e.target.value)}
        className="num min-h-7 w-14 rounded border bg-background px-1.5" aria-label="묶음 수" />}
      <label className="flex items-center gap-0.5"><input type="checkbox" checked={isSet} onChange={(e) => setIsSet(e.target.checked)} /> 세트</label>
      <span className="text-[11px] text-muted-foreground">{hit ? "위킵 SKU 있음" : name.trim() ? "위킵에 없는 이름(원가 없음)" : ""}</span>
      <button type="button" disabled={busy || !valid} onClick={() => onSave({
        channel: u.channel, store: u.store, product_id: u.product_id, option_id: u.option_id,
        product_key: name.trim(), sku_no: hit?.sku_no ?? null, bundle_qty: isSet ? null : n,
      })} className={btn}>저장</button>
      <button type="button" onClick={onCancel} className="min-h-7 px-1 text-muted-foreground underline underline-offset-2">취소</button>
    </span>
  );
}

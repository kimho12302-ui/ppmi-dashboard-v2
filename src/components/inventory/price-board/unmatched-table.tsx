"use client";

// 「가격」 보기 아래 「연결 확인 필요」: 제품·묶음 수가 확정 안 된 판매처 상품. 숨기지 않는다.
//   서버 제안(src/lib/price-board-match.ts)을 「확인」하면 listing_map 에 확정된다. 「수정」으로 제품·묶음 수를 고쳐 확정한다.
import { useMemo, useState } from "react";
import type { UnmatchedListing } from "@/lib/price-board-core";
import type { Confidence } from "@/lib/price-board-match";
import { fmtInt } from "../inventory-ui";
import type { CatalogEntry } from "./types";

const CONF_LABEL: Record<Confidence, string> = { high: "확신 높음", medium: "확인 필요", low: "의심" };
const CONF_TONE: Record<Confidence, string> = { high: "#16a34a", medium: "var(--muted-foreground)", low: "var(--sig-warn)" };

export interface MapPayload { channel: string; store: string; product_id: string; option_id: string; product_key: string; sku_no: string | null; bundle_qty: number | null }

export function UnmatchedTable({ items, catalog, columnLabel, busy, onSave }: {
  items: readonly UnmatchedListing[]; catalog: readonly CatalogEntry[]; columnLabel: (key: string) => string; busy: boolean;
  onSave: (payload: MapPayload[]) => void;
}) {
  const [showOff, setShowOff] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const visible = useMemo(() => items.filter((u) => showOff || u.on_sale), [items, showOff]);
  const off = items.length - items.filter((u) => u.on_sale).length;
  const bulk = visible.filter((u) => u.suggested?.confidence === "high");
  const toPayload = (u: UnmatchedListing): MapPayload | null => (u.suggested ? {
    channel: u.channel, store: u.store, product_id: u.product_id, option_id: u.option_id,
    product_key: u.suggested.product_key, sku_no: u.suggested.sku_no, bundle_qty: u.suggested.bundle_qty,
  } : null);

  return (
    <section data-tour="inventory-price-unmatched" className="rounded-xl border bg-card overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 px-3 sm:px-4 py-2.5">
        <span className="text-sm font-semibold">연결 확인 필요</span>
        <span className="num text-sm text-muted-foreground">{visible.length}</span>
        <span className="hidden sm:inline text-xs text-muted-foreground">어느 제품 몇 개 묶음인지 확인하면 위 표에 들어갑니다</span>
        <div className="ml-auto flex items-center gap-2 text-xs">
          {off > 0 && (
            <label className="flex items-center gap-1 text-muted-foreground">
              <input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> 판매 안 하는 상품 {off}개 포함
            </label>
          )}
          {bulk.length > 0 && (
            <button type="button" disabled={busy} onClick={() => onSave(bulk.map(toPayload).filter((p): p is MapPayload => !!p))}
              className="rounded-md border px-2 py-1 hover:bg-muted disabled:opacity-50">확신 높음 {bulk.length}개 모두 확인</button>
          )}
        </div>
      </div>
      {visible.length === 0 ? <p className="border-t px-4 py-3 text-xs text-muted-foreground">모두 연결됨</p> : (
        <div className="border-t overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-muted-foreground">
              <tr className="border-b">
                <th className="text-left font-normal px-3 py-1.5 whitespace-nowrap">판매처</th>
                <th className="text-left font-normal px-2">판매처 상품</th>
                <th className="text-right font-normal px-2 whitespace-nowrap">판매가</th>
                <th className="text-left font-normal px-2">제안</th>
                <th className="px-3" />
              </tr>
            </thead>
            <tbody>
              {visible.map((u) => (
                <tr key={u.listing} className={`border-b last:border-0 align-top ${u.on_sale ? "" : "opacity-60"}`}>
                  <td className="px-3 py-1.5 whitespace-nowrap text-muted-foreground">{columnLabel(u.column)}</td>
                  <td className="px-2 py-1.5 max-w-[360px]">
                    <span className="block truncate" title={u.product_name ?? ""}>{u.product_name ?? "-"}</span>
                    {u.option_name && <span className="block truncate text-muted-foreground" title={u.option_name}>{u.option_name}</span>}
                  </td>
                  <td className="num px-2 py-1.5 text-right whitespace-nowrap">{fmtInt(u.sale_price)}원</td>
                  <td className="px-2 py-1.5">
                    {editing === u.listing ? (
                      <EditForm u={u} catalog={catalog} busy={busy} onCancel={() => setEditing(null)}
                        onSave={(p) => { setEditing(null); onSave([p]); }} />
                    ) : u.suggested ? (
                      <span className="block" title={u.suggested.basis.join("\n")}>
                        <span className="font-medium">{u.suggested.product_key}</span>{" "}
                        <span className="num">{u.suggested.bundle_qty === null ? "세트" : `×${u.suggested.bundle_qty}`}</span>{" "}
                        <span className="text-[10px]" style={{ color: CONF_TONE[u.suggested.confidence] }}>{CONF_LABEL[u.suggested.confidence]}</span>
                        {u.suggested.candidates?.length ? <span className="block text-[10px] text-muted-foreground">다른 후보: {u.suggested.candidates.join(", ")}</span> : null}
                      </span>
                    ) : <span className="text-muted-foreground">제안 없음</span>}
                  </td>
                  <td className="px-3 py-1.5 whitespace-nowrap text-right">
                    {editing !== u.listing && (
                      <>
                        {u.suggested && (
                          <button type="button" disabled={busy} onClick={() => { const p = toPayload(u); if (p) onSave([p]); }}
                            className="rounded border px-1.5 py-0.5 hover:bg-muted disabled:opacity-50">확인</button>
                        )}
                        <button type="button" disabled={busy} onClick={() => setEditing(u.listing)}
                          className="ml-1 rounded border px-1.5 py-0.5 hover:bg-muted disabled:opacity-50">{u.suggested ? "수정" : "연결"}</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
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
        className="w-56 rounded border bg-background px-1.5 py-0.5" aria-label="제품" />
      <datalist id={listId}>{catalog.map((c) => <option key={c.sku_no} value={c.key} />)}</datalist>
      {!isSet && <input type="number" min={1} max={999} value={qty} onChange={(e) => setQty(e.target.value)}
        className="num w-14 rounded border bg-background px-1.5 py-0.5" aria-label="묶음 수" />}
      <label className="flex items-center gap-0.5"><input type="checkbox" checked={isSet} onChange={(e) => setIsSet(e.target.checked)} /> 세트</label>
      <span className="text-[10px] text-muted-foreground">{hit ? "위킵 SKU 있음" : name.trim() ? "위킵에 없는 이름(원가 없음)" : ""}</span>
      <button type="button" disabled={busy || !valid} onClick={() => onSave({
        channel: u.channel, store: u.store, product_id: u.product_id, option_id: u.option_id,
        product_key: name.trim(), sku_no: hit?.sku_no ?? null, bundle_qty: isSet ? null : n,
      })} className="rounded border px-1.5 py-0.5 hover:bg-muted disabled:opacity-50">저장</button>
      <button type="button" onClick={onCancel} className="text-muted-foreground underline underline-offset-2">취소</button>
    </span>
  );
}

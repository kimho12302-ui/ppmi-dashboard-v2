"use client";

import { useEffect, useState } from "react";
import {
  LOG_KIND_LABEL, PM_COL_LABELS, diffLabels, rowValues,
  type PmFields, type PmRow, type SheetConflict,
} from "@/lib/product-master-core";
import { TONE, btnGhost, btnPrimary, inputCls, postAction, resultText, type PmLogRow } from "./product-master-api";

// 「제품 목록」 한 줄을 펼친 곳(2026-12-04): 고치기 · 사용 안 함/되살리기 · 충돌 풀기 · 바뀐 이력.
// 고칠 수 있는 칸 규칙(설계 5-4): 품목코드는 빈칸 → 값만, 제품 이름은 확인 뒤에만, 카테고리·브랜드명·라인업은 경고 한 줄, 번호 둘은 자유.

const FIELDS: { key: keyof PmFields; label: string; hint?: string }[] = [
  { key: "code", label: "품목코드", hint: "빈칸일 때만 넣을 수 있습니다" },
  { key: "category", label: "카테고리" },
  { key: "brand_ko", label: "브랜드명" },
  { key: "lineup", label: "라인업" },
  { key: "product", label: "제품(이름)", hint: "판매 원장과 글자로 이어집니다. 바꾸면 확인을 한 번 더 받습니다" },
  { key: "coupang_pid", label: "쿠팡 상품번호" },
  { key: "smartstore_ad_pid", label: "광고 상품번호", hint: "같은 번호가 다른 줄에 있으면 먼저 줄이 이깁니다" },
];

function History({ id }: { id: number }) {
  const [log, setLog] = useState<PmLogRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/product-master?log=${id}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => { if (!alive) return; if (j.ok) setLog(j.log); else setErr(j.error ?? "이력을 못 읽음"); })
      .catch((e) => alive && setErr(String(e)));
    return () => { alive = false; };
  }, [id]);
  if (err) return <p className="text-[11px]" style={{ color: "var(--sig-danger)" }}>이력을 못 읽음: {err}</p>;
  if (!log) return <p className="text-[11px] text-muted-foreground">이력 읽는 중...</p>;
  if (log.length === 0) return <p className="text-[11px] text-muted-foreground">바뀐 이력 없음</p>;
  return (
    <ol className="space-y-1 text-[11px]">
      {log.map((l) => {
        const changed = diffLabels(l.before, l.after);
        return (
          <li key={l.id} className="flex flex-wrap gap-x-2">
            <span className="num text-muted-foreground">{l.at.slice(0, 16).replace("T", " ")}</span>
            <span className="font-medium">{LOG_KIND_LABEL[l.kind]}</span>
            {l.actor && <span className="text-muted-foreground">{l.actor}</span>}
            {changed.length > 0 && l.before && <span>{changed.map((c) => {
              const i = PM_COL_LABELS.indexOf(c as (typeof PM_COL_LABELS)[number]);
              return `${c} ${l.before?.[i] || "(빈칸)"} → ${l.after?.[i] || "(빈칸)"}`;
            }).join(" · ")}</span>}
            {l.note && <span className="text-muted-foreground">{l.note}</span>}
          </li>
        );
      })}
    </ol>
  );
}

function ConflictPanel({ row, conflict, onDone }: { row: PmRow; conflict: SheetConflict; onDone: (msg: string, error: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const pick = async (choice: "take_sheet" | "keep_db") => {
    if (choice === "keep_db" && !window.confirm(`${row.sheet_row}행 시트 값을 대시보드 값으로 덮을까요? 사람이 고친 시트 값이 사라집니다.`)) return;
    setBusy(true);
    const r = await postAction({ action: "resolve", id: row.id, choice, seenSheet: conflict.sheet });
    setBusy(false);
    onDone(resultText(r, choice === "take_sheet" ? `${row.sheet_row}행 시트 값을 가져왔습니다` : `${row.sheet_row}행 시트를 대시보드 값으로 덮었습니다`), !r.ok);
  };
  return (
    <div className="rounded border px-2 py-1.5 space-y-1.5" style={TONE.danger}>
      <p className="text-[11px] font-medium">시트 {row.sheet_row}행이 마지막으로 맞춘 값과 다릅니다(사람이 시트를 고친 것으로 봅니다). 자동으로 덮지 않았습니다.</p>
      <table className="w-full text-[11px] text-foreground">
        <thead><tr className="text-muted-foreground"><th className="text-left font-normal pr-2">칸</th><th className="text-left font-normal pr-2">시트</th><th className="text-left font-normal">대시보드</th></tr></thead>
        <tbody>
          {PM_COL_LABELS.map((label, i) => conflict.sheet[i] !== conflict.db[i] && (
            <tr key={label}><td className="pr-2">{label}</td><td className="pr-2 font-medium">{conflict.sheet[i] || "(빈칸)"}</td><td>{conflict.db[i] || "(빈칸)"}</td></tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btnGhost} disabled={busy} onClick={() => pick("take_sheet")}>시트 값 가져오기</button>
        <button type="button" className={btnGhost} disabled={busy} onClick={() => pick("keep_db")}>대시보드 값으로 덮기</button>
      </div>
    </div>
  );
}

export function RowDetail({ row, writeOn, conflict, adPid, onDone }: {
  row: PmRow;
  writeOn: boolean;
  conflict: SheetConflict | null;
  /** 광고 성과 「미연결」에서 들어왔을 때 넣을 광고 상품번호 */
  adPid: string | null;
  onDone: (msg: string, error: boolean) => void;
}) {
  const now = rowValues(row);
  const [draft, setDraft] = useState<PmFields>({
    code: now[0], category: now[1], brand_ko: now[2], lineup: now[3], product: now[4], coupang_pid: now[5], smartstore_ad_pid: now[6],
  });
  const [note, setNote] = useState(row.note ?? "");
  const [busy, setBusy] = useState(false);
  const [need, setNeed] = useState<{ rename?: boolean; brand?: boolean; message?: string }>({});
  const [renameOk, setRenameOk] = useState(false);
  const [brandOk, setBrandOk] = useState(false);

  const changed = (Object.keys(draft) as (keyof PmFields)[]).filter((k, i) => draft[k].trim() !== now[i]);
  const dirty = changed.length > 0 || (note.trim() || null) !== (row.note ?? null);

  const save = async (override?: Partial<PmFields>) => {
    setBusy(true);
    const patch: Record<string, unknown> = { action: "update", id: row.id, expectedUpdatedAt: row.updated_at, renameConfirmed: renameOk, newBrandConfirmed: brandOk };
    const next = { ...draft, ...override };
    (Object.keys(next) as (keyof PmFields)[]).forEach((k, i) => { if (next[k].trim() !== now[i]) patch[k] = next[k]; });
    if ((note.trim() || null) !== (row.note ?? null)) patch.note = note;
    const r = await postAction(patch);
    setBusy(false);
    if (r.body.renameConfirmNeeded || r.body.newBrand) {
      setNeed({ rename: !!r.body.renameConfirmNeeded, brand: !!r.body.newBrand, message: String(r.body.error ?? "") });
      return;
    }
    setNeed({});
    onDone(resultText(r, `${row.sheet_row}행 저장${r.body.sheetState === "synced" ? ", 시트에도 썼습니다" : ""}`), !r.ok);
  };

  const toggleActive = async () => {
    if (row.active && !window.confirm(`${row.sheet_row}행을 「사용 안 함」으로 둘까요? 시트 줄은 그대로 남고, 고르기 상자에서만 빠집니다.`)) return;
    setBusy(true);
    const r = await postAction({ action: "active", id: row.id, active: !row.active });
    setBusy(false);
    onDone(resultText(r, row.active ? `${row.sheet_row}행 사용 안 함` : `${row.sheet_row}행 되살림`), !r.ok);
  };

  return (
    <div className="space-y-3 px-2 py-2 bg-muted/30 rounded">
      {conflict && <ConflictPanel row={row} conflict={conflict} onDone={onDone} />}

      {writeOn && adPid && draft.smartstore_ad_pid !== adPid && (
        <div className="rounded border px-2 py-1.5 flex flex-wrap items-center gap-2" style={TONE.info}>
          <span className="text-[11px]">광고 상품번호 {adPid} 를 이 줄 광고 상품번호 칸에 넣을까요?{now[6] ? ` 지금 값 ${now[6]} 은 지워집니다.` : ""}</span>
          <button type="button" className={btnPrimary} disabled={busy} onClick={() => { setDraft({ ...draft, smartstore_ad_pid: adPid }); save({ smartstore_ad_pid: adPid }); }}>이 줄에 넣기</button>
        </div>
      )}

      {writeOn ? (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {FIELDS.map((f, i) => {
              const locked = f.key === "code" && !!now[0];
              return (
                <label key={f.key} className="block text-[11px] space-y-0.5">
                  <span className="font-medium">{f.label}{changed.includes(f.key) && <span style={{ color: "var(--sig-warn)" }}> (바뀜)</span>}</span>
                  <input value={draft[f.key]} disabled={locked || busy} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                    className={inputCls} aria-label={`${row.sheet_row}행 ${f.label}`} inputMode={f.key.endsWith("pid") ? "numeric" : undefined} />
                  {(locked || (f.hint && f.key !== "code")) && <span className="block text-muted-foreground">{locked ? "이미 있는 코드는 바꿀 수 없습니다(매칭표·출하창고가 코드로 묶여 있음)" : f.hint}</span>}
                  {i === 2 && changed.some((k) => k === "category" || k === "brand_ko") && (
                    <span className="block" style={{ color: "var(--sig-warn)" }}>시트 「SALES DATA」의 과거 값도 새 값으로 바뀝니다</span>
                  )}
                </label>
              );
            })}
            <label className="block text-[11px] space-y-0.5 sm:col-span-2 lg:col-span-1">
              <span className="font-medium">메모(대시보드만)</span>
              <input value={note} disabled={busy} onChange={(e) => setNote(e.target.value)} className={inputCls} aria-label={`${row.sheet_row}행 메모`} />
            </label>
          </div>
          {need.message && (
            <div className="rounded border px-2 py-1.5 space-y-1" style={TONE.warn}>
              <p className="text-[11px]">{need.message}</p>
              {need.rename && <label className="flex items-center gap-1.5 text-[11px]"><input type="checkbox" checked={renameOk} onChange={(e) => setRenameOk(e.target.checked)} />이름 바꾸기 확인(판매 기록과 연결이 끊길 수 있음)</label>}
              {need.brand && <label className="flex items-center gap-1.5 text-[11px]"><input type="checkbox" checked={brandOk} onChange={(e) => setBrandOk(e.target.checked)} />새 브랜드명으로 저장</label>}
            </div>
          )}
          <div className="flex flex-wrap gap-2 justify-end">
            <button type="button" className={btnGhost} disabled={busy} onClick={toggleActive}>{row.active ? "사용 안 함" : "되살리기"}</button>
            <button type="button" className={btnPrimary} disabled={!dirty || busy || (need.rename && !renameOk) || (need.brand && !brandOk)} onClick={() => save()}>
              {busy ? "저장 중..." : "저장"}
            </button>
          </div>
        </div>
      ) : (
        <p className="text-[11px] text-muted-foreground">지금은 보기만 합니다. 고치려면 통계 시트 「상품 목록」 {row.sheet_row}행을 고친 뒤 「시트에서 다시 가져오기」를 누르세요.</p>
      )}

      <div>
        <p className="text-[11px] font-medium mb-1">바뀐 이력</p>
        <History id={row.id} />
      </div>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import {
  LOG_KIND_LABEL, PM_COL_LABELS, diffLabels, rowValues,
  type PmFields, type PmRow, type SheetConflict,
} from "@/lib/product-master-core";
import { TONE, alertCls, btnGhost, btnOutline, inputCls, postAction, resultText, type PmLogRow } from "./product-master-api";

// 「제품 목록」 한 줄을 펼친 곳(2026-12-04): 고치기 · 사용 안 함으로 바꾸기/되살리기 · 충돌 풀기 · 바뀐 이력.
// 고칠 수 있는 칸 규칙(설계 5-4): 품목코드는 빈칸 → 값만, 제품 이름은 확인 뒤에만, 카테고리·브랜드명·라인업은 경고 한 줄, 번호 둘은 자유.
// 충돌 줄은 먼저 어느 값을 쓸지 고르기 전까지 고치기 칸과 저장을 잠근다.

const FIELDS: { key: keyof PmFields; label: string; hint?: string }[] = [
  { key: "code", label: "품목코드" },
  { key: "category", label: "카테고리" },
  { key: "brand_ko", label: "브랜드명" },
  { key: "lineup", label: "라인업" },
  { key: "product", label: "제품(이름)", hint: "판매 기록과 글자로 이어집니다. 바꾸면 한 번 더 확인합니다" },
  { key: "coupang_pid", label: "쿠팡 상품번호" },
  { key: "smartstore_ad_pid", label: "광고 상품번호", hint: "같은 번호가 다른 줄에 있으면 위쪽 줄이 이깁니다" },
];
const PAST_WARNING_KEYS: (keyof PmFields)[] = ["category", "brand_ko", "lineup"];
const blank = (v: string | null | undefined) => (v && v.trim() ? v : "-");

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
              return `${c} ${blank(l.before?.[i])} → ${blank(l.after?.[i])}`;
            }).join(" · ")}</span>}
            {l.note && <span className="text-muted-foreground">{l.note}</span>}
          </li>
        );
      })}
    </ol>
  );
}

/** 바뀌는 칸만 한 줄로: 「라인업 N&D → 시트에서 고침」 */
function changeLine(from: readonly string[], to: readonly string[]): string {
  const parts = PM_COL_LABELS.flatMap((label, i) => (from[i] !== to[i] ? [`${label} ${blank(from[i])} → ${blank(to[i])}`] : []));
  return parts.join(" · ") || "바뀌는 칸 없음";
}

function ConflictPanel({ row, conflict, onDone }: { row: PmRow; conflict: SheetConflict; onDone: (msg: string, error: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needConfirm, setNeedConfirm] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const pick = async (choice: "take_sheet" | "keep_db") => {
    if (choice === "keep_db" && !window.confirm(`시트 ${row.sheet_row}행을 대시보드 값으로 덮을까요? 누가 시트에 직접 고친 값이 사라집니다.`)) return;
    setBusy(true);
    setError(null);
    const r = await postAction({ action: "resolve", id: row.id, choice, seenSheet: conflict.sheet, ...(confirmed ? { identityConfirmed: true } : {}) });
    setBusy(false);
    if (r.body.identityConfirmNeeded) { setNeedConfirm(true); setError(String(r.body.error ?? "")); return; }
    if (!r.ok) { setError(resultText(r, "")); return; }
    onDone(resultText(r, choice === "take_sheet" ? `${row.sheet_row}행을 시트 값으로 맞췄습니다` : `시트 ${row.sheet_row}행을 대시보드 값으로 덮었습니다`), false);
  };
  return (
    <div className={`${alertCls} space-y-2`} style={TONE.danger} role="alert">
      <p className="font-medium">누가 시트 {row.sheet_row}행을 직접 고쳤습니다. 어느 값을 쓸지 고르세요.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <button type="button" className={btnOutline} disabled={busy || (needConfirm && !confirmed)} onClick={() => pick("take_sheet")}>시트 값으로 맞추기</button>
          <p className="text-[11px] text-foreground">{changeLine(conflict.db, conflict.sheet)}</p>
        </div>
        <div className="space-y-1">
          <button type="button" className={`${btnOutline} opacity-90`} disabled={busy} onClick={() => pick("keep_db")}>대시보드 값으로 시트 덮기</button>
          <p className="text-[11px] text-foreground">시트 {changeLine(conflict.sheet, conflict.db)}</p>
        </div>
      </div>
      {needConfirm && (
        <label className="flex items-start gap-1.5 text-[11px] text-foreground">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5" />
          품목코드·제품 이름이 바뀌는 것을 확인했습니다(매칭표·판매 기록과 연결이 끊길 수 있음)
        </label>
      )}
      {error && <p className="text-[11px]">{error}</p>}
    </div>
  );
}

export function RowDetail({ row, writeOn, conflict, adPid, lastResult, onDone }: {
  row: PmRow;
  /** 이 줄에서 방금 한 일의 결과(다시 읽어 폼이 새로 그려져도 남게 부모가 쥔다) */
  lastResult: { text: string; error: boolean } | null;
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
  const [result, setResult] = useState<{ text: string; error: boolean } | null>(lastResult);
  const locked = !!conflict;

  const changed = (Object.keys(draft) as (keyof PmFields)[]).filter((k, i) => draft[k].trim() !== now[i]);
  const dirty = changed.length > 0 || (note.trim() || null) !== (row.note ?? null);
  const finish = (text: string, error: boolean) => {
    setResult({ text, error });
    if (!error) onDone(text, false);
  };

  const save = async (override?: Partial<PmFields>) => {
    setBusy(true);
    setResult(null);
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
    finish(resultText(r, `${row.sheet_row}행 저장${r.body.sheetState === "synced" ? ", 시트에도 적었습니다" : ""}`), !r.ok);
  };

  const putAdPid = (pid: string) => {
    if (now[6] && !window.confirm(`이 줄의 광고 상품번호 ${now[6]} 를 ${pid} 로 바꿀까요? 지금 번호의 광고는 이 줄과 끊깁니다.`)) return;
    setDraft({ ...draft, smartstore_ad_pid: pid });
    save({ smartstore_ad_pid: pid });
  };

  const toggleActive = async () => {
    if (row.active && !window.confirm(`${row.sheet_row}행을 「사용 안 함」으로 바꿀까요? 시트 줄은 그대로 남고, 판매입력 코드 고르기에서만 빠집니다.`)) return;
    setBusy(true);
    setResult(null);
    const r = await postAction({ action: "active", id: row.id, active: !row.active });
    setBusy(false);
    finish(resultText(r, row.active ? `${row.sheet_row}행을 사용 안 함으로 바꿨습니다` : `${row.sheet_row}행을 되살렸습니다`), !r.ok);
  };

  const saveBlock = locked ? "먼저 위에서 어느 값을 쓸지 고르세요"
    : !dirty ? "바뀐 칸이 없습니다"
      : need.rename && !renameOk ? "이름 바꾸기를 확인해 주세요"
        : need.brand && !brandOk ? "새 브랜드명을 확인해 주세요" : null;

  return (
    <div className="space-y-3 px-3 py-3 rounded-lg border-l-2 border-primary bg-muted/40">
      {writeOn && conflict && <ConflictPanel row={row} conflict={conflict} onDone={finish} />}

      {writeOn && adPid && draft.smartstore_ad_pid !== adPid && !locked && (
        <div className={`${alertCls} flex flex-wrap items-center gap-2`} style={TONE.info}>
          <span className="flex-1 min-w-[12rem]">광고 상품번호 {adPid} 를 이 줄에 넣을까요?{now[6] ? ` 지금 번호 ${now[6]} 은 이 줄에서 빠집니다.` : ""}</span>
          <button type="button" className={btnOutline} disabled={busy} onClick={() => putAdPid(adPid)}>이 줄에 넣기</button>
        </div>
      )}

      {writeOn ? (
        <fieldset disabled={locked || busy} className="space-y-2 disabled:opacity-60">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {FIELDS.map((f) => {
              const codeLocked = f.key === "code" && !!now[0];
              return (
                <label key={f.key} className="block text-[11px] space-y-0.5">
                  <span className="font-medium">{f.label}{changed.includes(f.key) && <span style={{ color: "var(--sig-warn)" }}> (바뀜)</span>}</span>
                  <input value={draft[f.key]} disabled={codeLocked} onChange={(e) => setDraft({ ...draft, [f.key]: e.target.value })}
                    className={inputCls} aria-label={`${row.sheet_row}행 ${f.label}`} inputMode={f.key.endsWith("pid") ? "numeric" : undefined} />
                  {f.key === "code" && (
                    <span className="block text-muted-foreground">{codeLocked ? "이미 있는 코드는 바꿀 수 없습니다(매칭표·출하창고가 코드로 묶여 있음)" : "한 번 넣으면 못 바꿉니다"}</span>
                  )}
                  {f.hint && <span className="block text-muted-foreground">{f.hint}</span>}
                  {PAST_WARNING_KEYS.includes(f.key) && changed.includes(f.key) && (
                    <span className="block" style={{ color: "var(--sig-warn)" }}>시트 「SALES DATA」의 지난 판매 줄도 새 값으로 보입니다</span>
                  )}
                </label>
              );
            })}
            <label className="block text-[11px] space-y-0.5 sm:col-span-2 lg:col-span-1">
              <span className="font-medium">메모(대시보드에만)</span>
              <input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} aria-label={`${row.sheet_row}행 메모`} />
            </label>
          </div>
          {need.message && (
            <div className={`${alertCls} space-y-1`} style={TONE.warn}>
              <p>{need.message}</p>
              {need.rename && <label className="flex items-center gap-1.5 text-[11px]"><input type="checkbox" checked={renameOk} onChange={(e) => setRenameOk(e.target.checked)} />이름 바꾸기 확인(판매 기록과 연결이 끊길 수 있음)</label>}
              {need.brand && <label className="flex items-center gap-1.5 text-[11px]"><input type="checkbox" checked={brandOk} onChange={(e) => setBrandOk(e.target.checked)} />새 브랜드명으로 저장</label>}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 justify-end">
            {saveBlock && <span className="text-[11px] text-muted-foreground mr-auto sm:mr-0">{saveBlock}</span>}
            <button type="button" className={btnGhost} onClick={toggleActive}>{row.active ? "사용 안 함으로 바꾸기" : "되살리기"}</button>
            <button type="button" className={btnGhost} disabled={!!saveBlock} onClick={() => save()}>{busy ? "저장 중..." : "저장"}</button>
          </div>
        </fieldset>
      ) : (
        <p className="text-[11px] text-muted-foreground">지금은 보기만 합니다. 고치려면 통계 시트 「상품 목록」 {row.sheet_row}행을 고치세요. 이 화면을 다시 열면 바로 가져옵니다.</p>
      )}

      {result && <p className={alertCls} style={result.error ? TONE.danger : TONE.ok} role="status">{result.text}</p>}

      <div>
        <p className="text-[11px] font-medium mb-1">바뀐 이력</p>
        <History id={row.id} />
      </div>
    </div>
  );
}

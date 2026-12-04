"use client";

import { useMemo, useState } from "react";
import { checkField, type PmFields, type PmRow } from "@/lib/product-master-core";
import { nextGroupCode } from "@/lib/sales-product-register";
import { TONE, alertCls, btnGhost, btnPrimary, inputCls, postAction, resultText } from "./product-master-api";

// 「제품 목록」 새 줄 추가(2026-12-04). 「새 품목 등록」과 같은 검사(코드 형식·겹침·새 브랜드 확인·같은 계열 다음 번호 추천)를 쓴다.
// 저장하면 제품 목록 표에 넣고 시트 맨 끝 다음 행에도 적는다. 품목코드는 비워도 된다(광고 연결용 줄).

const EMPTY: PmFields = { code: "", category: "", brand_ko: "", lineup: "", product: "", coupang_pid: "", smartstore_ad_pid: "" };
const uniq = (vals: string[]) => Array.from(new Set(vals.map((v) => v.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b, "ko"));

export function AddRowForm({ rows, adPid, onDone, onCancel }: {
  rows: PmRow[];
  adPid: string | null;
  onDone: (msg: string, error: boolean) => void;
  onCancel: () => void;
}) {
  const [f, setF] = useState<PmFields>({ ...EMPTY, smartstore_ad_pid: adPid ?? "" });
  const [brandOk, setBrandOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<PmFields>) => setF({ ...f, ...patch });

  const codes = useMemo(() => rows.map((r) => r.code ?? "").filter(Boolean), [rows]);
  const categories = useMemo(() => uniq(rows.map((r) => r.category)), [rows]);
  const brands = useMemo(() => uniq(rows.map((r) => r.brand_ko)), [rows]);
  const code = f.code.trim();
  const codeCheck = code ? checkField("code", code) : null;
  const dup = code ? rows.find((r) => (r.code ?? "").toUpperCase() === code.toUpperCase()) ?? null : null;
  const recommend = code ? nextGroupCode(code, codes) : null;
  const isNewBrand = f.brand_ko.trim() !== "" && !brands.includes(f.brand_ko.trim());
  const pidDup = f.smartstore_ad_pid.trim() ? rows.filter((r) => r.smartstore_ad_pid === f.smartstore_ad_pid.trim()) : [];
  const filled = f.product.trim() !== "" && f.category.trim() !== "" && f.brand_ko.trim() !== "";
  const block = !filled ? "제품(이름)·카테고리·브랜드명을 채워 주세요"
    : codeCheck && !codeCheck.ok ? "품목코드 형식을 고쳐 주세요"
      : dup ? "이미 있는 품목코드입니다"
        : isNewBrand && !brandOk ? "새 브랜드명을 확인해 주세요" : null;
  const canSave = !block && !busy;

  const save = async () => {
    if (!canSave) return;
    setBusy(true);
    setError(null);
    const r = await postAction({ action: "add", ...f, ...(isNewBrand && brandOk ? { newBrandConfirmed: true } : {}) });
    setBusy(false);
    if (!r.ok) return setError(resultText(r, ""));
    onDone(resultText(r, `${(r.body.row as PmRow | undefined)?.sheet_row ?? ""}행에 새 줄 추가${r.body.sheetState === "synced" ? ", 시트에도 썼습니다" : ""}`), false);
  };

  const field = (key: keyof PmFields, label: string, required = false, list?: string) => (
    <label className="block text-[11px] space-y-0.5">
      <span className="font-medium">{label}{required && <span style={{ color: "var(--sig-danger)" }}> (필수)</span>}</span>
      <input value={f[key]} onChange={(e) => set({ [key]: e.target.value })} className={inputCls} list={list} disabled={busy}
        inputMode={key.endsWith("pid") ? "numeric" : undefined} aria-label={`새 줄 ${label}`} />
    </label>
  );

  return (
    <section className="rounded-lg border p-3 space-y-2" aria-label="새 줄 추가">
      <h4 className="text-sm font-semibold">새 줄 추가</h4>
      <p className="text-[11px] text-muted-foreground">저장하면 통계 시트 「상품 목록」 맨 아래 다음 줄에도 적습니다. 광고 연결용 줄이면 품목코드는 비워도 됩니다.</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
        <div className="space-y-0.5">
          {field("code", "품목코드")}
          <p className="text-[11px] text-muted-foreground">한 번 넣으면 못 바꿉니다</p>
          {codeCheck && !codeCheck.ok && <p className="text-[11px]" style={{ color: "var(--sig-danger)" }}>{codeCheck.error}</p>}
          {dup && <p className="text-[11px]" style={{ color: "var(--sig-danger)" }}>{dup.code} 는 {dup.sheet_row}행에 이미 있습니다</p>}
          {recommend && recommend !== code && (
            <button type="button" className="text-[11px] underline underline-offset-2" onClick={() => set({ code: recommend })}>같은 계열 다음 번호 {recommend}</button>
          )}
        </div>
        {field("category", "카테고리", true, "pm-categories")}
        <div className="space-y-0.5">
          {field("brand_ko", "브랜드명", true, "pm-brands")}
          {isNewBrand && (
            <label className={`flex items-start gap-1.5 ${alertCls}`} style={TONE.warn}>
              <input type="checkbox" checked={brandOk} onChange={(e) => setBrandOk(e.target.checked)} className="mt-0.5" />
              새 브랜드명입니다. 매출 브랜드 분류에 영향을 줍니다. 맞으면 체크
            </label>
          )}
        </div>
        {field("lineup", "라인업")}
        {field("product", "제품(이름)", true)}
        {field("coupang_pid", "쿠팡 상품번호")}
        <div className="space-y-0.5">
          {field("smartstore_ad_pid", "광고 상품번호")}
          {pidDup.length > 0 && <p className="text-[11px]" style={{ color: "var(--sig-warn)" }}>{pidDup.map((r) => `${r.sheet_row}행`).join(", ")}에 같은 번호가 있어 위쪽 줄이 이깁니다</p>}
        </div>
      </div>
      <datalist id="pm-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="pm-brands">{brands.map((b) => <option key={b} value={b} />)}</datalist>
      {error && <p className={alertCls} style={TONE.danger}>저장 못 함: {error}</p>}
      <div className="flex flex-wrap items-center gap-2 justify-end">
        {block && <span className="text-[11px] text-muted-foreground">{block}</span>}
        <button type="button" className={btnGhost} onClick={onCancel} disabled={busy}>닫기</button>
        <button type="button" className={btnPrimary} onClick={save} disabled={!canSave}>{busy ? "저장 중..." : "추가"}</button>
      </div>
    </section>
  );
}

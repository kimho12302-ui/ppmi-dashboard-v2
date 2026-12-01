"use client";

import { useMemo, useState } from "react";
import { warehouseOptions } from "@/lib/sales-match-core";
import { NEW_BRAND_WARNING, checkCode, cleanCode, nextGroupCode } from "@/lib/sales-product-register";
import { DANGER, WARN, WarehouseField } from "@/components/settings/sales-match-ui";
import type { ItemRow, SaveOutcome } from "@/components/settings/sales-match-editor";

// 「코드 넣기」 안 「새 품목 등록」(2026-12-01 김호 「대시보드에서 등록도 할 수 있으면 좋겠는데」).
//   품목코드·카테고리·브랜드명·라인업·제품을 넣고 저장하면 통계 시트 「상품 목록」 맨 끝 다음 줄에 A~E 를 쓰고
//   그 코드로 이 상품을 매칭표에 저장한다(POST /api/sales-match/products). 코드는 사람이 넣는다(추천은 칸 채우기만).

/** 등록 폼 입력값. 「목록 다시 읽기」로 폼이 다시 그려져도 남게 CodePicker 가 쥔다 */
export interface RegisterDraft { code: string; category: string; brand: string; lineup: string; name: string; warehouse: string; newBrandConfirmed: boolean }
export const EMPTY_DRAFT: RegisterDraft = { code: "", category: "", brand: "", lineup: "", name: "", warehouse: "", newBrandConfirmed: false };

interface ProductLite { code: string; name: string; brand: string; category?: string; lineup?: string }

type PostResult =
  | { kind: "saved"; outcome: SaveOutcome }
  | { kind: "registeredOnly"; code: string; message: string }
  | { kind: "exists"; code: string; message: string }
  | { kind: "error"; message: string };

async function postRegister(body: Record<string, unknown>): Promise<PostResult> {
  try {
    const r = await fetch("/api/sales-match/products", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (d.alreadyExists && d.existing?.code) return { kind: "exists", code: d.existing.code, message: d.error };
    if (d.registered && !d.saved) return { kind: "registeredOnly", code: String(body.code), message: d.error || `HTTP ${r.status}` };
    if (!d.saved) return { kind: "error", message: d.error || `HTTP ${r.status}` };
    const row = d.registered?.row as number | undefined;
    const warnings: string[] = [...(d.warnings ?? []), ...(d.error ? [d.error] : [])];
    return {
      kind: "saved",
      outcome: {
        key: String(body.key), code: String(body.code), dates: d.patched?.dates ?? [], lines: d.patched?.lines ?? 0, warnings,
        warehouse: d.warehouse?.warehouse ?? null, originalStale: d.originalStale ?? [], registeredRow: row ?? null,
      },
    };
  } catch (e) {
    return { kind: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

const uniq = (vals: (string | undefined)[]) => Array.from(new Set(vals.map((v) => (v ?? "").trim()).filter(Boolean))).sort();
const inputCls = "w-full text-xs px-2 py-1 rounded border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/40";

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label className="block text-[11px] space-y-0.5">
      <span className="font-medium">{label}{required && <span style={{ color: "var(--sig-danger)" }}> (필수)</span>}</span>
      {children}
    </label>
  );
}

/**
 * products = 지금 읽은 「상품 목록」(중복 검사·추천·고르기 목록용), suggested = 비슷한 상품이 쓰는 코드(추천 씨앗).
 * onPickExisting: 이미 있는 코드면 목록에서 그 코드를 고르게 한다. onRegistered: 시트 등록만 되고 매칭이 막혔을 때.
 */
export function ProductRegisterForm({ matchKey, draft, onDraft, products, suggested, items, onSaved, onPickExisting, onRegistered, onCancel }: {
  matchKey: string;
  draft: RegisterDraft;
  onDraft: (next: RegisterDraft) => void;
  products: ProductLite[];
  suggested: string[];
  items: ItemRow[];
  onSaved: (o: SaveOutcome) => void;
  onPickExisting: (code: string, fromServer?: string) => void;
  onRegistered: (code: string, message: string) => void;
  onCancel: () => void;
}) {
  const { code, category, brand, lineup, name, warehouse, newBrandConfirmed } = draft;
  const set = (patch: Partial<RegisterDraft>) => onDraft({ ...draft, ...patch });
  const setCode = (v: string) => set({ code: v });
  const setWarehouse = (v: string) => set({ warehouse: v });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const codes = useMemo(() => products.map((p) => p.code), [products]);
  const categories = useMemo(() => uniq(products.map((p) => p.category)), [products]);
  const brands = useMemo(() => uniq(products.map((p) => p.brand)), [products]);
  const options = useMemo(() => warehouseOptions(items), [items]);

  const typed = cleanCode(code);
  const codeCheck = typed ? checkCode(typed) : null;
  const existing = typed ? products.find((p) => p.code.toUpperCase() === typed.toUpperCase()) ?? null : null;
  // 추천: 넣은 코드 계열, 없으면 비슷한 상품이 쓰는 코드 계열의 다음 빈 _G 번호. 칸 채우기만 한다
  const recommend = useMemo(() => {
    for (const seed of [typed, ...suggested]) {
      const next = seed ? nextGroupCode(seed, codes) : null;
      if (next && next !== typed) return next;
    }
    return null;
  }, [typed, suggested, codes]);

  const brandTrim = brand.trim();
  const isNewBrand = brandTrim !== "" && !brands.includes(brandTrim);
  const filled = name.trim() !== "" && brandTrim !== "" && category.trim() !== "";
  const canSave = !!codeCheck?.ok && !existing && filled && (!isNewBrand || newBrandConfirmed) && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const r = await postRegister({
      key: matchKey, code: typed, category, brand, lineup, name,
      ...(warehouse ? { warehouse } : {}),
      ...(isNewBrand && newBrandConfirmed ? { newBrandConfirmed: true } : {}),
    });
    setSaving(false);
    if (r.kind === "saved") onSaved(r.outcome);
    // 서버가 알려 준 중복은 화면 목록이 낡은 것이라 목록을 다시 읽게 하고, 안내 문구는 폼이 닫혀도 위(CodePicker)에 남긴다
    else if (r.kind === "exists") onPickExisting(r.code, r.message);
    else if (r.kind === "registeredOnly") onRegistered(r.code, r.message);
    else setError(r.message);
  };

  return (
    <div className="rounded border border-border/80 bg-muted/20 p-2 space-y-2">
      <p className="text-[11px] font-medium">새 품목 등록</p>
      <p className="text-[11px] text-muted-foreground">
        저장하면 통계 시트 「상품 목록」 맨 아래 다음 줄에 A 품목코드 · B 카테고리 · C 브랜드명 · D 라인업 · E 제품을 넣고, 이 상품(<span className="break-all">{matchKey}</span>)을 그 코드로 매칭표에 저장합니다. 시트의 다른 줄은 건드리지 않습니다.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Field label="품목코드" required>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="예: YSIET0010_G3" aria-label="새 품목코드"
            className={`${inputCls} num`} autoCapitalize="characters" spellCheck={false} />
        </Field>
        <Field label="제품" required>
          <input value={name} onChange={(e) => set({ name: e.target.value })} placeholder="예: 큐음식물 과민증 검사" aria-label="제품(상품명)" className={inputCls} />
        </Field>
        <Field label="카테고리" required>
          <input value={category} onChange={(e) => set({ category: e.target.value })} list="sales-register-categories" aria-label="카테고리" className={inputCls} />
        </Field>
        <Field label="브랜드명" required>
          <input value={brand} onChange={(e) => set({ brand: e.target.value, newBrandConfirmed: false })} list="sales-register-brands" aria-label="브랜드명" className={inputCls} />
        </Field>
        <Field label="라인업">
          <input value={lineup} onChange={(e) => set({ lineup: e.target.value })} placeholder="공구면 공구 진행자 이름" aria-label="라인업" className={inputCls} />
        </Field>
      </div>
      <datalist id="sales-register-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <datalist id="sales-register-brands">{brands.map((b) => <option key={b} value={b} />)}</datalist>

      {isNewBrand && (
        <div className="text-[11px] rounded px-2 py-1 space-y-1" style={WARN}>
          <p>{NEW_BRAND_WARNING}: <span className="font-medium">{brandTrim}</span>. 기존 브랜드면 자동완성 목록에서 고르세요.</p>
          <label className="flex items-center gap-1.5 font-medium">
            <input type="checkbox" checked={newBrandConfirmed} onChange={(e) => set({ newBrandConfirmed: e.target.checked })} />
            새 브랜드명으로 등록합니다
          </label>
        </div>
      )}
      {recommend && (
        <p className="text-[11px] text-muted-foreground">
          같은 계열 다음 번호: <span className="num font-medium text-foreground">{recommend}</span>{" "}
          <button type="button" onClick={() => setCode(recommend)} className="text-primary hover:underline">칸에 넣기</button>
          {" "}(맞는지 확인한 뒤 저장하세요)
        </p>
      )}
      {codeCheck && !codeCheck.ok && <p className="text-[11px] rounded px-2 py-1" style={WARN}>{codeCheck.error}</p>}
      {existing && (
        <p className="text-[11px] rounded px-2 py-1" style={WARN}>
          {existing.code} 는 「상품 목록」에 이미 있습니다({existing.name || "이름 없음"}). 새로 등록하지 말고{" "}
          <button type="button" onClick={() => onPickExisting(existing.code)} className="underline font-medium">목록에서 고르기</button>
        </p>
      )}
      {codeCheck?.ok && !existing && (
        <WarehouseField code={typed} current={null} options={options} value={warehouse} onChange={setWarehouse} />
      )}
      {error && <p className="text-[11px] rounded px-2 py-1" style={DANGER}>{error}</p>}
      <div className="flex items-center gap-2 justify-end">
        <button type="button" onClick={onCancel} className="text-[11px] text-muted-foreground hover:underline">등록 닫기</button>
        <button type="button" onClick={save} disabled={!canSave}
          className="px-2.5 py-1 rounded text-xs font-medium bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed">
          {saving ? "등록 중..." : codeCheck?.ok && !existing && filled ? (isNewBrand && !newBrandConfirmed ? "새 브랜드명 확인 필요" : `${typed} 등록하고 저장`) : "코드·카테고리·브랜드명·제품을 넣으세요"}
        </button>
      </div>
    </div>
  );
}

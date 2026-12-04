"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { PRODUCT_LIST_URL } from "@/lib/sales-match-core";
import {
  BRAND_LABEL, PM_SQL_FILE, SHEET_STATE_LABEL, WEKEEP_LABEL, brandKeyOf, toCsv,
  type BrandKey, type PmRow, type SheetConflict, type SheetState, type WekeepLink,
} from "@/lib/product-master-core";
import { TONE, btnGhost, btnPrimary, postAction, resultText, type PmResponse } from "./product-master-api";
import { RowDetail } from "./product-master-row";
import { AddRowForm } from "./product-master-add";

// 설정 「제품 목록」 탭 (2026-12-04, 설계 7절). 제품 정본 표(product_master) 한 줄 = 통계 시트 「상품 목록」 한 행.
//   1·2단계(PRODUCT_MASTER_WRITE 꺼짐): 정본은 시트. 보기 + 「시트에서 다시 가져오기」(시트 → 표)만.
//   3단계(켜짐): 표가 정본. 추가·수정·사용 안 함, 저장하면 시트 같은 행 A~G 되쓰기. 시트 직접 수정 금지.
// 들어오는 길: 판매입력 「새 품목 등록」(같은 저장 길), 제품별 광고 성과 「미연결」(?adPid=), 재고 「가격」 보기 머리줄.

type Brand = BrandKey | "none";
const BRAND_TABS: { key: Brand | "all"; label: string }[] = [
  { key: "all", label: "전체" }, { key: "balancelab", label: "밸런스랩" }, { key: "nutty", label: "너티" },
  { key: "ironpet", label: "아이언펫" }, { key: "saip", label: "사입" }, { key: "none", label: "브랜드 미분류" },
];
const FILTERS = [
  { key: "noCode", label: "코드 없음" },
  { key: "noAdPid", label: "광고 번호 없음" },
  { key: "wekeepNone", label: "위킵 미연결" },
  { key: "sheet", label: "시트 충돌·대기" },
  { key: "inactive", label: "사용 안 함" },
] as const;
type FilterKey = (typeof FILTERS)[number]["key"];
const PAGE = 60;

const brandOf = (r: PmRow): Brand => (r.brand_key as BrandKey | null) ?? brandKeyOf(r.category, r.brand_ko) ?? "none";

/** 쓰기 꺼짐(시트가 정본)일 때는 「시트에서 바뀜」·「시트에서 빔」으로 읽힌다 */
function stateLabel(s: SheetState, writeOn: boolean): string {
  if (writeOn) return SHEET_STATE_LABEL[s];
  return s === "conflict" ? "시트에서 바뀜" : s === "pending" ? "시트에서 빔" : SHEET_STATE_LABEL[s];
}

function stateTone(s: SheetState) {
  return s === "synced" ? TONE.idle : s === "pending" ? TONE.warn : TONE.danger;
}

function StatusLine({ data, writeOn, busy, onImport, onRetry }: {
  data: Extract<PmResponse, { ok: true }>; writeOn: boolean; busy: boolean; onImport: () => void; onRetry: () => void;
}) {
  const c = data.compare;
  if (!c) {
    return <p className="text-xs rounded border px-2 py-1.5" style={TONE.warn}>시트를 못 읽어 대조하지 못했습니다: {data.sheetError}</p>;
  }
  const changedInSheet = c.conflicts.length;
  const pending = c.pending.length;
  const only = c.sheetOnly.length;
  const allSame = changedInSheet + pending + only === 0;
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className="rounded border px-2 py-1 font-medium" style={allSame ? TONE.ok : writeOn && changedInSheet ? TONE.danger : TONE.warn} role="status">
        {allSame
          ? `시트와 같음 · ${c.same}줄`
          : writeOn
            ? `시트에 못 쓴 줄 ${pending} · 충돌 ${changedInSheet} · 시트에만 있는 줄 ${only}`
            : `시트에서 바뀐 줄 ${changedInSheet} · 시트에만 있는 줄 ${only}${pending ? ` · 시트에서 빈 줄 ${pending}` : ""}`}
      </span>
      {(!writeOn ? changedInSheet + only > 0 : only > 0) && (
        <button type="button" className={btnPrimary} disabled={busy} onClick={onImport}>
          {writeOn ? `시트에만 있는 줄 ${only}개 가져오기` : "시트에서 다시 가져오기"}
        </button>
      )}
      {writeOn && pending > 0 && <button type="button" className={btnPrimary} disabled={busy} onClick={onRetry}>시트에 다시 쓰기</button>}
    </div>
  );
}

function WekeepCell({ link }: { link: WekeepLink | undefined }) {
  if (!link) return <span className="text-muted-foreground">-</span>;
  if (link.state === "na") return <span className="text-muted-foreground">해당 없음</span>;
  if (link.state === "none") return <span style={{ color: "var(--sig-warn)" }}>미연결</span>;
  return <span title={link.skus.join(", ")}>{link.state === "guess" ? "추정 " : ""}SKU {link.skus.length}개</span>;
}

export function ProductMasterTab() {
  const params = useSearchParams();
  const adPid = params.get("adPid");
  const [data, setData] = useState<PmResponse | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [brand, setBrand] = useState<Brand | "all">("all");
  const [filters, setFilters] = useState<Set<FilterKey>>(new Set());
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);
  const [limit, setLimit] = useState(PAGE);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  const load = useCallback(async () => {
    setFailed(null);
    try {
      const r = await fetch("/api/product-master", { cache: "no-store" });
      const j = (await r.json()) as PmResponse;
      setData(j);
    } catch (e) {
      setFailed(e instanceof Error ? e.message : String(e));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const ready = data && data.ok ? data : null;
  const writeOn = !!ready?.flags.write;
  const conflictById = useMemo(() => new Map<number, SheetConflict>((ready?.compare?.conflicts ?? []).map((c) => [c.id, c])), [ready]);
  const pendingIds = useMemo(() => new Set((ready?.compare?.pending ?? []).map((p) => p.id)), [ready]);
  const stateOf = useCallback((r: PmRow): SheetState => (conflictById.has(r.id) ? "conflict" : pendingIds.has(r.id) ? "pending" : ready?.compare ? "synced" : r.sheet_state), [conflictById, pendingIds, ready]);

  const rows = useMemo(() => {
    if (!ready) return [];
    const s = q.trim().toLowerCase();
    return ready.rows.filter((r) => {
      if (filters.has("inactive") ? r.active : !r.active) return false;
      if (brand !== "all" && brandOf(r) !== brand) return false;
      if (filters.has("noCode") && r.code) return false;
      if (filters.has("noAdPid") && r.smartstore_ad_pid) return false;
      if (filters.has("wekeepNone") && ready.wekeep?.[r.id]?.state !== "none") return false;
      if (filters.has("sheet") && stateOf(r) === "synced") return false;
      if (s && ![r.code ?? "", r.product, r.brand_ko, r.lineup, r.category, r.coupang_pid, r.smartstore_ad_pid, String(r.sheet_row)].some((v) => v.toLowerCase().includes(s))) return false;
      return true;
    });
  }, [ready, q, filters, brand, stateOf]);

  const brandCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of ready?.rows ?? []) if (r.active) m.set(brandOf(r), (m.get(brandOf(r)) ?? 0) + 1);
    return m;
  }, [ready]);

  const done = async (text: string, error: boolean) => {
    setNotice({ text, error });
    await load();
  };
  const runImport = async () => {
    if (!window.confirm(writeOn ? "시트에만 있는 줄을 대시보드 표로 가져올까요?" : "시트 「상품 목록」 값으로 대시보드 표를 줄 단위로 덮을까요? 시트에 없는 대시보드 줄은 지우지 않습니다.")) return;
    setBusy(true);
    const r = await postAction({ action: "import" });
    setBusy(false);
    const skipped = Array.isArray(r.body.skipped) ? (r.body.skipped as { row: number; reason: string }[]) : [];
    await done(resultText(r, `가져옴: 고침 ${r.body.updated ?? 0} · 새 줄 ${r.body.inserted ?? 0}${skipped.length ? ` · 건너뜀 ${skipped.map((x) => `${x.row}행(${x.reason})`).join(", ")}` : ""}`), !r.ok);
  };
  const runRetry = async () => {
    setBusy(true);
    const r = await postAction({ action: "retry" });
    setBusy(false);
    await done(resultText(r, `시트에 다시 쓰기: ${r.body.synced ?? 0}/${r.body.tried ?? 0}줄 성공`), !r.ok || Number(r.body.left ?? 0) > 0);
  };
  const download = () => {
    if (!ready) return;
    const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `제품목록-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const toggleFilter = (k: FilterKey) => {
    const next = new Set(filters);
    if (next.has(k)) next.delete(k); else next.add(k);
    setFilters(next);
    setLimit(PAGE);
  };

  if (failed) return <p className="text-sm rounded border px-3 py-2" style={TONE.danger}>제품 목록을 못 읽었습니다({failed}) <button type="button" className="underline ml-1" onClick={load}>다시 읽기</button></p>;
  if (!data) return <div className="h-40 rounded-xl border bg-muted/30 animate-pulse" />;
  if (!data.ok) {
    return (
      <p className="text-sm rounded border px-3 py-2" style={data.setupNeeded ? TONE.warn : TONE.danger}>
        {data.setupNeeded ? `제품 목록 준비 전: ${data.error}. Supabase SQL Editor 에서 ${PM_SQL_FILE} 를 실행한 뒤 seed 를 하세요.` : `제품 목록을 못 읽었습니다: ${data.error}`}
      </p>
    );
  }
  if (!data.seeded) {
    return <p className="text-sm rounded border px-3 py-2" style={TONE.warn}>제품 목록 표가 비어 있습니다. 회사 PC 에서 POST /api/product-master/seed 로 시트를 처음 옮기세요(먼저 미리보기).</p>;
  }

  const shown = rows.slice(0, limit);
  return (
    <Card>
      <CardContent className="p-3 sm:p-4 space-y-3">
        <header className="space-y-1">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 className="text-base font-semibold">제품 목록</h3>
            <span className="text-xs text-muted-foreground">{data.rows.filter((r) => r.active).length}줄 사용 중 · 사용 안 함 {data.rows.filter((r) => !r.active).length}</span>
            {data.flags.mock && <span className="text-[11px] rounded border px-1.5" style={TONE.info}>로컬 모의 데이터</span>}
          </div>
          <p className="text-xs text-muted-foreground">
            {writeOn
              ? "대시보드가 정본입니다. 저장하면 통계 시트 「상품 목록」 같은 행 A~G 에 되씁니다. 시트를 직접 고치지 마세요."
              : <>지금 정본은 통계 시트 <a href={PRODUCT_LIST_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2">「상품 목록」</a>입니다. 여기서는 보기와 「시트에서 다시 가져오기」만 합니다.</>}
            {" "}광고·사입 화면 찾기 표: {data.flags.source === "db" ? "이 표" : "빌드에 묶인 옛 파일"}.
          </p>
        </header>

        <StatusLine data={data} writeOn={writeOn} busy={busy} onImport={runImport} onRetry={runRetry} />
        {notice && <p className="text-xs rounded border px-2 py-1.5" style={notice.error ? TONE.danger : TONE.ok} role="status">{notice.text}</p>}
        {data.warnings.length > 0 && <p className="text-xs rounded border px-2 py-1.5" style={TONE.warn}>{data.warnings.join(" · ")}</p>}
        {adPid && (
          <p className="text-xs rounded border px-2 py-1.5" style={TONE.info}>
            광고 상품번호 <span className="num font-medium">{adPid}</span> 가 판매와 연결되지 않았습니다.{" "}
            {writeOn ? "이 번호를 넣을 줄을 찾아 펼친 뒤 「이 줄에 넣기」를 누르세요. 맞는 줄이 없으면 「새 줄 추가」." : "지금은 시트 「상품 목록」 G열에 넣고 「시트에서 다시 가져오기」를 누르세요."}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted p-1 overflow-x-auto" role="tablist" aria-label="브랜드">
          {BRAND_TABS.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={brand === t.key} onClick={() => { setBrand(t.key); setLimit(PAGE); }}
              className={cn("min-h-8 px-2.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors",
                brand === t.key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
              {t.label}{t.key !== "all" && <span className="num text-muted-foreground"> {brandCount.get(t.key) ?? 0}</span>}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} placeholder="코드·이름·번호·행 검색" aria-label="제품 목록 검색"
            className="min-h-8 flex-1 min-w-[12rem] text-xs px-2 rounded border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/40" />
          <div className="flex flex-wrap gap-1">
            {FILTERS.map((f) => (
              <button key={f.key} type="button" aria-pressed={filters.has(f.key)} onClick={() => toggleFilter(f.key)}
                className={cn("min-h-8 px-2 rounded-full border text-[11px]", filters.has(f.key) ? "bg-foreground text-background border-foreground" : "border-border text-muted-foreground hover:text-foreground")}>
                {f.label}
              </button>
            ))}
          </div>
          <div className="flex gap-2 ml-auto">
            <button type="button" className={btnGhost} onClick={download}>CSV 내려받기</button>
            <button type="button" className={btnGhost} onClick={load}>새로 읽기</button>
            {writeOn && <button type="button" className={btnPrimary} onClick={() => setAdding(!adding)}>{adding ? "추가 닫기" : "새 줄 추가"}</button>}
          </div>
        </div>
        {data.wekeepError && <p className="text-[11px] text-muted-foreground">위킵 연결 칸: {data.wekeepError}</p>}

        {adding && writeOn && <AddRowForm rows={data.rows} adPid={adPid} onCancel={() => setAdding(false)} onDone={(t, e) => { setAdding(false); done(t, e); }} />}

        <p className="text-[11px] text-muted-foreground">{rows.length}줄{rows.length > limit ? ` 중 ${limit}줄` : ""} · 줄을 누르면 {writeOn ? "고치기·" : ""}이력이 펼쳐집니다</p>

        {/* 넓은 화면: 표 */}
        <div className="hidden lg:block overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-left text-muted-foreground whitespace-nowrap">
                <th className="py-1.5 pr-2 font-normal">행</th><th className="py-1.5 pr-2 font-normal">품목코드</th><th className="py-1.5 pr-2 font-normal">카테고리</th>
                <th className="py-1.5 pr-2 font-normal">브랜드명</th><th className="py-1.5 pr-2 font-normal">라인업</th><th className="py-1.5 pr-2 font-normal">제품</th>
                <th className="py-1.5 pr-2 font-normal">쿠팡 번호</th><th className="py-1.5 pr-2 font-normal">광고 상품번호</th><th className="py-1.5 pr-2 font-normal">위킵 SKU</th>
                <th className="py-1.5 font-normal">시트</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const st = stateOf(r);
                const isOpen = open === r.id;
                return (
                  <Fragment key={r.id}>
                    <tr onClick={() => setOpen(isOpen ? null : r.id)} aria-expanded={isOpen}
                      className={cn("border-b border-border/50 cursor-pointer hover:bg-muted/40", !r.active && "opacity-60", adPid && r.smartstore_ad_pid === adPid && "bg-primary/5")}>
                      <td className="py-1.5 pr-2 num text-muted-foreground">{r.sheet_row}</td>
                      <td className="py-1.5 pr-2 num font-medium">{r.code ?? <span className="text-muted-foreground font-normal">없음</span>}</td>
                      <td className="py-1.5 pr-2">{r.category}</td>
                      <td className="py-1.5 pr-2">{r.brand_ko}{brandOf(r) === "none" && <span className="ml-1 rounded px-1 text-[10px]" style={TONE.warn}>미분류</span>}</td>
                      <td className="py-1.5 pr-2 text-muted-foreground">{r.lineup}</td>
                      <td className="py-1.5 pr-2 max-w-[22rem] truncate" title={r.product}>{r.product}</td>
                      <td className="py-1.5 pr-2 num text-muted-foreground">{r.coupang_pid}</td>
                      <td className="py-1.5 pr-2 num">{r.smartstore_ad_pid}</td>
                      <td className="py-1.5 pr-2"><WekeepCell link={data.wekeep?.[r.id]} /></td>
                      <td className="py-1.5"><span className="rounded border px-1 text-[10px] whitespace-nowrap" style={stateTone(st)}>{stateLabel(st, writeOn)}</span></td>
                    </tr>
                    {isOpen && (
                      <tr><td colSpan={10} className="py-2">
                        <RowDetail key={`${r.id}:${r.updated_at}:${stateOf(r)}`} row={r} writeOn={writeOn} conflict={writeOn ? conflictById.get(r.id) ?? null : null} adPid={adPid} onDone={done} />
                      </td></tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 좁은 화면: 카드 */}
        <ul className="lg:hidden space-y-2">
          {shown.map((r) => {
            const st = stateOf(r);
            const isOpen = open === r.id;
            return (
              <li key={r.id} className={cn("rounded-lg border", !r.active && "opacity-60")}>
                <button type="button" onClick={() => setOpen(isOpen ? null : r.id)} aria-expanded={isOpen} className="w-full text-left px-3 py-2 space-y-0.5">
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="num text-muted-foreground">{r.sheet_row}행</span>
                    <span className="num font-medium">{r.code ?? "코드 없음"}</span>
                    <span className="ml-auto rounded border px-1 text-[10px]" style={stateTone(st)}>{stateLabel(st, writeOn)}</span>
                  </div>
                  <p className="text-sm font-medium leading-snug">{r.product}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {[r.category, r.brand_ko, r.lineup].filter(Boolean).join(" · ")}
                    {brandOf(r) === "none" ? " · 브랜드 미분류" : BRAND_LABEL[brandOf(r) as BrandKey] !== r.brand_ko ? ` · ${BRAND_LABEL[brandOf(r) as BrandKey]}` : ""}
                  </p>
                  <p className="text-[11px] flex flex-wrap gap-x-3">
                    {r.smartstore_ad_pid && <span>광고 <span className="num">{r.smartstore_ad_pid}</span></span>}
                    {r.coupang_pid && <span>쿠팡 <span className="num">{r.coupang_pid}</span></span>}
                    <span>위킵 <WekeepCell link={data.wekeep?.[r.id]} /></span>
                  </p>
                </button>
                {isOpen && <div className="px-2 pb-2"><RowDetail key={`${r.id}:${r.updated_at}:${stateOf(r)}`} row={r} writeOn={writeOn} conflict={writeOn ? conflictById.get(r.id) ?? null : null} adPid={adPid} onDone={done} /></div>}
              </li>
            );
          })}
        </ul>

        {rows.length === 0 && <p className="text-sm text-muted-foreground py-6 text-center">조건에 맞는 줄이 없습니다</p>}
        {rows.length > limit && <button type="button" onClick={() => setLimit(limit + PAGE)} className="text-xs underline underline-offset-2">더 보기 ({rows.length - limit}줄 남음)</button>}
        <p className="stamp text-muted-foreground">
          한 줄 = 시트 한 행(판매·광고에 쓰이는 이름이나 코드 하나). 같은 광고 상품번호는 먼저 줄, 같은 제품 이름은 나중 줄이 이깁니다.
          「사용 안 함」은 고르기 상자에서만 빠지고 시트 줄과 과거 판매 연결은 그대로입니다. 위킵 SKU 는 판매 구성표 → 위킵 매칭표로 잇고(구성표로 안 나오면 코드로 「추정」),
          밸런스랩은 위킵에 없어 「{WEKEEP_LABEL.na}」입니다.
        </p>
      </CardContent>
    </Card>
  );
}

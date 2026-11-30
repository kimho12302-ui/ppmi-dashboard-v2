"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { ReviewCsAsk, kstShort, type Ask, type Knowledge } from "@/components/settings/review-cs-ask";
import { HISTORY_SHEET_URL } from "@/lib/review-cs-links";

// 「입력·설정 > 리뷰/CS」 탭 (2026-12-01). 설계 정본: 볼트 Work/PPMI/projects/CS-통합응대/대시보드-리뷰CS-설계.md
//   1. 새 문의: 회사 PC 가 하루 두 번(아침·16:30) 올린 새 문의 + 추천 답. 답은 담당자가 판매처 화면에서 직접 단다
//   2. 리뷰 승인 대기: 1~3점과 불만 표현이 있는 4·5점. 초안을 고쳐 「승인」하면 PC 일꾼이 다음 회차에 단다. 맡기 전이면 「승인 취소」
//   3. 자동으로 단 답글(접힘): PC 가 단 4·5점 자동 답글 기록(posted + source auto)
//   4. 바로 물어보기(review-cs-ask.tsx)
// API: GET /api/review-cs, POST /api/review-cs/action. 관리자 키·표가 없으면 「설정 필요」만 보인다.
// 건수는 서버가 따로 센 총수(counts)다. 목록이 잘렸으면 「상위 N건만」을 띄운다.
// 동작 뒤 다시 읽기가 실패해도 지금 화면은 그대로 두고 위에 오류 띠만 띄운다(입력 중인 초안이 사라지지 않게).
// ★ 고객 문의·리뷰 원문을 console 에 찍지 않는다. 글은 전부 텍스트로만 그린다(HTML 해석 없음).

interface CsItem {
  id: string;
  channel: string;
  created_at: string | null;
  product_name: string | null;
  question: string | null;
  last_message: string | null;
  recommended: string | null;
  basis: string | null;
  kind: string;
  seller_url: string | null;
  status: "new" | "done" | "skip";
  handled_by: string | null;
  handled_at: string | null;
}
interface ReviewItem {
  id: string;
  channel: string;
  created_at: string | null;
  product_name: string | null;
  rating: number;
  content: string | null;
  draft: string | null;
  final: string | null;
  status: string;
  source: string | null;
  posted_at: string | null;
  approved_by: string | null;
  error: string | null;
  updated_at: string | null;
}
interface Counts { csOpen: number; csHandled: number; reviewNeeds: number; reviewWaiting: number; viewOnly: number; autoPosted: number; autoReady: number }
interface Limits { csOpen: number; csHandled: number; reviewNeeds: number; reviewWaiting: number; viewOnly: number; autoPosted: number; asks: number }
interface ScreenData {
  since: string;
  csOpen: CsItem[];
  csHandled: CsItem[];
  reviewQueue: ReviewItem[];
  autoPosted: ReviewItem[];
  asks: Ask[];
  knowledge: Knowledge[];
  counts: Counts;
  limits: Limits;
}
type State =
  | { kind: "loading" }
  | { kind: "setup"; why: string }
  | { kind: "error"; message: string }
  | { kind: "ok"; data: ScreenData };

const CHANNEL_LABEL: Record<string, string> = {
  ss_qna: "스마트스토어 상품문의",
  ss_customer: "스마트스토어 고객문의",
  talktalk: "톡톡",
  coupang_product: "쿠팡 상품문의",
  coupang_callcenter: "쿠팡 고객센터",
  smartstore: "스마트스토어",
  cafe24: "카페24",
  coupang: "쿠팡",
};
const channelLabel = (c: string) => CHANNEL_LABEL[c] ?? c;
const stars = (n: number) => "★".repeat(Math.max(0, Math.min(5, n))) + "☆".repeat(Math.max(0, 5 - n));
const FINAL_MAX = 2000;
/** https 주소만 링크로 만든다(서버도 막지만 화면에서 한 번 더) */
const safeHref = (u: string | null) => {
  if (!u) return null;
  try {
    return new URL(u).protocol === "https:" ? u : null;
  } catch {
    return null;
  }
};

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

async function postAction(body: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> {
  try {
    const r = await fetch("/api/review-cs/action", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    // 이미 목표 상태(빠른 두 번 클릭)는 서버가 200 {already:true} 로 준다
    return r.ok ? { ok: true } : { ok: false, error: d.error || `HTTP ${r.status}` };
  } catch {
    return { ok: false, error: "네트워크 오류" };
  }
}

const btn = "px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap border border-border hover:bg-muted disabled:opacity-50";
const btnPrimary = "px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap bg-primary text-primary-foreground disabled:opacity-50";
const dangerBox = { background: "var(--sig-danger-surface)", color: "var(--sig-danger)" };

/** 목록이 총수보다 짧으면 「상위 N건만」 */
function Truncated({ shown, total }: { shown: number; total: number }) {
  if (shown >= total) return null;
  return <p className="text-[11px] text-muted-foreground">전체 {total}건 중 상위 {shown}건만 보입니다.</p>;
}

export function ReviewCsTab() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [busy, setBusy] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  /** 처음 읽기(또는 오류 화면의 「다시 불러오기」): 실패하면 오류 화면 */
  const loadFirst = useCallback(async () => {
    try {
      const r = await fetch("/api/review-cs", { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (d.setupNeeded) return setState({ kind: "setup", why: d.why || "설정 필요" });
      if (!r.ok) return setState({ kind: "error", message: d.error || `HTTP ${r.status}` });
      setState({ kind: "ok", data: d as ScreenData });
    } catch (e) {
      setState({ kind: "error", message: e instanceof Error ? e.message : String(e) });
    }
  }, []);

  /** 다시 읽기(동작 뒤·새로고침): 실패해도 지금 화면은 그대로, 띠만 */
  const refresh = useCallback(async (): Promise<boolean> => {
    try {
      const r = await fetch("/api/review-cs", { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (d.setupNeeded) {
        setState({ kind: "setup", why: d.why || "설정 필요" });
        return true;
      }
      if (!r.ok) {
        setBanner(`다시 불러오지 못했습니다(${d.error || `HTTP ${r.status}`}). 보이는 목록은 조금 전 상태입니다.`);
        return false;
      }
      setState({ kind: "ok", data: d as ScreenData });
      return true;
    } catch {
      setBanner("다시 불러오지 못했습니다(네트워크 오류). 보이는 목록은 조금 전 상태입니다.");
      return false;
    }
  }, []);

  useEffect(() => { loadFirst(); }, [loadFirst]);

  const act = async (key: string, body: Record<string, unknown>): Promise<boolean> => {
    if (busy) return false;
    setBusy(key);
    setBanner(null);
    const res = await postAction(body);
    const reloaded = await refresh();
    if (!res.ok) setBanner(res.error ?? "처리하지 못했습니다");
    else if (!reloaded) setBanner("저장은 됐지만 목록을 다시 불러오지 못했습니다. 「새로고침」을 눌러 주세요.");
    setBusy(null);
    return res.ok;
  };

  if (state.kind === "loading") return <p className="text-sm text-muted-foreground p-4">불러오는 중...</p>;
  if (state.kind === "setup") {
    return (
      <Card data-tour="reviewcs-setup">
        <CardContent className="p-4 space-y-2">
          <h3 className="font-semibold">리뷰/CS: 설정 필요</h3>
          <div className="text-xs rounded px-3 py-2 leading-relaxed" style={{ background: "var(--sig-warn-surface)", color: "var(--sig-warn)" }}>
            <p className="font-medium">{state.why}</p>
            <p>서버 관리자 키와 표 만들기(docs/sql/2026-12-01-review-cs.sql)가 끝나야 이 탭이 열립니다.</p>
          </div>
        </CardContent>
      </Card>
    );
  }
  if (state.kind === "error") {
    return (
      <Card>
        <CardContent className="p-4 space-y-2">
          <p className="text-xs rounded px-3 py-2" style={dangerBox}>{state.message}</p>
          <button onClick={() => { setState({ kind: "loading" }); loadFirst(); }} className={btn}>다시 불러오기</button>
        </CardContent>
      </Card>
    );
  }

  const d = state.data;
  const c = d.counts;

  return (
    <div className="space-y-4">
      {banner && (
        <div className="text-xs rounded px-3 py-2 flex items-center gap-2" style={dangerBox}>
          <span className="flex-1">{banner}</span>
          <button onClick={() => setBanner(null)} className="underline shrink-0">닫기</button>
        </div>
      )}

      <Card data-tour="reviewcs-inbox">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div>
              <h3 className="font-semibold">새 문의 {c.csOpen}건</h3>
              <p className="text-xs text-muted-foreground">
                회사 PC 가 아침·16:30 에 올린 문의 중 아직 처리 안 한 것입니다(14일 지나면 지워짐). 답은 「판매처에서 열기」로 판매처 화면에서 직접 다세요(주문 정보 때문). 다 했으면 「처리함」.
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {/* 전체 이력(문의·톡톡·리뷰와 우리 답)은 구글시트. 이 탭은 지금 할 일만 보여 준다 */}
              <a data-tour="reviewcs-history-sheet" href={HISTORY_SHEET_URL} target="_blank" rel="noopener noreferrer"
                className="px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap border border-primary text-primary hover:bg-primary/10">
                📄 문의·리뷰 이력 시트 열기
              </a>
              <button data-tour="reviewcs-refresh" disabled={!!busy} onClick={async () => { setBanner(null); await refresh(); }} className={btn}>새로고침</button>
            </div>
          </div>
          {d.csOpen.length === 0 ? (
            <p className="text-xs text-muted-foreground">새 문의가 없습니다.</p>
          ) : (
            <ul className="space-y-3">
              {d.csOpen.map((item) => <CsCard key={item.id} c={item} busy={busy} onAct={act} />)}
            </ul>
          )}
          <Truncated shown={d.csOpen.length} total={c.csOpen} />
          {c.csHandled > 0 && (
            <details data-tour="reviewcs-cs-handled">
              <summary className="text-xs cursor-pointer text-muted-foreground">처리한 문의 {c.csHandled}건 (오늘·어제 회차)</summary>
              <ul className="mt-2 space-y-1">
                {d.csHandled.map((item) => (
                  <li key={item.id} className="text-xs text-muted-foreground">
                    {channelLabel(item.channel)} · {item.product_name ?? "상품 없음"} · {item.status === "done" ? "처리함" : "건너뜀"}
                    {item.handled_by ? ` (${item.handled_by} ${kstShort(item.handled_at)})` : ""}
                  </li>
                ))}
              </ul>
              <Truncated shown={d.csHandled.length} total={c.csHandled} />
            </details>
          )}
        </CardContent>
      </Card>

      <Card data-tour="reviewcs-reviews">
        <CardContent className="p-4 space-y-3">
          <div>
            <h3 className="font-semibold">
              리뷰 승인 대기 {c.reviewNeeds}건
              {c.reviewWaiting > 0 && <span className="ml-2 text-xs font-normal text-muted-foreground">승인돼 PC 가 달 차례 {c.reviewWaiting}건</span>}
            </h3>
            <p className="text-xs text-muted-foreground">
              1~3점과 불만 표현이 있는 4·5점입니다. 별점 낮은 순. 초안을 고쳐 「승인」하면 PC 가 다음 회차에 답글을 답니다. PC 가 맡기 전에는 「승인 취소」로 되돌릴 수 있습니다. 쿠팡은 판매자 답글 기능이 없어 보기만 합니다.
            </p>
          </div>
          {d.reviewQueue.length === 0 ? (
            <p className="text-xs text-muted-foreground">확인할 리뷰가 없습니다.</p>
          ) : (
            <ul className="space-y-3">
              {d.reviewQueue.map((r) => <ReviewCard key={r.id} r={r} busy={busy} onAct={act} />)}
            </ul>
          )}
          <Truncated shown={d.reviewQueue.filter((r) => r.status === "pending" || r.status === "failed").length} total={c.reviewNeeds} />
        </CardContent>
      </Card>

      <Card data-tour="reviewcs-auto">
        <CardContent className="p-4">
          <details>
            <summary className="cursor-pointer font-semibold">
              자동으로 단 답글 <span className="text-xs font-normal text-muted-foreground">전체 {c.autoPosted}건 · 자동 게시 대기 {c.autoReady}건</span>
            </summary>
            {d.autoPosted.length === 0 ? (
              <p className="mt-2 text-xs text-muted-foreground">아직 자동으로 단 답글이 없습니다.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {d.autoPosted.map((r) => (
                  <li key={r.id} className="rounded border px-3 py-2 text-xs space-y-1">
                    <div className="text-muted-foreground">
                      <span style={{ color: "var(--sig-warn)" }}>{stars(r.rating)}</span> · {channelLabel(r.channel)} · {r.product_name ?? "상품 없음"} · {kstShort(r.posted_at)} 게시
                    </div>
                    {r.content && <p className="whitespace-pre-wrap break-words">{r.content}</p>}
                    <p className="whitespace-pre-wrap break-words rounded bg-muted px-2 py-1">{r.final ?? ""}</p>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-2"><Truncated shown={d.autoPosted.length} total={c.autoPosted} /></div>
          </details>
        </CardContent>
      </Card>

      <Card data-tour="reviewcs-ask">
        <CardContent className="p-4 space-y-2">
          <h3 className="font-semibold">바로 물어보기</h3>
          <ReviewCsAsk initialAsks={d.asks} knowledge={d.knowledge} />
        </CardContent>
      </Card>
    </div>
  );
}

type OnAct = (key: string, body: Record<string, unknown>) => Promise<boolean>;

function CsCard({ c, busy, onAct }: { c: CsItem; busy: string | null; onAct: OnAct }) {
  const [copied, setCopied] = useState(false);
  const href = safeHref(c.seller_url);
  const isTalk = c.channel === "talktalk";
  const copy = async () => {
    if (!c.recommended) return;
    const ok = await copyText(c.recommended);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 2000);
  };
  return (
    <li data-tour="reviewcs-cs-card" className="rounded-lg border p-3 space-y-2">
      <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
        <span className="font-medium text-foreground">{channelLabel(c.channel)}</span>
        <span className="rounded px-1.5 py-px border border-border">{c.kind}</span>
        <span>{c.product_name ?? "상품 없음"}</span>
        <span>· {kstShort(c.created_at)} 문의</span>
      </div>
      {c.question && <p className="text-sm whitespace-pre-wrap break-words">{c.question}</p>}
      {c.last_message && (
        <p className="text-sm whitespace-pre-wrap break-words">
          <span className="text-[11px] text-muted-foreground">마지막 메시지: </span>{c.last_message}
        </p>
      )}
      {c.recommended && (
        <div data-tour="reviewcs-cs-recommend" className="rounded bg-muted px-3 py-2 space-y-1">
          <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
            <span className="font-medium">추천 답</span>
            {isTalk && (
              <span className="rounded px-1.5 py-px border border-current" style={{ color: "var(--sig-warn)" }}>마지막 메시지만 보고 만든 추천</span>
            )}
          </div>
          <p className="text-sm whitespace-pre-wrap break-words">{c.recommended}</p>
          {c.basis && <p className="text-[11px] text-muted-foreground whitespace-pre-wrap break-words">근거: {c.basis}</p>}
        </div>
      )}
      <div className="flex items-center gap-1.5 flex-wrap">
        {c.recommended && <button onClick={copy} className={btn}>{copied ? "복사함" : "추천 답 복사"}</button>}
        {href ? (
          <a data-tour="reviewcs-cs-open" href={href} target="_blank" rel="noopener noreferrer" className={btn}>판매처에서 열기</a>
        ) : (
          <span className="text-[11px] text-muted-foreground">판매처 주소 없음</span>
        )}
        <span data-tour="reviewcs-cs-done" className="ml-auto flex gap-1.5">
          <button disabled={!!busy} onClick={() => onAct(`cs:${c.id}`, { type: "cs", id: c.id, action: "skip" })} className={btn}>건너뛰기</button>
          <button disabled={!!busy} onClick={() => onAct(`cs:${c.id}`, { type: "cs", id: c.id, action: "done" })} className={btnPrimary}>
            {busy === `cs:${c.id}` ? "저장 중..." : "처리함"}
          </button>
        </span>
      </div>
    </li>
  );
}

const REVIEW_STATUS_NOTE: Record<string, string> = {
  approved: "승인됨 · 다음 회차에 PC 가 답니다",
  posting: "PC 가 다는 중",
  failed: "게시 실패 · 판매처에서 답글이 이미 달렸는지 먼저 확인한 뒤 다시 승인",
  view_only: "쿠팡: 판매자 답글 기능 없음, 보기만",
};

const serverText = (r: ReviewItem) => r.final ?? r.draft ?? "";

function ReviewCard({ r, busy, onAct }: { r: ReviewItem; busy: string | null; onAct: OnAct }) {
  const [text, setText] = useState(serverText(r));
  const [dirty, setDirty] = useState(false);
  const [changedByOther, setChangedByOther] = useState(false);
  const editable = r.status === "pending" || r.status === "failed";
  const key = `review:${r.id}`;
  const note = REVIEW_STATUS_NOTE[r.status];

  // 서버의 최종 답·상태·수정 시각이 바뀌면: 손대지 않았거나 서버 값이 내 글과 같으면(내가 승인함) 서버 값으로 맞추고,
  // 손댄 글과 다르면 「다른 사람이 바꿈」 표시(입력 중인 글은 지우지 않는다)
  useEffect(() => {
    if (!dirty || serverText(r).trim() === text.trim()) {
      setText(serverText(r));
      setDirty(false);
      setChangedByOther(false);
    } else {
      setChangedByOther(true);
    }
    // 의존: 서버 쪽 세 칸만. text·dirty 가 바뀔 때는 돌지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.final, r.status, r.updated_at]);

  const run = (body: Record<string, unknown>) => { void onAct(key, body); };
  const takeServer = () => {
    setText(serverText(r));
    setDirty(false);
    setChangedByOther(false);
  };

  return (
    <li data-tour="reviewcs-review-card" className="rounded-lg border p-3 space-y-2">
      <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
        <span style={{ color: r.rating <= 2 ? "var(--sig-danger)" : "var(--sig-warn)" }} className="text-sm">{stars(r.rating)}</span>
        <span className="font-medium text-foreground">{channelLabel(r.channel)}</span>
        <span>{r.product_name ?? "상품 없음"}</span>
        <span>· {kstShort(r.created_at)}</span>
        {note && (
          <span className="rounded px-1.5 py-px border border-current"
            style={{ color: r.status === "failed" ? "var(--sig-danger)" : r.status === "view_only" ? "var(--sig-idle)" : "var(--sig-ok)" }}>
            {note}
          </span>
        )}
      </div>
      {r.content && <p className="text-sm whitespace-pre-wrap break-words">{r.content}</p>}
      {r.status === "failed" && r.error && <p className="text-[11px] whitespace-pre-wrap" style={{ color: "var(--sig-danger)" }}>실패 사유: {r.error}</p>}
      {changedByOther && (
        <div className="text-[11px] rounded px-2 py-1 flex items-center gap-2" style={{ background: "var(--sig-warn-surface)", color: "var(--sig-warn)" }}>
          <span className="flex-1">다른 사람이 바꿈: 지금 칸은 내가 고친 글입니다.</span>
          <button onClick={takeServer} className="underline shrink-0">서버 값으로</button>
        </div>
      )}
      {editable ? (
        <>
          <textarea data-tour="reviewcs-review-edit" value={text} onChange={(e) => { setText(e.target.value.slice(0, FINAL_MAX)); setDirty(true); }} rows={4}
            placeholder="답글 초안이 없습니다. 직접 쓰세요"
            className="w-full rounded-md border bg-background px-3 py-2 text-sm" />
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] text-muted-foreground">{text.length} / {FINAL_MAX}</span>
            <span data-tour="reviewcs-review-buttons" className="ml-auto flex gap-1.5">
              <button disabled={!!busy} onClick={() => run({ type: "review", id: r.id, action: "skip" })} className={btn}>건너뛰기</button>
              <button disabled={!!busy || !text.trim()} onClick={() => run({ type: "review", id: r.id, action: "approve", final: text })} className={btnPrimary}>
                {busy === key ? "저장 중..." : "승인"}
              </button>
            </span>
          </div>
        </>
      ) : (
        <>
          {r.final && r.status !== "view_only" && (
            <p className="rounded bg-muted px-3 py-2 text-sm whitespace-pre-wrap break-words">{r.final}</p>
          )}
          {r.approved_by && <p className="text-[11px] text-muted-foreground">승인: {r.approved_by}</p>}
          {r.status === "approved" && (
            <div className="flex">
              <button data-tour="reviewcs-review-unapprove" disabled={!!busy} onClick={() => run({ type: "review", id: r.id, action: "unapprove" })} className={cn(btn, "ml-auto")}>
                {busy === key ? "저장 중..." : "승인 취소"}
              </button>
            </div>
          )}
          {r.status === "view_only" && (
            <div className="flex">
              <button disabled={!!busy} onClick={() => run({ type: "review", id: r.id, action: "skip" })} className={cn(btn, "ml-auto")}>확인함</button>
            </div>
          )}
        </>
      )}
    </li>
  );
}

"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { kstMonthDayTime } from "@/lib/date";
import { isInternalKnowledgeKey } from "@/lib/review-cs-links";

// 「리뷰/CS」 탭 4구역 「바로 물어보기」 (2026-12-01). 공구 DM 「바로 고치기」와 같은 구조:
// 서버는 API 키 없이 질문을 대기열(cs_asks)에 넣고, 회사 PC 일꾼(Claude 구독)이 답을 써서 채운다.
// 대기 중인 질문이 있을 때만 20초마다 GET /api/review-cs?part=asks 로 다시 읽는다(탭이 숨겨지면 멈춤).
// ★ 질문·답 원문은 console 에 찍지 않는다.

export interface Ask {
  id: string;
  question: string;
  product_hint: string | null;
  asked_by: string;
  asked_at: string;
  status: "queued" | "answered" | "failed";
  answer: string | null;
  /** status failed 일 때 PC 가 남긴 사유 */
  error?: string | null;
  answered_at: string | null;
}
/** 상품 참고 목록(이름·올린 시각). 본문은 고를 때 GET /api/review-cs?part=knowledge&key= 로 따로 읽는다 */
export interface Knowledge { key: string; updated_at: string }
interface KnowledgeItem extends Knowledge { json: unknown }

const POLL_MS = 20_000;
const ASK_MAX = 1000;
const KNOWLEDGE_PREVIEW = 4000;

/** DB 시각(UTC) → KST "12-01 09:15". 계산은 src/lib/date.ts kstMonthDayTime 한 곳(2026-12-01 중복 정리) */
export const kstShort = (iso: string | null | undefined): string => kstMonthDayTime(iso);

function preview(json: unknown): string {
  let s = "";
  try {
    s = typeof json === "string" ? json : JSON.stringify(json, null, 2);
  } catch {
    s = "(보여 줄 수 없음)";
  }
  return s.length > KNOWLEDGE_PREVIEW ? `${s.slice(0, KNOWLEDGE_PREVIEW)}\n… (잘림)` : s;
}

const STATUS_LABEL: Record<Ask["status"], string> = { queued: "답 기다리는 중", answered: "답 옴", failed: "실패" };

export function ReviewCsAsk({ initialAsks, knowledge }: { initialAsks: Ask[]; knowledge: Knowledge[] }) {
  const [asks, setAsks] = useState<Ask[]>(initialAsks);
  const [question, setQuestion] = useState("");
  const [product, setProduct] = useState("");
  const [sending, setSending] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  useEffect(() => setAsks(initialAsks), [initialAsks]);

  const hasQueued = asks.some((a) => a.status === "queued");
  useEffect(() => {
    if (!hasQueued) return;
    let stopped = false;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/review-cs?part=asks", { cache: "no-store" });
        const d = await r.json().catch(() => ({}));
        if (!stopped && r.ok && Array.isArray(d.asks)) setAsks(d.asks);
      } catch {
        // 다음 주기에 다시 본다
      }
    };
    const timer = setInterval(tick, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [hasQueued]);

  const [selected, setSelected] = useState<KnowledgeItem | null>(null);
  useEffect(() => {
    setSelected(null);
    if (!product) return;
    let alive = true;
    fetch(`/api/review-cs?part=knowledge&key=${encodeURIComponent(product)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => { if (alive && d?.item) setSelected(d.item as KnowledgeItem); })
      .catch(() => { /* 참고는 없어도 물어볼 수 있다 */ });
    return () => { alive = false; };
  }, [product]);

  const submit = async () => {
    const q = question.trim();
    if (!q || sending) return;
    setSending(true);
    setNote(null);
    try {
      const r = await fetch("/api/review-cs/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "ask", question: q, product_hint: product || null }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setNote({ tone: "error", text: d.error || `HTTP ${r.status}` });
        return;
      }
      setQuestion("");
      setNote({ tone: "ok", text: "넣었습니다. PC 가 답을 쓰면 아래에 보입니다." });
      const fresh = await fetch("/api/review-cs?part=asks", { cache: "no-store" }).then((x) => x.json()).catch(() => null);
      if (fresh && Array.isArray(fresh.asks)) setAsks(fresh.asks);
    } catch {
      setNote({ tone: "error", text: "네트워크 오류" });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        PC 가 몇 분 안에 답을 채웁니다(평일 09~19시, 5분마다 확인). <b>고객 개인정보(이름·전화·주소·주문번호)는 넣지 마세요.</b>
      </p>
      <div className="space-y-2">
        <textarea data-tour="reviewcs-ask-input" value={question} onChange={(e) => setQuestion(e.target.value.slice(0, ASK_MAX))} rows={3}
          placeholder="예: 파미나 N&D 캣 펌킨 유통기한 최근 확인값 알려줘"
          className="w-full rounded-md border bg-background px-3 py-2 text-sm" />
        <div className="flex items-center gap-2 flex-wrap">
          <select data-tour="reviewcs-ask-product" value={product} onChange={(e) => setProduct(e.target.value)}
            className="rounded-md border bg-background px-2 py-1.5 text-sm max-w-full">
            <option value="">상품 고르기 (선택)</option>
            {/* 밑줄로 시작하는 내부 줄(유통기한 원장 등)은 상품이 아니다. 서버도 빼서 보내지만 한 번 더 거른다 */}
            {knowledge.filter((k) => !isInternalKnowledgeKey(k.key)).map((k) => <option key={k.key} value={k.key}>{k.key}</option>)}
          </select>
          <span className="text-[11px] text-muted-foreground">{question.length} / {ASK_MAX}</span>
          <button onClick={submit} disabled={sending || !question.trim()}
            className="ml-auto px-3 py-1.5 rounded text-sm font-medium bg-primary text-primary-foreground disabled:opacity-50">
            {sending ? "넣는 중..." : "물어보기"}
          </button>
        </div>
        {note && (
          <p className="text-xs rounded px-3 py-2"
            style={note.tone === "ok" ? { background: "var(--sig-ok-surface)", color: "var(--sig-ok)" } : { background: "var(--sig-danger-surface)", color: "var(--sig-danger)" }}>
            {note.text}
          </p>
        )}
        {selected && (
          <details className="rounded border px-3 py-2">
            <summary className="text-xs cursor-pointer">「{selected.key}」 PC 가 올린 참고 (올린 시각 {kstShort(selected.updated_at)}, 참고만)</summary>
            <pre className="mt-2 text-[11px] whitespace-pre-wrap break-words text-muted-foreground max-h-64 overflow-auto">{preview(selected.json)}</pre>
          </details>
        )}
      </div>

      {asks.length === 0 ? (
        <p className="text-xs text-muted-foreground">아직 물어본 것이 없습니다.</p>
      ) : (
        <ul data-tour="reviewcs-ask-list" className="space-y-2">
          {asks.map((a) => (
            <li key={a.id} className="rounded-lg border p-3 space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap text-[11px] text-muted-foreground">
                <span className={cn("rounded px-1.5 py-px border border-current font-medium")}
                  style={{ color: a.status === "answered" ? "var(--sig-ok)" : a.status === "failed" ? "var(--sig-danger)" : "var(--sig-warn)" }}>
                  {STATUS_LABEL[a.status] ?? a.status}
                </span>
                <span>{a.asked_by} · {kstShort(a.asked_at)}</span>
                {a.product_hint && <span>· {a.product_hint}</span>}
              </div>
              <p className="text-sm whitespace-pre-wrap break-words">{a.question}</p>
              {a.status === "failed" && (
                <p className="rounded px-3 py-2 text-sm whitespace-pre-wrap break-words" style={{ background: "var(--sig-danger-surface)", color: "var(--sig-danger)" }}>
                  답 못 씀: {a.error || "사유 없음"}
                </p>
              )}
              {a.answer && (
                <div className="rounded bg-muted px-3 py-2 text-sm whitespace-pre-wrap break-words">
                  {a.answer}
                  {a.answered_at && <div className="mt-1 text-[11px] text-muted-foreground">{kstShort(a.answered_at)} 답</div>}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {hasQueued && <p className="text-[11px] text-muted-foreground">답을 기다리는 동안 20초마다 다시 봅니다.</p>}
    </div>
  );
}

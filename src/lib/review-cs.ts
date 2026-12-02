// 「리뷰/CS」 탭 DB 연결 (2026-12-01). 규칙(검사·상태 전이·맡기·보관 기한)은 src/lib/review-cs-core.ts.
// 여기는 관리자 키 클라이언트(src/lib/supabase-admin.ts)를 이어 주고, 화면·PC 일꾼이 읽는 조회를 모은다.
// 표: docs/sql/2026-12-01-review-cs.sql. ★ 이 표 넷은 익명 키(src/lib/supabase.ts)로 만지지 않는다.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  ASK_TABLE, CS_TABLE, KEY_MISSING_MESSAGE, KNOWLEDGE_TABLE, RETENTION_COLUMN, REVIEW_TABLE,
  isMissingTable, kstDayStartIso, retentionCutoffs, runClaim, setupReason, shouldRunRetention, sortReviewQueue,
  type DbError, type Outcome, type ReviewCsDb, type Row,
} from "@/lib/review-cs-core";
import { isInternalKnowledgeKey } from "@/lib/review-cs-links";
import { EXPIRY_LEDGER_KEY, parseExpiryLedger, type ExpiryLedger } from "@/lib/inventory-expiry";

export type Ready =
  | { ok: true; db: ReviewCsDb; client: SupabaseClient }
  | { ok: false; why: string };

/** 관리자 키가 있으면 DB 포트를, 없으면 「설정 필요」 사유를 */
export function reviewCsDb(): Ready {
  const client = getSupabaseAdmin();
  if (!client) return { ok: false, why: KEY_MISSING_MESSAGE };
  const db: ReviewCsDb = {
    statusesById: async (table, ids) => {
      const { data, error } = await client.from(table).select("id,status").in("id", ids);
      return { data: (data ?? null) as { id: string; status: string }[] | null, error };
    },
    insertIgnore: async (table, rows) => {
      const { error } = await client.from(table).upsert(rows, { onConflict: "id", ignoreDuplicates: true });
      return { error };
    },
    updateIf: async (table, id, patch, statusIn, returning) => {
      let q = client.from(table).update(patch).eq("id", id);
      if (statusIn) q = q.in("status", [...statusIn]);
      const { data, error } = await q.select(returning ?? "id");
      return { data: (data ?? null) as unknown as Row[] | null, error };
    },
    upsertKnowledge: async (rows) => {
      const { error } = await client.from(KNOWLEDGE_TABLE).upsert(rows, { onConflict: "key" });
      return { error };
    },
    countAsksSince: async (askedBy, sinceIso) => {
      const { count, error } = await client.from(ASK_TABLE).select("id", { count: "exact", head: true })
        .eq("asked_by", askedBy).gte("asked_at", sinceIso);
      return { data: count ?? 0, error };
    },
    insertAsk: async (row) => {
      const { data, error } = await client.from(ASK_TABLE).insert(row).select("id").single();
      return { data: (data ?? null) as { id: string } | null, error };
    },
    approvedReviewIds: async (limit) => {
      const { data, error } = await client.from(REVIEW_TABLE).select("id").eq("status", "approved").neq("channel", "coupang")
        .order("status_at").limit(limit);
      return { data: data ? (data as { id: string }[]).map((d) => d.id) : null, error };
    },
    stalePostingReviews: async (beforeIso, limit) => {
      const { data, error } = await client.from(REVIEW_TABLE).select("id,channel,review_id,product_name,rating,final,approved_by,posting_at")
        .eq("status", "posting").lt("posting_at", beforeIso).order("posting_at").limit(limit);
      return { data: (data ?? null) as Row[] | null, error };
    },
  };
  return { ok: true, db, client };
}

export type Loaded<T> =
  | { kind: "setup"; why: string }
  | { kind: "error"; error: DbError }
  | { kind: "ok"; data: T };

/** 표 없음·키 잘못(anon 키를 넣음)은 「설정 필요」, 그 밖은 오류 */
const setupOr = <T>(error: DbError): Loaded<T> => {
  const why = setupReason(error);
  return why ? { kind: "setup", why } : { kind: "error", error };
};

// ── 보관 정리 (인스턴스당 10분에 한 번. 화면 조회와 ingest 둘 다 부른다) ──

let lastRetentionMs: number | null = null;

/** 보관 기한 지난 줄을 지운다(문의·리뷰는 status_at, 물어보기는 asked_at 기준). 실패해도 호출한 쪽은 계속한다(기록만 남김) */
export async function cleanupExpired(client: SupabaseClient, nowMs: number): Promise<void> {
  if (!shouldRunRetention(lastRetentionMs, nowMs)) return;
  lastRetentionMs = nowMs;
  const cut = retentionCutoffs(nowMs);
  for (const table of [CS_TABLE, ASK_TABLE, REVIEW_TABLE] as const) {
    const { error } = await client.from(table).delete().lt(RETENTION_COLUMN[table], cut[table]);
    if (error && !isMissingTable(error)) console.error(`[review-cs] ${table} 보관 정리 실패: ${error.code ?? ""}`);
  }
}

// ── 화면 조회 ──

const CS_COLS = "id,channel,ext_id,created_at,product_name,product_no,question,last_message,recommended,basis,kind,seller_url,status,handled_by,handled_at,batch_at";
const REVIEW_COLS = "id,channel,review_id,created_at,product_name,rating,content,draft,final,status,source,posted_at,posting_at,approved_by,error,status_at,updated_at";
const ASK_COLS = "id,question,product_hint,asked_by,asked_at,status,answer,error,answered_at";

/** 목록 상한. 총수(counts)가 이보다 크면 화면이 「상위 N건만」을 띄운다 */
export const LIST_LIMITS = { csOpen: 200, csHandled: 100, reviewNeeds: 200, reviewWaiting: 100, viewOnly: 50, autoPosted: 30, asks: 20 } as const;

export interface ScreenData {
  now: string;
  since: string;
  csOpen: Row[];
  csHandled: Row[];
  reviewQueue: Row[];
  autoPosted: Row[];
  asks: Row[];
  /** 상품 참고 목록(본문 없이 이름·올린 시각만. 본문은 고를 때 ?part=knowledge&key= 로 따로 읽는다) */
  knowledge: { key: string; updated_at: string }[];
  /** 잘린 목록 길이가 아닌 따로 센 총수 */
  counts: { csOpen: number; csHandled: number; reviewNeeds: number; reviewWaiting: number; viewOnly: number; autoPosted: number; autoReady: number };
  limits: typeof LIST_LIMITS;
}

const countOf = (q: { count: number | null }) => q.count ?? 0;

/** 화면 한 번 조회: 오늘·어제 회차 문의, 승인 대기 리뷰, 최근 자동 답글, 물어보기 최근 20, 상품 참고 목록, 각 총수 */
export async function loadScreen(client: SupabaseClient, nowMs: number): Promise<Loaded<ScreenData>> {
  await cleanupExpired(client, nowMs);
  const since = kstDayStartIso(nowMs, -1);
  const viewSince = new Date(nowMs - 14 * 24 * 3600 * 1000).toISOString();
  const L = LIST_LIMITS;
  const head = { count: "exact" as const, head: true };
  // 미해결(new) 문의는 회차와 상관없이 다 보인다(금요일 문의가 월요일에 사라지지 않게. 상한은 보관 기한 14일).
  // 처리한 문의만 오늘·어제 회차로 좁힌다
  const csNew = (sel: string, opts?: typeof head) => client.from(CS_TABLE).select(sel, opts).eq("status", "new");
  const csDone = (sel: string, opts?: typeof head) => client.from(CS_TABLE).select(sel, opts).gte("batch_at", since).neq("status", "new");
  const rv = (sel: string, opts?: typeof head) => client.from(REVIEW_TABLE).select(sel, opts);
  const [csOpen, csHandled, needs, waiting, viewOnly, auto, asks, know,
    cCsOpen, cCsHandled, cNeeds, cWaiting, cView, cAuto, cReady] = await Promise.all([
    csNew(CS_COLS).order("batch_at", { ascending: false }).limit(L.csOpen),
    csDone(CS_COLS).order("handled_at", { ascending: false, nullsFirst: false }).limit(L.csHandled),
    rv(REVIEW_COLS).in("status", ["pending", "failed"]).order("rating").order("created_at").limit(L.reviewNeeds),
    rv(REVIEW_COLS).in("status", ["approved", "posting"]).order("status_at").limit(L.reviewWaiting),
    // 쿠팡(답글 불가) 낮은 별점은 보기만. 최근 14일
    rv(REVIEW_COLS).eq("status", "view_only").lte("rating", 3).gte("status_at", viewSince).order("rating").limit(L.viewOnly),
    // 자동 답글 기록 = PC 가 ingest 로 넣은 posted + source auto
    rv(REVIEW_COLS).eq("status", "posted").eq("source", "auto").order("posted_at", { ascending: false, nullsFirst: false }).limit(L.autoPosted),
    client.from(ASK_TABLE).select(ASK_COLS).order("asked_at", { ascending: false }).limit(L.asks),
    client.from(KNOWLEDGE_TABLE).select("key,updated_at").order("key").limit(500),
    csNew("id", head),
    csDone("id", head),
    rv("id", head).in("status", ["pending", "failed"]),
    rv("id", head).in("status", ["approved", "posting"]),
    rv("id", head).eq("status", "view_only").lte("rating", 3).gte("status_at", viewSince),
    rv("id", head).eq("status", "posted").eq("source", "auto"),
    rv("id", head).eq("status", "auto_ready"),
  ]);
  for (const r of [csOpen, csHandled, needs, waiting, viewOnly, auto, asks, know, cCsOpen, cCsHandled, cNeeds, cWaiting, cView, cAuto, cReady]) {
    if (r.error) return setupOr(r.error);
  }
  type R = { status: string; rating: number; created_at: string | null };
  const queueRows = [...(needs.data ?? []), ...(waiting.data ?? []), ...(viewOnly.data ?? [])] as unknown as R[];
  return {
    kind: "ok",
    data: {
      now: new Date(nowMs).toISOString(),
      since,
      csOpen: (csOpen.data ?? []) as unknown as Row[],
      csHandled: (csHandled.data ?? []) as unknown as Row[],
      reviewQueue: sortReviewQueue(queueRows) as unknown as Row[],
      autoPosted: (auto.data ?? []) as unknown as Row[],
      asks: (asks.data ?? []) as unknown as Row[],
      // 밑줄로 시작하는 내부 줄(재고 화면용 유통기한 원장 등)은 상품 고르기 목록에 안 보인다. key LIKE 의 _ 는 와일드카드라 읽은 뒤 거른다
      knowledge: ((know.data ?? []) as { key: string; updated_at: string }[]).filter((k) => !isInternalKnowledgeKey(k.key)),
      counts: {
        csOpen: countOf(cCsOpen), csHandled: countOf(cCsHandled), reviewNeeds: countOf(cNeeds), reviewWaiting: countOf(cWaiting),
        viewOnly: countOf(cView), autoPosted: countOf(cAuto), autoReady: countOf(cReady),
      },
      limits: LIST_LIMITS,
    },
  };
}

/** 물어보기 몇 개만 다시 읽기(화면 20초 조회용, 가벼운 길) */
export async function loadAsks(client: SupabaseClient): Promise<Loaded<Row[]>> {
  const { data, error } = await client.from(ASK_TABLE).select(ASK_COLS).order("asked_at", { ascending: false }).limit(LIST_LIMITS.asks);
  if (error) return setupOr(error);
  return { kind: "ok", data: (data ?? []) as unknown as Row[] };
}

/** 상품 참고 한 건(화면에서 상품을 고를 때만) */
export async function loadKnowledge(client: SupabaseClient, key: string): Promise<Loaded<{ key: string; json: unknown; updated_at: string } | null>> {
  const { data, error } = await client.from(KNOWLEDGE_TABLE).select("key,json,updated_at").eq("key", key).maybeSingle();
  if (error) return setupOr(error);
  return { kind: "ok", data: (data ?? null) as { key: string; json: unknown; updated_at: string } | null };
}

/**
 * 재고 화면용 유통기한 원장(cs_knowledge `_expiry_ledger`, 2026-12-02). /api/inventory 가 부른다.
 * 관리자 키·표·줄이 없으면 조용히 ledger null(재고 화면은 그대로 뜨고 유통기한 칸만 「-」).
 * 읽기 실패는 error 로 돌려 화면이 「없음」과 「못 읽음」을 가르게 한다. 던지지 않는다.
 */
export async function loadExpiryLedger(): Promise<{ ledger: ExpiryLedger | null; error: string | null }> {
  try {
    const client = getSupabaseAdmin();
    if (!client) return { ledger: null, error: null };
    const res = await loadKnowledge(client, EXPIRY_LEDGER_KEY);
    if (res.kind === "setup") return { ledger: null, error: null };
    if (res.kind === "error") {
      console.error("[inventory expiry]", res.error?.code ?? "", res.error?.message ?? "");
      return { ledger: null, error: `유통기한 원장을 읽지 못했습니다${res.error?.code ? ` (${res.error.code})` : ""}` };
    }
    return { ledger: res.data ? parseExpiryLedger(res.data.json) : null, error: null };
  } catch (e) {
    console.error("[inventory expiry]", e instanceof Error ? e.message : String(e));
    return { ledger: null, error: "유통기한 원장을 읽지 못했습니다" };
  }
}

// ── PC 일꾼 할 일 ──

export interface WorkData {
  /** 이번 요청에서 맡은(approved → posting) 리뷰. 이 줄만 단다 */
  reviews: Row[];
  /** 30분 넘게 posting 인 리뷰. 다시 달지 말고 판매처 확인 뒤 posted·failed·already 로 보고 */
  recheck: Row[];
  asks: Row[];
}

/**
 * GET /api/review-cs/work: 리뷰 맡기(core runClaim) + 대기 중인 물어보기.
 * onlyAsks = true(?only=asks)면 맡기를 하지 않는다. 5분마다 도는 물어보기 일꾼은 이 길만 쓴다(리뷰를 맡고 안 다는 일이 없게)
 */
export async function loadWork(ready: { db: ReviewCsDb; client: SupabaseClient }, nowMs: number, onlyAsks = false): Promise<Loaded<WorkData> | { kind: "outcome"; outcome: Outcome }> {
  // 물어보기를 먼저 읽는다. 맡기(리뷰 상태 바꿈) 뒤에 실패하면 맡은 리뷰가 응답에 안 실려 30분 recheck 로 밀린다
  const ak = await ready.client.from(ASK_TABLE).select("id,question,product_hint,asked_by,asked_at").eq("status", "queued").order("asked_at").limit(20);
  if (ak.error) return setupOr(ak.error);
  if (onlyAsks) return { kind: "ok", data: { reviews: [], recheck: [], asks: (ak.data ?? []) as unknown as Row[] } };
  const claim = await runClaim(ready.db, nowMs);
  if (!claim.ok) return { kind: "outcome", outcome: claim.outcome };
  return { kind: "ok", data: { reviews: claim.reviews, recheck: claim.recheck, asks: (ak.data ?? []) as unknown as Row[] } };
}

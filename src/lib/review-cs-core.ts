// 「리뷰/CS」 탭의 규칙 (2026-12-01). DB 를 모르는 순수 모듈이라 node 시험(scripts/tests/review-cs.test.mjs)이
// 그대로 부른다. `@/` 별칭은 import 하지 않는다(타입 제거만으로 도는 문법만 쓴다). 공용 도우미는 상대 경로(./date)로 부르고,
// node 시험은 scripts/tests/ts-resolve.mjs 가 확장자 없는 경로를 .ts 로 찾아 준다.
// 실제 DB 연결(관리자 키 클라이언트)은 src/lib/review-cs.ts 가 넘긴다.
//
// 정본 설계: 볼트 Work/PPMI/projects/CS-통합응대/대시보드-리뷰CS-설계.md
// 표: docs/sql/2026-12-01-review-cs.sql (cs_inbox · review_inbox · cs_asks · cs_knowledge)
//
// ★ 이 표 넷은 RLS 를 켜고 anon·authenticated 권한이 없다. 서버 라우트만 SUPABASE_SERVICE_ROLE_KEY 로 읽고 쓴다.
// ★ 고객 개인정보 가림은 PC(cs_archive.py)가 끝내서 보낸다. 여기서는 (1) 정해진 칸만 받고 모르는 칸은 버리며
//   (2) 고객이 쓴 글 칸(문의 question·last_message, 리뷰 content, 물어보기 질문)의 전화번호·이메일 꼴을 한 번 더 가린다(방어선).
//   우리가 쓰는 글(추천 답·근거·초안·최종 답글·물어보기 답)은 고객센터 번호가 들어갈 수 있어 가리지 않는다.
//   오류 응답에는 줄 번호·칸 이름만 넣고 값은 넣지 않는다.
//
// 상태 전이(PC 일꾼과의 약속, 바꾸면 볼트 PC 일꾼 쪽도 같이 고친다). 2026-12-01 검수 반영판
//   cs_inbox.status      new → done | skip (화면 「처리함」·「건너뛰기」)
//   review_inbox.status
//     PC 가 ingest 로 넣는 값: auto_ready(4·5점 자동 게시 대기) · pending(사람 확인) · view_only(쿠팡) · manual(이미 답글 있음)
//                             · posted(PC 가 4·5점 자동 답글을 실제로 단 기록. smartstore·4점 이상·final 필수, source='auto')
//     화면 「승인」      pending·failed → approved (source='human'). auto_ready 는 사람이 손대지 않는다(자동 게시와 겹치지 않게)
//     화면 「승인 취소」 approved → pending (PC 가 맡기 전만)
//     화면 「건너뛰기」  pending·failed·view_only → manual (설계 상태 목록에 skip 이 없어 manual 로 둔다)
//     PC 맡기(GET work)  approved → posting(posting_at=지금). 서버가 조건부로 바꾼 줄만 내준다. 같은 리뷰를 두 번 맡지 않는다
//     PC 결과(POST work) posted: posting·failed(늦게 온 성공)에서 / failed: posting 에서 / already: posting 에서 → manual
//                       (already = 달기 직전 판매처에 답글이 이미 있었음. 사람이 직접 단 경우)
//     posting 으로 30분 넘게 머문 줄은 GET work 의 recheck 로만 나온다(다시 달지 말고 판매처 확인 후 posted·failed·already 보고)
//   cs_asks.status       queued → answered | failed(error 에 사유)
//   ingest 가 덮지 않는 상태(보호): cs_inbox done·skip, review_inbox approved·posting·posted·manual·failed.
//     보호 줄은 상품명·본문 같은 설명 칸만 갱신한다. status·draft·final·승인자·게시 시각·오류·updated_at·status_at·posting_at 은 그대로.
//   시각 칸: status_at = 상태가 바뀐 시각(보관 기한 기준), posting_at = 맡은 시각(멈춤 판정), updated_at = 사람·PC 가 상태·답을 바꾼 시각
//     (화면이 「다른 사람이 바꿈」을 알아보는 데 쓴다. ingest 의 설명 칸 갱신은 건드리지 않는다)
import { kstDayStartIso } from "./date";

export const CS_TABLE = "cs_inbox";
export const REVIEW_TABLE = "review_inbox";
export const ASK_TABLE = "cs_asks";
export const KNOWLEDGE_TABLE = "cs_knowledge";
export type InboxTable = typeof CS_TABLE | typeof REVIEW_TABLE;

export const SETUP_MESSAGE = "표 없음, SQL 실행 필요 (docs/sql/2026-12-01-review-cs.sql)";
export const KEY_MISSING_MESSAGE = "관리자 키 없음 (Vercel 환경변수 SUPABASE_SERVICE_ROLE_KEY)";
export const HUMAN_ONLY_MESSAGE = "화면 동작은 팀 로그인으로만 합니다(접근 키 단독 불가)";
/** 원자료 보관 구글시트 「CS 문의·리뷰 이력」. 문의·톡톡·리뷰와 우리 답(답글)을 아침 회차가 매일 쌓는다.
 *  주소는 여기 한 곳(탭의 「📄 문의·리뷰 이력 시트 열기」 링크와 가이드 src/lib/guides/screens/reviewcs.ts 가 같이 쓴다) */
export const HISTORY_SHEET_URL = "https://docs.google.com/spreadsheets/d/1HwmC2nBBgeCVgelOnKLC39743Y5y805wzyzkRa22spA";
export const HISTORY_SHEET_NAME = "CS 문의·리뷰 이력";

export const CS_KINDS = ["유통기한", "배송", "교환반품", "성분급여", "기타"] as const;
export const CS_STATUSES = ["new", "done", "skip"] as const;
/** PC 가 ingest 로 넣을 수 있는 문의 상태(판매처에서 이미 답이 달렸으면 done) */
export const CS_INGEST_STATUSES = ["new", "done"] as const;
export const CS_PROTECTED = ["done", "skip"] as const;

export const REVIEW_CHANNELS = ["smartstore", "cafe24", "coupang"] as const;
export const REVIEW_STATUSES = ["auto_ready", "pending", "approved", "posting", "posted", "failed", "view_only", "manual"] as const;
export const REVIEW_INGEST_STATUSES = ["auto_ready", "pending", "view_only", "manual", "posted"] as const;
export const REVIEW_PROTECTED = ["approved", "posting", "posted", "manual", "failed"] as const;
/** 화면 「승인」이 되는 상태 */
export const REVIEW_APPROVABLE = ["pending", "failed"] as const;
/** 화면 「건너뛰기」가 되는 상태 */
export const REVIEW_SKIPPABLE = ["pending", "failed", "view_only"] as const;
/** 화면 「승인 취소」가 되는 상태(PC 가 맡기 전) */
export const REVIEW_UNAPPROVABLE = ["approved"] as const;
/** PC 결과 status → 출발 상태와 최종 상태 */
export const REVIEW_WORK_RULES = {
  posted: { from: ["posting", "failed"], to: "posted" },
  failed: { from: ["posting"], to: "failed" },
  already: { from: ["posting"], to: "manual" },
} as const;
export type ReviewWorkStatus = keyof typeof REVIEW_WORK_RULES;
/** 자동 답글 기록(ingest posted)의 조건 */
export const AUTO_POST_CHANNEL = "smartstore";
export const AUTO_POST_MIN_RATING = 4;

export const ASK_STATUSES = ["queued", "answered", "failed"] as const;

/** 보관 기한(일). 문의·물어보기 14일, 리뷰(게시 기록) 90일 */
export const RETENTION_DAYS = { [CS_TABLE]: 14, [ASK_TABLE]: 14, [REVIEW_TABLE]: 90 } as const;
/** 보관 기한을 재는 칸. 문의·리뷰는 상태가 바뀐 시각, 물어보기는 물은 시각 */
export const RETENTION_COLUMN = { [CS_TABLE]: "status_at", [ASK_TABLE]: "asked_at", [REVIEW_TABLE]: "status_at" } as const;
/** 「posting」(PC 가 다는 중)으로 이만큼 머문 리뷰는 PC 가 도중에 죽은 것으로 보고 GET work 의 recheck 로 내준다 */
export const POSTING_STALE_MS = 30 * 60 * 1000;
export const postingStaleBefore = (nowMs: number) => new Date(nowMs - POSTING_STALE_MS).toISOString();
/** 보관 정리를 인스턴스당 이 간격보다 자주 돌리지 않는다(화면이 20초마다 조회할 수 있다) */
export const RETENTION_EVERY_MS = 10 * 60 * 1000;
/** GET work 한 번에 맡기는 최대 리뷰 수 */
export const CLAIM_LIMIT = 30;

export const ASK_MIN = 1;
export const ASK_MAX = 1000;
export const ASK_RATE_LIMIT = 5;
export const ASK_RATE_WINDOW_MS = 60 * 1000;

export const MAX_CS_ROWS = 500;
export const MAX_REVIEW_ROWS = 1000;
export const MAX_KNOWLEDGE_ROWS = 500;
export const MAX_KNOWLEDGE_JSON = 50_000;
export const MAX_WORK_RESULTS = 200;
export const FINAL_MAX = 2000;
export const ANSWER_MAX = 8000;
const TEXT_MAX = 4000;
const SHORT_MAX = 200;

const DAY_MS = 24 * 3600 * 1000;

// ── 작은 도구 ──

export type DbError = { code?: string; message?: string } | null;
export type Row = Record<string, unknown>;

export function isMissingTable(error: DbError | undefined): boolean {
  return !!error && (error.code === "PGRST205" || error.code === "42P01");
}

export const WRONG_KEY_MESSAGE = "관리자 키가 service_role 키가 아닙니다 (Supabase API 화면에서 anon 키를 잘못 복사했는지 확인)";
/** 권한 없음(42501). 표는 있는데 anon 키를 관리자 키 자리에 넣었을 때 난다 */
export function isPermissionDenied(error: DbError | undefined): boolean {
  return !!error && error.code === "42501";
}

/** 「설정 필요」로 보일 오류면 그 사유, 아니면 null */
export function setupReason(error: DbError | undefined): string | null {
  if (isMissingTable(error)) return SETUP_MESSAGE;
  if (isPermissionDenied(error)) return WRONG_KEY_MESSAGE;
  return null;
}

// KST 날짜 계산은 src/lib/date.ts 한 곳(2026-12-01). 예전 사본을 import 하던 쪽을 위해 다시 내보낸다
export { kstDayStartIso };

/** 보관 기한이 지난 기준 시각(이보다 오래된 줄을 지운다) */
export function retentionCutoffs(nowMs: number): Record<keyof typeof RETENTION_DAYS, string> {
  return {
    [CS_TABLE]: new Date(nowMs - RETENTION_DAYS[CS_TABLE] * DAY_MS).toISOString(),
    [ASK_TABLE]: new Date(nowMs - RETENTION_DAYS[ASK_TABLE] * DAY_MS).toISOString(),
    [REVIEW_TABLE]: new Date(nowMs - RETENTION_DAYS[REVIEW_TABLE] * DAY_MS).toISOString(),
  };
}

/** 보관 정리를 지금 돌릴지(마지막으로 돌린 시각 기준) */
export function shouldRunRetention(lastRunMs: number | null, nowMs: number): boolean {
  return lastRunMs === null || nowMs - lastRunMs >= RETENTION_EVERY_MS;
}

const has = (list: readonly string[], v: unknown): boolean => typeof v === "string" && list.includes(v);

// 연락처 꼴. 볼트 settings/collectors/bin/cs_archive.py 의 _SEP·PHONE_RE·EMAIL_RE 와 같은 패턴이다(2026-12-01).
// 시험 표는 둘이 같이 읽는 scripts/tests/fixtures/mask-cases.json. 바꾸면 양쪽을 같이 고친다.
//   구분자: 공백·하이픈·유니코드 하이픈(U+2010~2015)·빼기(U+2212)·전각 하이픈(U+FF0D)·점·괄호가 여러 개 이어져도 된다
//   앞자리: +82/82 국가번호, 010 등 휴대폰, 02·031 등 지역, 070·050x, 15xx·16xx·18xx 대표번호
//   앞뒤에 숫자가 붙어 있으면 잡지 않는다(16자리 주문번호가 안 걸리게)
const PHONE_SEP = String.raw`[\s\-\u2010-\u2015\u2212\uFF0D.()]*`;
const PHONE_RE = new RegExp(
  String.raw`(?<!\d)(?:\+?82${PHONE_SEP})?(?:0?1[016789]|0[2-6][0-9]?|070|050\d?|15\d\d|16\d\d|18\d\d)${PHONE_SEP}\d{3,4}${PHONE_SEP}\d{4}(?!\d)`,
  "g",
);
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
export const PHONE_MASK = "[전화번호]";
export const EMAIL_MASK = "[이메일]";

/** 전화번호·이메일 꼴을 가린다(PC 가림의 방어선, PC 와 같은 패턴·같은 자리표시). 이메일을 먼저 가린다(PC 순서) */
export function maskContact(s: string): string {
  return s.replace(EMAIL_RE, EMAIL_MASK).replace(PHONE_RE, PHONE_MASK);
}

/** 판매처 화면 주소: https 만(그대로 링크가 된다. javascript: 등 차단) */
export function isSafeSellerUrl(u: unknown): u is string {
  if (typeof u !== "string" || u.length > 2000) return false;
  try {
    const url = new URL(u);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** 화면 표시 이름(쿠키 ppmi_user, encodeURIComponent 됨). 비면 「이름 없음」 */
export function displayName(cookieValue: string | undefined | null): string {
  let v = "";
  try {
    v = decodeURIComponent(cookieValue || "");
  } catch {
    v = "";
  }
  // eslint-disable-next-line no-control-regex
  v = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 20);
  return v || "이름 없음";
}

// ── 칸 검사 ──

export interface FieldError { index: number | null; field: string; reason: string }

class Fields {
  errors: FieldError[] = [];
  section: string;
  index: number | null;
  src: Row;
  constructor(section: string, index: number | null, src: Row) {
    this.section = section;
    this.index = index;
    this.src = src;
  }
  fail(field: string, reason: string) {
    this.errors.push({ index: this.index, field: `${this.section}.${field}`, reason });
  }
  /** 글 칸. required 면 1자 이상. 길이를 넘으면 오류(자르지 않는다: 잘린 답이 나가면 안 된다) */
  text(field: string, max: number, opts: { required?: boolean; mask?: boolean; trim?: boolean } = {}): string | null {
    const v = this.src[field];
    if (v === undefined || v === null || v === "") {
      if (opts.required) this.fail(field, "필수");
      return null;
    }
    if (typeof v !== "string" && typeof v !== "number") {
      this.fail(field, "글자여야 합니다");
      return null;
    }
    let s = String(v);
    if (opts.trim) s = s.trim();
    if (opts.required && s.length === 0) {
      this.fail(field, "필수");
      return null;
    }
    if (s.length > max) {
      this.fail(field, `${max}자 이하`);
      return null;
    }
    return opts.mask ? maskContact(s) : s;
  }
  /** ISO 시각. 못 읽으면 오류 */
  time(field: string): string | null {
    const v = this.src[field];
    if (v === undefined || v === null || v === "") return null;
    const t = typeof v === "string" ? Date.parse(v) : NaN;
    if (Number.isNaN(t)) {
      this.fail(field, "시각 형식(ISO 8601)");
      return null;
    }
    return new Date(t).toISOString();
  }
  oneOf<T extends string>(field: string, list: readonly T[], fallback: T | null): T | null {
    const v = this.src[field];
    if (v === undefined || v === null || v === "") {
      if (fallback === null) this.fail(field, "필수");
      return fallback;
    }
    if (!has(list, v)) {
      this.fail(field, `다음 중 하나: ${list.join(", ")}`);
      return null;
    }
    return v as T;
  }
}

const isObj = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const CHANNEL_RE = /^[a-z][a-z0-9_]{0,39}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;

export interface CsRow {
  id: string;
  channel: string;
  ext_id: string;
  created_at: string | null;
  product_name: string | null;
  product_no: string | null;
  question: string | null;
  last_message: string | null;
  recommended: string | null;
  basis: string | null;
  kind: string;
  seller_url: string | null;
  status: string;
  batch_at: string;
  status_at: string;
  updated_at: string;
}

export interface ReviewRow {
  id: string;
  channel: string;
  review_id: string;
  created_at: string | null;
  product_name: string | null;
  rating: number;
  content: string | null;
  draft: string | null;
  status: string;
  status_at: string;
  updated_at: string;
  /** posted(자동 답글 기록)일 때만 있다 */
  final?: string;
  posted_at?: string;
  source?: "auto";
}

export interface KnowledgeRow { key: string; json: unknown; updated_at: string }

export interface IngestValue { cs: CsRow[]; reviews: ReviewRow[]; knowledge: KnowledgeRow[] }

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string; details: FieldError[] };

function invalid<T>(error: string, details: FieldError[]): Validated<T> {
  return { ok: false, error, details: details.slice(0, 50) };
}

function csRow(src: Row, index: number, nowIso: string, errors: FieldError[]): CsRow | null {
  const f = new Fields("cs", index, src);
  const channel = typeof src.channel === "string" && CHANNEL_RE.test(src.channel) ? src.channel : null;
  if (!channel) f.fail("channel", "영문 소문자·숫자·_ 40자 이하");
  const ext = f.text("ext_id", 500, { required: true, trim: true });
  if (ext !== null && CONTROL_RE.test(ext)) f.fail("ext_id", "제어 문자 불가");
  const sellerRaw = src.seller_url;
  let seller_url: string | null = null;
  if (sellerRaw !== undefined && sellerRaw !== null && sellerRaw !== "") {
    if (isSafeSellerUrl(sellerRaw)) seller_url = sellerRaw;
    else f.fail("seller_url", "https 주소만");
  }
  const row: CsRow = {
    id: `${channel}:${ext}`,
    channel: channel ?? "",
    ext_id: ext ?? "",
    created_at: f.time("created_at"),
    product_name: f.text("product_name", SHORT_MAX),
    product_no: f.text("product_no", 100),
    question: f.text("question", TEXT_MAX, { mask: true }),
    last_message: f.text("last_message", TEXT_MAX, { mask: true }),
    recommended: f.text("recommended", TEXT_MAX),
    basis: f.text("basis", 2000),
    kind: f.oneOf("kind", CS_KINDS, "기타") ?? "기타",
    seller_url,
    status: f.oneOf("status", CS_INGEST_STATUSES, "new") ?? "new",
    batch_at: f.time("batch_at") ?? nowIso,
    status_at: nowIso,
    updated_at: nowIso,
  };
  errors.push(...f.errors);
  return f.errors.length ? null : row;
}

function reviewRow(src: Row, index: number, nowIso: string, errors: FieldError[]): ReviewRow | null {
  const f = new Fields("reviews", index, src);
  const channel = f.oneOf("channel", REVIEW_CHANNELS, null);
  const reviewId = f.text("review_id", SHORT_MAX, { required: true, trim: true });
  if (reviewId !== null && CONTROL_RE.test(reviewId)) f.fail("review_id", "제어 문자 불가");
  const rating = src.rating;
  const ratingOk = typeof rating === "number" && Number.isInteger(rating) && rating >= 1 && rating <= 5;
  if (!ratingOk) f.fail("rating", "1~5 정수");
  const draft = f.text("draft", FINAL_MAX);
  const status = f.oneOf("status", REVIEW_INGEST_STATUSES, "pending");
  // 안전 규칙: 쿠팡은 판매자 답글이 없어 보기만. 3점 이하는 자동으로 달지 않는다. 자동은 초안이 있어야 한다
  if (channel === "coupang" && (status === "auto_ready" || status === "pending")) f.fail("status", "쿠팡은 view_only");
  if (status === "auto_ready" && ratingOk && (rating as number) <= 3) f.fail("status", "3점 이하는 auto_ready 불가(pending)");
  if (status === "auto_ready" && !draft) f.fail("draft", "auto_ready 는 초안 필수");
  // posted = PC 가 4·5점 자동 답글을 실제로 단 기록. 그 밖의 「이미 답글 있음」은 manual 로 보낸다
  let final: string | null = null;
  let postedAt: string | null = null;
  if (status === "posted") {
    if (channel !== AUTO_POST_CHANNEL) f.fail("status", `posted 는 ${AUTO_POST_CHANNEL} 자동 답글 기록만(이미 답글 있음은 manual)`);
    if (ratingOk && (rating as number) < AUTO_POST_MIN_RATING) f.fail("status", `posted 는 ${AUTO_POST_MIN_RATING}점 이상 자동 답글만`);
    final = f.text("final", FINAL_MAX, { required: true, trim: true });
    postedAt = f.time("posted_at");
  }
  const row: ReviewRow = {
    id: `${channel}:${reviewId}`,
    channel: channel ?? "",
    review_id: reviewId ?? "",
    created_at: f.time("created_at"),
    product_name: f.text("product_name", SHORT_MAX),
    rating: ratingOk ? (rating as number) : 0,
    content: f.text("content", TEXT_MAX, { mask: true }),
    draft,
    status: status ?? "pending",
    status_at: nowIso,
    updated_at: nowIso,
  };
  if (status === "posted" && final) Object.assign(row, { final, posted_at: postedAt ?? nowIso, source: "auto" as const });
  errors.push(...f.errors);
  return f.errors.length ? null : row;
}

function knowledgeRow(src: Row, index: number, nowIso: string, errors: FieldError[]): KnowledgeRow | null {
  const f = new Fields("knowledge", index, src);
  const key = f.text("key", SHORT_MAX, { required: true, trim: true });
  if (key !== null && CONTROL_RE.test(key)) f.fail("key", "제어 문자 불가");
  // jsonb not null 이라 null 은 DB 가 500 으로 거절한다. 여기서 400 으로 먼저 막는다
  if (src.json === undefined || src.json === null) f.fail("json", "필수(null 불가)");
  let size = 0;
  try {
    size = JSON.stringify(src.json ?? null).length;
  } catch {
    f.fail("json", "JSON 으로 바꿀 수 없음");
  }
  if (size > MAX_KNOWLEDGE_JSON) f.fail("json", `${MAX_KNOWLEDGE_JSON}자 이하`);
  errors.push(...f.errors);
  return f.errors.length ? null : { key: key as string, json: src.json, updated_at: nowIso };
}

/** 같은 id 가 한 요청에 두 번 오면 뒤의 것만 쓴다(PC 가 같은 문의를 두 번 긁은 경우) */
function lastById<T extends { id: string }>(rows: T[]): T[] {
  const m = new Map<string, T>();
  for (const r of rows) m.set(r.id, r);
  return Array.from(m.values());
}

/**
 * POST /api/review-cs/ingest 본문 검사. 모양: { cs?: [...], reviews?: [...], knowledge?: [{key, json}] }
 * 정해진 칸만 꺼내 새 객체를 만든다(모르는 칸은 버린다).
 */
export function validateIngest(body: unknown, nowIso: string): Validated<IngestValue> {
  if (!isObj(body)) return invalid("본문은 JSON 객체여야 합니다", []);
  const lists: Array<[keyof IngestValue, number]> = [["cs", MAX_CS_ROWS], ["reviews", MAX_REVIEW_ROWS], ["knowledge", MAX_KNOWLEDGE_ROWS]];
  for (const [name, max] of lists) {
    const v = body[name];
    if (v === undefined) continue;
    if (!Array.isArray(v)) return invalid(`${name} 는 배열이어야 합니다`, []);
    if (v.length > max) return invalid(`${name} 는 한 번에 ${max}줄 이하`, []);
  }
  const csIn = (body.cs as unknown[] | undefined) ?? [];
  const reviewsIn = (body.reviews as unknown[] | undefined) ?? [];
  const knowIn = (body.knowledge as unknown[] | undefined) ?? [];
  if (!csIn.length && !reviewsIn.length && !knowIn.length) return invalid("cs·reviews·knowledge 가 모두 비었습니다", []);

  const errors: FieldError[] = [];
  const cs: CsRow[] = [];
  const reviews: ReviewRow[] = [];
  const knowledge: KnowledgeRow[] = [];
  csIn.forEach((r, i) => {
    if (!isObj(r)) return errors.push({ index: i, field: "cs", reason: "객체여야 합니다" });
    const row = csRow(r, i, nowIso, errors);
    if (row) cs.push(row);
  });
  reviewsIn.forEach((r, i) => {
    if (!isObj(r)) return errors.push({ index: i, field: "reviews", reason: "객체여야 합니다" });
    const row = reviewRow(r, i, nowIso, errors);
    if (row) reviews.push(row);
  });
  knowIn.forEach((r, i) => {
    if (!isObj(r)) return errors.push({ index: i, field: "knowledge", reason: "객체여야 합니다" });
    const row = knowledgeRow(r, i, nowIso, errors);
    if (row) knowledge.push(row);
  });
  if (errors.length) return invalid(`잘못된 칸 ${errors.length}개 (줄 번호는 0부터)`, errors);
  const k = new Map<string, KnowledgeRow>();
  for (const r of knowledge) k.set(r.key, r);
  return { ok: true, value: { cs: lastById(cs), reviews: lastById(reviews), knowledge: Array.from(k.values()) } };
}

// ── DB 포트 (src/lib/review-cs.ts 가 supabase 로 채운다. 시험은 가짜로) ──

export interface ReviewCsDb {
  /** id 목록의 현재 상태(없는 id 는 빠진다) */
  statusesById(table: InboxTable, ids: string[]): Promise<{ data: { id: string; status: string }[] | null; error: DbError }>;
  /** 새 줄만 넣는다(이미 있으면 그대로 둔다: on conflict do nothing) */
  insertIgnore(table: InboxTable, rows: Row[]): Promise<{ error: DbError }>;
  /**
   * id 하나를 고친다. statusIn 이 있으면 그 상태일 때만. 고친 줄을 돌려준다(0개면 조건이 안 맞음).
   * returning 이 있으면 그 칸들을, 없으면 id 만
   */
  updateIf(table: string, id: string, patch: Row, statusIn: readonly string[] | null, returning?: string): Promise<{ data: Row[] | null; error: DbError }>;
  upsertKnowledge(rows: KnowledgeRow[]): Promise<{ error: DbError }>;
  /** asked_by 가 sinceIso 이후 넣은 물어보기 수 */
  countAsksSince(askedBy: string, sinceIso: string): Promise<{ data: number | null; error: DbError }>;
  insertAsk(row: Row): Promise<{ data: { id: string } | null; error: DbError }>;
  /** 맡길 후보: approved 리뷰 id(쿠팡 제외), 승인 시각이 오래된 것부터 */
  approvedReviewIds(limit: number): Promise<{ data: string[] | null; error: DbError }>;
  /** posting_at 이 beforeIso 보다 이른 posting 리뷰(PC 가 도중에 죽음) */
  stalePostingReviews(beforeIso: string, limit: number): Promise<{ data: Row[] | null; error: DbError }>;
}

export interface Outcome { status: number; body: Row }

const fail = (step: string, error: DbError): Outcome => {
  const why = setupReason(error);
  return why
    ? { status: 503, body: { ok: false, setupNeeded: true, error: why } }
    : { status: 500, body: { ok: false, step, code: error?.code ?? null, error: `${step} 실패` } }; // DB 원문(message)은 내보내지 않는다
};

/** 보호 줄에서 바꿔도 되는 칸(설명 칸). 상태·초안·최종 답·승인자·게시 기록·시각 칸(updated_at·status_at·posting_at)은 뺀다 */
const CS_DESCRIPTIVE = ["created_at", "product_name", "product_no", "question", "last_message", "kind", "seller_url", "batch_at"] as const;
const REVIEW_DESCRIPTIVE = ["created_at", "product_name", "rating", "content"] as const;

function pick(row: Row, keys: readonly string[]): Row {
  const out: Row = {};
  for (const k of keys) out[k] = row[k];
  return out;
}

const ID_CHUNK = 50; // talktalk ext_id 가 주소라 길다. 한 번에 넣는 id 수를 줄여 주소 길이를 넘지 않게
const UPDATE_PARALLEL = 10;

interface MergeCount { inserted: number; updated: number; kept: number }

async function mergeTable(
  db: ReviewCsDb, table: InboxTable, rows: Row[], protectedStatuses: readonly string[], descriptive: readonly string[],
  unprotected: readonly string[],
): Promise<{ count: MergeCount } | { outcome: Outcome }> {
  const count: MergeCount = { inserted: 0, updated: 0, kept: 0 };
  if (!rows.length) return { count };
  const existing = new Map<string, string>();
  for (let i = 0; i < rows.length; i += ID_CHUNK) {
    const ids = rows.slice(i, i + ID_CHUNK).map((r) => r.id as string);
    const { data, error } = await db.statusesById(table, ids);
    if (error) return { outcome: fail(`${table} 조회`, error) };
    for (const d of data ?? []) existing.set(d.id, d.status);
  }
  const fresh = rows.filter((r) => !existing.has(r.id as string));
  if (fresh.length) {
    const { error } = await db.insertIgnore(table, fresh);
    if (error) return { outcome: fail(`${table} 저장`, error) };
    count.inserted = fresh.length;
  }
  // 기존 줄은 줄마다 조건부 갱신이라 왕복이 많다. 줄끼리 의존이 없으니 UPDATE_PARALLEL 개씩 동시에 보낸다(60초 한도)
  const updateOne = async (r: Row): Promise<{ kind: "updated" | "kept" } | { error: DbError }> => {
    const id = r.id as string;
    const cur = existing.get(id) as string;
    if (!protectedStatuses.includes(cur)) {
      // 상태가 그대로면 status_at 은 두고(보관 기한이 매 회차 밀리지 않게), 바뀔 때만 지금으로
      const patch: Row = { ...r };
      if (r.status === cur) delete patch.status_at;
      // 조건부: 읽은 뒤 사람이 승인했으면 0줄이 되고, 그때는 설명 칸만 고친다
      const { data, error } = await db.updateIf(table, id, patch, unprotected);
      if (error) return { error };
      if (data && data.length) return { kind: "updated" };
    }
    const { error } = await db.updateIf(table, id, pick(r, descriptive), null);
    return error ? { error } : { kind: "kept" };
  };
  const olds = rows.filter((r) => existing.has(r.id as string));
  for (let i = 0; i < olds.length; i += UPDATE_PARALLEL) {
    const done = await Promise.all(olds.slice(i, i + UPDATE_PARALLEL).map(updateOne));
    for (const d of done) {
      if ("error" in d) return { outcome: fail(`${table} 갱신`, d.error) };
      count[d.kind]++;
    }
  }
  return { count };
}

const notIn = (all: readonly string[], prot: readonly string[]) => all.filter((s) => !prot.includes(s));

/** ingest 실행: 새 줄은 넣고, 기존 줄은 보호 상태가 아니면 통째로, 보호 상태면 설명 칸만 고친다 */
export async function runIngest(db: ReviewCsDb, v: IngestValue): Promise<Outcome> {
  const cs = await mergeTable(db, CS_TABLE, v.cs as unknown as Row[], CS_PROTECTED, CS_DESCRIPTIVE, notIn(CS_STATUSES, CS_PROTECTED));
  if ("outcome" in cs) return cs.outcome;
  const rv = await mergeTable(db, REVIEW_TABLE, v.reviews as unknown as Row[], REVIEW_PROTECTED, REVIEW_DESCRIPTIVE, notIn(REVIEW_STATUSES, REVIEW_PROTECTED));
  if ("outcome" in rv) return rv.outcome;
  if (v.knowledge.length) {
    const { error } = await db.upsertKnowledge(v.knowledge);
    if (error) return fail(`${KNOWLEDGE_TABLE} 저장`, error);
  }
  return { status: 200, body: { ok: true, cs: cs.count, reviews: rv.count, knowledge: v.knowledge.length } };
}

// ── 화면 동작 ──

export type Action =
  | { type: "review"; id: string; action: "approve"; final: string }
  | { type: "review"; id: string; action: "skip" | "unapprove" }
  | { type: "cs"; id: string; action: "done" | "skip" }
  | { type: "ask"; question: string; product_hint: string | null };

const idOf = (v: unknown): string | null => (typeof v === "string" && v.length >= 3 && v.length <= 800 && !CONTROL_RE.test(v) ? v : null);

/**
 * 화면 동작은 사람만: 팀 로그인 쿠키가 유효해야 한다. 접근 키(x-ppmi-key)만 있는 호출은 403.
 * 미들웨어는 키로도 통과시키므로 라우트가 이 판정을 다시 한다(승인자가 사람이라는 보장)
 */
export function requireHuman(teamCookieValid: boolean): Outcome | null {
  return teamCookieValid ? null : { status: 403, body: { ok: false, error: HUMAN_ONLY_MESSAGE } };
}

/** POST /api/review-cs/action 본문 검사 */
export function validateAction(body: unknown): Validated<Action> {
  if (!isObj(body)) return invalid("본문은 JSON 객체여야 합니다", []);
  const t = body.type;
  if (t === "review") {
    const id = idOf(body.id);
    if (!id) return invalid("id 가 없습니다", []);
    if (body.action === "skip" || body.action === "unapprove") return { ok: true, value: { type: "review", id, action: body.action } };
    if (body.action !== "approve") return invalid("action 은 approve·unapprove·skip", []);
    const final = typeof body.final === "string" ? body.final.trim() : "";
    if (!final) return invalid("답글이 비었습니다", []);
    if (final.length > FINAL_MAX) return invalid(`답글은 ${FINAL_MAX}자 이하`, []);
    return { ok: true, value: { type: "review", id, action: "approve", final } };
  }
  if (t === "cs") {
    const id = idOf(body.id);
    if (!id) return invalid("id 가 없습니다", []);
    if (body.action !== "done" && body.action !== "skip") return invalid("action 은 done 또는 skip", []);
    return { ok: true, value: { type: "cs", id, action: body.action } };
  }
  if (t === "ask") {
    const q = typeof body.question === "string" ? body.question.trim() : "";
    if (q.length < ASK_MIN) return invalid("질문이 비었습니다", []);
    if (q.length > ASK_MAX) return invalid(`질문은 ${ASK_MAX}자 이하`, []);
    const masked = maskContact(q); // 가리면 글자가 조금 늘 수 있어(01012345678 → ***-****-****) 다시 잰다(DB 도 1000자 검사)
    if (masked.length > ASK_MAX) return invalid(`질문은 ${ASK_MAX}자 이하(전화번호를 빼고 다시)`, []);
    const hint = typeof body.product_hint === "string" ? body.product_hint.trim().slice(0, SHORT_MAX) : "";
    return { ok: true, value: { type: "ask", question: masked, product_hint: hint || null } };
  }
  return invalid("type 은 review·cs·ask 중 하나", []);
}

const conflict = (what: string): Outcome => ({ status: 409, body: { ok: false, error: `${what}: 이미 처리됐거나 없는 줄입니다. 새로 고침해 보세요` } });

/**
 * 조건부 갱신이 0줄일 때: 이미 목표 상태면(같은 버튼을 빠르게 두 번 누름) 성공으로, 아니면 409.
 * done = 그 동작의 목표 상태(승인=approved, 취소=pending, 건너뛰기=manual, 처리=done|skip)
 */
async function conflictOrDone(db: ReviewCsDb, table: InboxTable, id: string, done: readonly string[], what: string): Promise<Outcome> {
  const { data, error } = await db.statusesById(table, [id]);
  if (error) return fail(`${table} 조회`, error);
  const cur = data?.[0]?.status;
  if (cur && done.includes(cur)) return { status: 200, body: { ok: true, id, status: cur, already: true } };
  return conflict(what);
}

const REVIEW_ACTION = {
  approve: { from: REVIEW_APPROVABLE, done: ["approved"], label: "승인" }, // posted 는 넣지 않는다(자동 답글 기록을 「승인 성공」으로 보이게 하지 않게)
  unapprove: { from: REVIEW_UNAPPROVABLE, done: ["pending"], label: "승인 취소" },
  skip: { from: REVIEW_SKIPPABLE, done: ["manual"], label: "건너뛰기" },
} as const;

/** 화면 동작 실행. who = 로그인 이름(ppmi_user 쿠키) */
export async function runAction(db: ReviewCsDb, a: Action, who: string, nowMs: number): Promise<Outcome> {
  const nowIso = new Date(nowMs).toISOString();
  if (a.type === "review") {
    const rule = REVIEW_ACTION[a.action];
    const stamp = { status_at: nowIso, updated_at: nowIso };
    const patch: Row =
      a.action === "approve" ? { status: "approved", final: a.final, approved_by: who, source: "human", error: null, ...stamp }
      : a.action === "unapprove" ? { status: "pending", approved_by: null, ...stamp }
      : { status: "manual", approved_by: who, ...stamp };
    const { data, error } = await db.updateIf(REVIEW_TABLE, a.id, patch, rule.from);
    if (error) return fail(`${REVIEW_TABLE} 갱신`, error);
    if (!data || !data.length) return conflictOrDone(db, REVIEW_TABLE, a.id, rule.done, rule.label);
    return { status: 200, body: { ok: true, id: a.id, status: patch.status } };
  }
  if (a.type === "cs") {
    const patch: Row = { status: a.action, handled_by: who, handled_at: nowIso, status_at: nowIso, updated_at: nowIso };
    const { data, error } = await db.updateIf(CS_TABLE, a.id, patch, ["new"]);
    if (error) return fail(`${CS_TABLE} 갱신`, error);
    if (!data || !data.length) return conflictOrDone(db, CS_TABLE, a.id, [a.action], "처리");
    return { status: 200, body: { ok: true, id: a.id, status: a.action } };
  }
  const since = new Date(nowMs - ASK_RATE_WINDOW_MS).toISOString();
  const c = await db.countAsksSince(who, since);
  if (c.error) return fail(`${ASK_TABLE} 조회`, c.error);
  if ((c.data ?? 0) >= ASK_RATE_LIMIT) {
    return { status: 429, body: { ok: false, error: `1분에 ${ASK_RATE_LIMIT}개까지 물어볼 수 있습니다. 잠시 뒤 다시 해 주세요` } };
  }
  const ins = await db.insertAsk({ question: a.question, product_hint: a.product_hint, asked_by: who, asked_at: nowIso, status: "queued" });
  if (ins.error) return fail(`${ASK_TABLE} 저장`, ins.error);
  return { status: 200, body: { ok: true, id: ins.data?.id ?? null, status: "queued" } };
}

// ── PC 일꾼: 맡기 ──

/** 맡긴 리뷰에 돌려주는 칸 */
export const CLAIM_COLS = "id,channel,review_id,product_name,rating,final,approved_by,posting_at";

/**
 * GET /api/review-cs/work 의 리뷰 부분. approved 리뷰를 조건부로 posting 으로 바꾸고(posting_at=지금) 바뀐 줄만 reviews 로 준다.
 * 다른 일꾼이 먼저 맡았거나 사람이 승인을 취소했으면 그 줄은 안 나온다(같은 리뷰에 답글 두 번 방지).
 * 30분 넘게 posting 인 줄은 recheck 로 따로 준다: 다시 달지 말고 판매처에서 답글 유무를 보고 posted·failed·already 로 보고한다
 */
export async function runClaim(db: ReviewCsDb, nowMs: number): Promise<{ ok: true; reviews: Row[]; recheck: Row[] } | { ok: false; outcome: Outcome }> {
  const nowIso = new Date(nowMs).toISOString();
  const ids = await db.approvedReviewIds(CLAIM_LIMIT);
  if (ids.error) return { ok: false, outcome: fail(`${REVIEW_TABLE} 조회`, ids.error) };
  const reviews: Row[] = [];
  for (const id of ids.data ?? []) {
    const { data, error } = await db.updateIf(REVIEW_TABLE, id, { status: "posting", posting_at: nowIso, status_at: nowIso, updated_at: nowIso }, ["approved"], CLAIM_COLS);
    if (error) return { ok: false, outcome: fail(`${REVIEW_TABLE} 맡기`, error) };
    if (data && data.length) reviews.push(data[0]);
  }
  const stale = await db.stalePostingReviews(postingStaleBefore(nowMs), CLAIM_LIMIT);
  if (stale.error) return { ok: false, outcome: fail(`${REVIEW_TABLE} 조회`, stale.error) };
  return { ok: true, reviews, recheck: stale.data ?? [] };
}

// ── PC 일꾼 결과 ──

export type WorkResult =
  | { type: "review"; id: string; status: ReviewWorkStatus; error: string | null }
  | { type: "ask"; id: string; status: "answered" | "failed"; answer: string | null; error: string | null };

/**
 * POST /api/review-cs/work 본문 검사.
 * 모양: { results: [{type:'review', id, status:'posted'|'failed'|'already', error?}, {type:'ask', id, status:'answered'|'failed', answer?, error?}] }
 */
export function validateWork(body: unknown): Validated<WorkResult[]> {
  if (!isObj(body) || !Array.isArray(body.results)) return invalid("results 배열이 필요합니다", []);
  if (!body.results.length) return invalid("results 가 비었습니다", []);
  if (body.results.length > MAX_WORK_RESULTS) return invalid(`results 는 한 번에 ${MAX_WORK_RESULTS}개 이하`, []);
  const errors: FieldError[] = [];
  const out: WorkResult[] = [];
  body.results.forEach((r: unknown, i: number) => {
    const e = (field: string, reason: string) => errors.push({ index: i, field: `results.${field}`, reason });
    if (!isObj(r)) return e("", "객체여야 합니다");
    const id = idOf(r.id);
    if (!id) return e("id", "필수");
    const err = typeof r.error === "string" && r.error.trim() ? r.error.trim().slice(0, 500) : null;
    if (r.type === "review") {
      if (r.status !== "posted" && r.status !== "failed" && r.status !== "already") return e("status", "posted·failed·already");
      if (r.status === "failed" && !err) return e("error", "failed 는 사유 필수");
      out.push({ type: "review", id, status: r.status, error: r.status === "failed" ? err : null });
      return;
    }
    if (r.type === "ask") {
      if (r.status !== "answered" && r.status !== "failed") return e("status", "answered·failed");
      const ans = typeof r.answer === "string" ? r.answer.trim() : "";
      if (r.status === "answered" && !ans) return e("answer", "answered 는 답 필수");
      if (r.status === "failed" && !err) return e("error", "failed 는 사유 필수");
      if (ans.length > ANSWER_MAX) return e("answer", `${ANSWER_MAX}자 이하`);
      out.push({ type: "ask", id, status: r.status, answer: r.status === "answered" ? ans : null, error: r.status === "failed" ? err : null });
      return;
    }
    e("type", "review 또는 ask");
  });
  if (errors.length) return invalid(`잘못된 결과 ${errors.length}개 (번호는 0부터)`, errors);
  return { ok: true, value: out };
}

/** 결과 반영. 줄마다 조건부로 고치고, 조건이 안 맞은 줄은 applied:false 로 돌려준다(전체는 200) */
export async function runWork(db: ReviewCsDb, results: WorkResult[], nowMs: number): Promise<Outcome> {
  const nowIso = new Date(nowMs).toISOString();
  const items: { type: string; id: string; applied: boolean; status?: string; reason?: string }[] = [];
  for (const r of results) {
    if (r.type === "review") {
      const rule = REVIEW_WORK_RULES[r.status];
      const patch: Row = { status: rule.to, status_at: nowIso, updated_at: nowIso };
      if (r.status === "posted") Object.assign(patch, { posted_at: nowIso, error: null });
      if (r.status === "failed") patch.error = r.error;
      if (r.status === "already") patch.error = null;
      const { data, error } = await db.updateIf(REVIEW_TABLE, r.id, patch, rule.from);
      if (error) return fail(`${REVIEW_TABLE} 갱신`, error);
      const applied = !!data && data.length > 0;
      items.push(applied ? { type: r.type, id: r.id, applied, status: rule.to } : { type: r.type, id: r.id, applied, reason: "상태가 맞지 않거나 없는 줄" });
    } else {
      const patch: Row = { status: r.status, answer: r.answer, error: r.error, answered_at: nowIso };
      const { data, error } = await db.updateIf(ASK_TABLE, r.id, patch, ["queued"]);
      if (error) return fail(`${ASK_TABLE} 갱신`, error);
      const applied = !!data && data.length > 0;
      items.push(applied ? { type: r.type, id: r.id, applied, status: r.status } : { type: r.type, id: r.id, applied, reason: "이미 답했거나 없는 질문" });
    }
  }
  return { status: 200, body: { ok: true, applied: items.filter((i) => i.applied).length, items } };
}

// ── 화면용 정렬 ──

/** 승인 대기 리뷰: 사람이 볼 것(pending·failed) 먼저, 그 안에서 별점 낮은 순, 오래된 것 먼저 */
export function sortReviewQueue<T extends { status: string; rating: number; created_at: string | null }>(rows: T[]): T[] {
  const rank = (s: string) => (s === "pending" || s === "failed" ? 0 : s === "approved" || s === "posting" ? 1 : 2);
  return [...rows].sort((a, b) =>
    rank(a.status) - rank(b.status) || a.rating - b.rating || String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")),
  );
}

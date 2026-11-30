// npm test  (= node --test scripts/tests/*.test.mjs)
// 「리뷰/CS」 탭 규칙(src/lib/review-cs-core.ts)을 가짜 DB·합성 문의로 시험한다. 실제 고객 문의는 쓰지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CS_TABLE, REVIEW_TABLE, ASK_TABLE, ASK_RATE_LIMIT, RETENTION_EVERY_MS,
  validateIngest, runIngest, validateAction, runAction, validateWork, runWork,
  retentionCutoffs, shouldRunRetention, kstDayStartIso, maskContact, isSafeSellerUrl, displayName,
  sortReviewQueue, isMissingTable, setupReason, postingStaleBefore, POSTING_STALE_MS, WRONG_KEY_MESSAGE, SETUP_MESSAGE,
} from "../../src/lib/review-cs-core.ts";

const NOW_ISO = "2026-12-01T00:15:00.000Z"; // KST 09:15
const NOW = Date.parse(NOW_ISO);

/** 메모리 가짜 DB. 표마다 id → 줄 */
function fakeDb(seed = {}) {
  const t = { [CS_TABLE]: new Map(), [REVIEW_TABLE]: new Map(), [ASK_TABLE]: new Map(), cs_knowledge: new Map() };
  for (const [name, rows] of Object.entries(seed)) for (const r of rows) t[name].set(r.id ?? r.key, { ...r });
  let askSeq = 0;
  const calls = { statusesById: [] };
  const db = {
    statusesById: async (table, ids) => {
      calls.statusesById.push(ids.length);
      return { data: ids.filter((id) => t[table].has(id)).map((id) => ({ id, status: t[table].get(id).status })), error: null };
    },
    insertIgnore: async (table, rows) => {
      for (const r of rows) if (!t[table].has(r.id)) t[table].set(r.id, { ...r });
      return { error: null };
    },
    updateIf: async (table, id, patch, statusIn) => {
      const cur = t[table].get(id);
      if (!cur || (statusIn && !statusIn.includes(cur.status))) return { data: [], error: null };
      t[table].set(id, { ...cur, ...patch });
      return { data: [{ id }], error: null };
    },
    upsertKnowledge: async (rows) => {
      for (const r of rows) t.cs_knowledge.set(r.key, { ...r });
      return { error: null };
    },
    countAsksSince: async (who, since) => ({
      data: [...t[ASK_TABLE].values()].filter((a) => a.asked_by === who && a.asked_at >= since).length,
      error: null,
    }),
    insertAsk: async (row) => {
      const id = `ask-${++askSeq}`;
      t[ASK_TABLE].set(id, { id, ...row });
      return { data: { id }, error: null };
    },
  };
  return { db, t, calls };
}

const cs = (o = {}) => ({ channel: "ss_qna", ext_id: "1001", question: "유통기한 언제까지인가요?", recommended: "확인 후 답드리겠습니다", kind: "유통기한", seller_url: "https://sell.smartstore.naver.com/#/comment", ...o });
const rv = (o = {}) => ({ channel: "smartstore", review_id: "r1", rating: 2, content: "배송이 늦어요", draft: "불편을 드려 죄송합니다", status: "pending", ...o });

// ── ingest 검사 ──

test("ingest: 정해진 칸만 받고 모르는 칸(주문번호·raw)은 버린다, id 는 channel:ext_id", () => {
  const v = validateIngest({ cs: [cs({ order_no: "2026112512345", raw: { phone: "x" } })] }, NOW_ISO);
  assert.equal(v.ok, true);
  const row = v.value.cs[0];
  assert.equal(row.id, "ss_qna:1001");
  assert.equal("order_no" in row, false);
  assert.equal("raw" in row, false);
  assert.equal(row.status, "new");
  assert.equal(row.batch_at, NOW_ISO);
});

test("ingest: 고객 글의 전화번호·이메일은 한 번 더 가린다, 추천 답의 고객센터 번호는 그대로", () => {
  const v = validateIngest({ cs: [cs({ question: "010-1234-5678 로 연락 주세요 a.b@test.com", recommended: "고객센터 02-123-4567 로 문의 주세요" })] }, NOW_ISO);
  assert.equal(v.ok, true);
  assert.equal(v.value.cs[0].question.includes("1234-5678"), false);
  assert.equal(v.value.cs[0].question.includes("@test.com"), false);
  assert.equal(v.value.cs[0].recommended, "고객센터 02-123-4567 로 문의 주세요");
});

test("ingest: seller_url 은 https 만, 오류에는 줄 번호·칸 이름만(값 없음)", () => {
  const v = validateIngest({ cs: [cs(), cs({ ext_id: "2", seller_url: "javascript:alert(1)" })] }, NOW_ISO);
  assert.equal(v.ok, false);
  assert.deepEqual(v.details, [{ index: 1, field: "cs.seller_url", reason: "https 주소만" }]);
  assert.equal(JSON.stringify(v).includes("javascript"), false);
});

test("ingest: 쿠팡 리뷰는 view_only 만, 3점 이하는 auto_ready 불가, auto_ready 는 초안 필수", () => {
  assert.equal(validateIngest({ reviews: [rv({ channel: "coupang", status: "pending" })] }, NOW_ISO).ok, false);
  assert.equal(validateIngest({ reviews: [rv({ channel: "coupang", status: "view_only" })] }, NOW_ISO).ok, true);
  const low = validateIngest({ reviews: [rv({ rating: 3, status: "auto_ready" })] }, NOW_ISO);
  assert.equal(low.ok, false);
  assert.equal(low.details[0].field, "reviews.status");
  assert.equal(validateIngest({ reviews: [rv({ rating: 5, status: "auto_ready", draft: "" })] }, NOW_ISO).ok, false);
  assert.equal(validateIngest({ reviews: [rv({ rating: 5, status: "auto_ready", draft: "감사합니다" })] }, NOW_ISO).ok, true);
  assert.equal(validateIngest({ reviews: [rv({ rating: 6 })] }, NOW_ISO).ok, false);
  assert.equal(validateIngest({ reviews: [rv({ status: "approved" })] }, NOW_ISO).ok, false); // PC 는 approved 를 못 넣는다
});

test("ingest: 빈 본문·배열 아님·한 요청 상한", () => {
  assert.equal(validateIngest({}, NOW_ISO).ok, false);
  assert.equal(validateIngest({ cs: "x" }, NOW_ISO).ok, false);
  assert.equal(validateIngest({ cs: Array.from({ length: 501 }, (_, i) => cs({ ext_id: String(i) })) }, NOW_ISO).ok, false);
  assert.equal(validateIngest(null, NOW_ISO).ok, false);
});

test("ingest: 같은 id 가 두 번이면 뒤 것만", () => {
  const v = validateIngest({ cs: [cs({ question: "앞" }), cs({ question: "뒤" })] }, NOW_ISO);
  assert.equal(v.value.cs.length, 1);
  assert.equal(v.value.cs[0].question, "뒤");
});

// ── ingest 실행: 상태 보호 ──

test("ingest: done·skip 문의와 approved·posting·posted·manual·failed 리뷰의 상태·최종 답을 덮지 않는다", async () => {
  const { db, t } = fakeDb({
    [CS_TABLE]: [{ id: "ss_qna:1001", status: "done", question: "옛 질문", handled_by: "김" }],
    [REVIEW_TABLE]: [
      { id: "smartstore:a", status: "approved", final: "사람이 고친 답", draft: "옛 초안", rating: 2 },
      { id: "smartstore:b", status: "posting", rating: 2 },
      { id: "smartstore:c", status: "posted", rating: 2 },
      { id: "smartstore:d", status: "manual", rating: 2 },
      { id: "smartstore:e", status: "failed", error: "x", rating: 2 },
      { id: "smartstore:f", status: "pending", draft: "옛 초안", rating: 2 },
    ],
  });
  const v = validateIngest({
    cs: [cs({ question: "새 질문" })],
    reviews: ["a", "b", "c", "d", "e", "f"].map((id) => rv({ review_id: id, draft: "새 초안", content: "새 본문" })),
  }, NOW_ISO);
  assert.equal(v.ok, true);
  const res = await runIngest(db, v.value);
  assert.equal(res.status, 200);
  const c = t[CS_TABLE].get("ss_qna:1001");
  assert.equal(c.status, "done");
  assert.equal(c.handled_by, "김");
  assert.equal(c.question, "새 질문"); // 설명 칸은 갱신
  const a = t[REVIEW_TABLE].get("smartstore:a");
  assert.equal(a.status, "approved");
  assert.equal(a.final, "사람이 고친 답");
  assert.equal(a.draft, "옛 초안");
  assert.equal(a.content, "새 본문");
  for (const id of ["b", "c", "d", "e"]) assert.notEqual(t[REVIEW_TABLE].get(`smartstore:${id}`).status, "pending");
  assert.equal(t[REVIEW_TABLE].get("smartstore:e").error, "x");
  const f = t[REVIEW_TABLE].get("smartstore:f");
  assert.equal(f.draft, "새 초안"); // 보호 아닌 줄은 통째로
  assert.deepEqual(res.body.reviews, { inserted: 0, updated: 1, kept: 5 });
  assert.deepEqual(res.body.cs, { inserted: 0, updated: 0, kept: 1 });
});

test("ingest: 읽은 뒤 사람이 승인하면(경합) 통째 갱신 대신 설명 칸만 고친다", async () => {
  const { db, t } = fakeDb({ [REVIEW_TABLE]: [{ id: "smartstore:r1", status: "pending", rating: 2, draft: "옛" }] });
  const racing = {
    ...db,
    statusesById: async (table, ids) => {
      const r = await db.statusesById(table, ids);
      t[REVIEW_TABLE].set("smartstore:r1", { ...t[REVIEW_TABLE].get("smartstore:r1"), status: "approved", final: "승인 답" });
      return r;
    },
  };
  const v = validateIngest({ reviews: [rv({ draft: "새", status: "pending" })] }, NOW_ISO);
  const res = await runIngest(racing, v.value);
  assert.equal(res.status, 200);
  const row = t[REVIEW_TABLE].get("smartstore:r1");
  assert.equal(row.status, "approved");
  assert.equal(row.final, "승인 답");
  assert.equal(row.draft, "옛");
});

test("ingest: 새 줄은 넣고, 사전 조회는 50개씩 끊는다(톡톡 주소 id 가 길다)", async () => {
  const { db, t, calls } = fakeDb();
  const rows = Array.from({ length: 120 }, (_, i) => cs({ channel: "talktalk", ext_id: `https://talk.naver.com/ct/w${i}` }));
  const v = validateIngest({ cs: rows, knowledge: [{ key: "파미나 N&D 캣", json: { 유통기한: "2027-03-01" } }] }, NOW_ISO);
  const res = await runIngest(db, v.value);
  assert.equal(res.status, 200);
  assert.equal(t[CS_TABLE].size, 120);
  assert.deepEqual(calls.statusesById, [50, 50, 20]);
  assert.equal(t.cs_knowledge.get("파미나 N&D 캣").json.유통기한, "2027-03-01");
});

test("ingest: 표가 없으면 503 setupNeeded", async () => {
  const { db } = fakeDb();
  const missing = { ...db, statusesById: async () => ({ data: null, error: { code: "PGRST205", message: "no table" } }) };
  const v = validateIngest({ cs: [cs()] }, NOW_ISO);
  const res = await runIngest(missing, v.value);
  assert.equal(res.status, 503);
  assert.equal(res.body.setupNeeded, true);
  assert.equal(isMissingTable({ code: "42P01" }), true);
});

// ── 화면 동작 ──

test("action: 승인은 pending·auto_ready·failed 에서만, 그 밖은 409", async () => {
  const { db, t } = fakeDb({
    [REVIEW_TABLE]: [
      { id: "smartstore:p", status: "pending" }, { id: "smartstore:f", status: "failed", error: "e" },
      { id: "smartstore:x", status: "posted" }, { id: "coupang:v", status: "view_only" },
    ],
  });
  const ok = await runAction(db, validateAction({ type: "review", id: "smartstore:p", action: "approve", final: " 죄송합니다 " }).value, "이", NOW);
  assert.equal(ok.status, 200);
  assert.deepEqual([t[REVIEW_TABLE].get("smartstore:p").status, t[REVIEW_TABLE].get("smartstore:p").final, t[REVIEW_TABLE].get("smartstore:p").approved_by], ["approved", "죄송합니다", "이"]);
  const again = await runAction(db, validateAction({ type: "review", id: "smartstore:f", action: "approve", final: "다시" }).value, "이", NOW);
  assert.equal(again.status, 200);
  assert.equal(t[REVIEW_TABLE].get("smartstore:f").error, null);
  for (const id of ["smartstore:x", "coupang:v", "smartstore:none"]) {
    const r = await runAction(db, validateAction({ type: "review", id, action: "approve", final: "답" }).value, "이", NOW);
    assert.equal(r.status, 409, id);
  }
  const skip = await runAction(db, validateAction({ type: "review", id: "coupang:v", action: "skip" }).value, "이", NOW);
  assert.equal(skip.status, 200);
  assert.equal(t[REVIEW_TABLE].get("coupang:v").status, "manual");
});

test("action: 승인 답이 비었거나 2000자 넘으면 거절", () => {
  assert.equal(validateAction({ type: "review", id: "smartstore:p", action: "approve", final: "   " }).ok, false);
  assert.equal(validateAction({ type: "review", id: "smartstore:p", action: "approve", final: "가".repeat(2001) }).ok, false);
  assert.equal(validateAction({ type: "review", id: "smartstore:p", action: "delete" }).ok, false);
  assert.equal(validateAction({ type: "nope" }).ok, false);
});

test("action: 문의 처리함은 new 에서만, 처리자·시각을 남긴다", async () => {
  const { db, t } = fakeDb({ [CS_TABLE]: [{ id: "ss_qna:1", status: "new" }] });
  const r = await runAction(db, validateAction({ type: "cs", id: "ss_qna:1", action: "done" }).value, "박", NOW);
  assert.equal(r.status, 200);
  assert.deepEqual([t[CS_TABLE].get("ss_qna:1").status, t[CS_TABLE].get("ss_qna:1").handled_by, t[CS_TABLE].get("ss_qna:1").handled_at], ["done", "박", NOW_ISO]);
  const twice = await runAction(db, validateAction({ type: "cs", id: "ss_qna:1", action: "skip" }).value, "박", NOW);
  assert.equal(twice.status, 409);
});

test("action: 물어보기는 1~1000자, 같은 사람 1분에 5개까지(6번째 429), 다른 사람은 따로", async () => {
  assert.equal(validateAction({ type: "ask", question: "  " }).ok, false);
  assert.equal(validateAction({ type: "ask", question: "가".repeat(1001) }).ok, false);
  assert.equal(validateAction({ type: "ask", question: "가".repeat(1000) }).ok, true);
  const { db, t } = fakeDb();
  const ask = validateAction({ type: "ask", question: "유통기한?", product_hint: "파미나" }).value;
  for (let i = 0; i < ASK_RATE_LIMIT; i++) assert.equal((await runAction(db, ask, "김", NOW + i * 1000)).status, 200);
  assert.equal((await runAction(db, ask, "김", NOW + 6000)).status, 429);
  assert.equal((await runAction(db, ask, "이", NOW + 6000)).status, 200);
  assert.equal((await runAction(db, ask, "김", NOW + 61_000)).status, 200); // 1분 지나면 다시
  const first = [...t[ASK_TABLE].values()][0];
  assert.deepEqual([first.status, first.asked_by, first.product_hint], ["queued", "김", "파미나"]);
});

test("action: 물어보기 질문의 전화번호도 가린다", () => {
  const v = validateAction({ type: "ask", question: "고객 01012345678 유통기한?" });
  assert.equal(v.value.question.includes("01012345678"), false);
});

// ── PC 결과 ──

test("work: 리뷰 posted 는 approved·posting·auto_ready 에서만, 실패는 사유 필수, 질문 답은 queued 에서만", async () => {
  const { db, t } = fakeDb({
    [REVIEW_TABLE]: [{ id: "smartstore:a", status: "approved" }, { id: "smartstore:m", status: "manual" }, { id: "cafe24:z", status: "auto_ready" }],
    [ASK_TABLE]: [{ id: "ask-1", status: "queued" }, { id: "ask-2", status: "answered", answer: "옛 답" }],
  });
  assert.equal(validateWork({ results: [{ type: "review", id: "smartstore:a", status: "failed" }] }).ok, false);
  assert.equal(validateWork({ results: [{ type: "ask", id: "ask-1", status: "answered", answer: "" }] }).ok, false);
  assert.equal(validateWork({ results: [] }).ok, false);
  const v = validateWork({
    results: [
      { type: "review", id: "smartstore:a", status: "posted" },
      { type: "review", id: "smartstore:m", status: "posted" },
      { type: "review", id: "cafe24:z", status: "failed", error: "답글 이미 있음" },
      { type: "ask", id: "ask-1", status: "answered", answer: "2027-03-01 (11-28 확인)" },
      { type: "ask", id: "ask-2", status: "answered", answer: "덮으면 안 됨" },
    ],
  });
  assert.equal(v.ok, true);
  const res = await runWork(db, v.value, NOW);
  assert.equal(res.status, 200);
  assert.equal(res.body.applied, 3);
  assert.deepEqual(res.body.items.map((i) => i.applied), [true, false, true, true, false]);
  assert.deepEqual([t[REVIEW_TABLE].get("smartstore:a").status, t[REVIEW_TABLE].get("smartstore:a").posted_at], ["posted", NOW_ISO]);
  assert.equal(t[REVIEW_TABLE].get("smartstore:m").status, "manual");
  assert.deepEqual([t[REVIEW_TABLE].get("cafe24:z").status, t[REVIEW_TABLE].get("cafe24:z").error], ["failed", "답글 이미 있음"]);
  assert.deepEqual([t[ASK_TABLE].get("ask-1").status, t[ASK_TABLE].get("ask-1").answered_at], ["answered", NOW_ISO]);
  assert.equal(t[ASK_TABLE].get("ask-2").answer, "옛 답");
});

// ── 보관·시각·표시 ──

test("보관 기한: 문의·물어보기 14일, 리뷰 90일, 정리는 10분에 한 번", () => {
  const c = retentionCutoffs(NOW);
  assert.equal(c[CS_TABLE], "2026-11-17T00:15:00.000Z");
  assert.equal(c[ASK_TABLE], "2026-11-17T00:15:00.000Z");
  assert.equal(c[REVIEW_TABLE], "2026-09-02T00:15:00.000Z");
  assert.equal(shouldRunRetention(null, NOW), true);
  assert.equal(shouldRunRetention(NOW, NOW + RETENTION_EVERY_MS - 1), false);
  assert.equal(shouldRunRetention(NOW, NOW + RETENTION_EVERY_MS), true);
});

test("오늘·어제: KST 기준 어제 0시", () => {
  assert.equal(kstDayStartIso(NOW, -1), "2026-11-29T15:00:00.000Z"); // KST 12-01 09:15 → 어제 11-30 0시
  assert.equal(kstDayStartIso(Date.parse("2026-11-30T16:00:00Z"), 0), "2026-11-30T15:00:00.000Z"); // KST 12-01 01:00
});

test("판매처 주소·이름·가림 도구", () => {
  assert.equal(isSafeSellerUrl("https://wing.coupang.com/x"), true);
  assert.equal(isSafeSellerUrl("http://wing.coupang.com/x"), false);
  assert.equal(isSafeSellerUrl("javascript:alert(1)"), false);
  assert.equal(isSafeSellerUrl("https://user:pw@evil.com"), false);
  assert.equal(displayName(encodeURIComponent("김호")), "김호");
  assert.equal(displayName(undefined), "이름 없음");
  assert.equal(displayName("%E0%A4%A"), "이름 없음");
  assert.equal(maskContact("주문 20261125000123 문의"), "주문 20261125000123 문의");
});

test("승인 대기 정렬: 사람이 볼 것 먼저, 별점 낮은 순", () => {
  const out = sortReviewQueue([
    { id: "a", status: "approved", rating: 1, created_at: "2026-11-01" },
    { id: "b", status: "pending", rating: 3, created_at: "2026-11-01" },
    { id: "c", status: "failed", rating: 1, created_at: "2026-11-02" },
    { id: "d", status: "view_only", rating: 1, created_at: "2026-11-01" },
    { id: "e", status: "pending", rating: 1, created_at: "2026-11-01" },
  ]);
  assert.deepEqual(out.map((r) => r.id), ["e", "c", "b", "a", "d"]);
});

test("설정 필요 사유: 표 없음, anon 키를 관리자 키 자리에 넣음(42501), 그 밖은 null", async () => {
  assert.equal(setupReason({ code: "PGRST205" }), SETUP_MESSAGE);
  assert.equal(setupReason({ code: "42501" }), WRONG_KEY_MESSAGE);
  assert.equal(setupReason({ code: "23505" }), null);
  const { db } = fakeDb();
  const denied = { ...db, updateIf: async () => ({ data: null, error: { code: "42501", message: "permission denied" } }) };
  const r = await runAction(denied, validateAction({ type: "cs", id: "ss_qna:1", action: "done" }).value, "김", NOW);
  assert.equal(r.status, 503);
  assert.equal(r.body.error, WRONG_KEY_MESSAGE);
  const other = { ...db, updateIf: async () => ({ data: null, error: { code: "XX000", message: "secret db text" } }) };
  const r2 = await runAction(other, validateAction({ type: "cs", id: "ss_qna:1", action: "done" }).value, "김", NOW);
  assert.equal(r2.status, 500);
  assert.equal(JSON.stringify(r2.body).includes("secret db text"), false); // DB 원문은 응답에 안 나간다
});

test("posting 에 멈춘 리뷰: 30분 기준 시각, PC 가 posted·failed 로 마무리할 수 있다", async () => {
  assert.equal(POSTING_STALE_MS, 30 * 60 * 1000);
  assert.equal(postingStaleBefore(NOW), "2026-11-30T23:45:00.000Z");
  const { db, t } = fakeDb({ [REVIEW_TABLE]: [{ id: "smartstore:s", status: "posting" }, { id: "smartstore:s2", status: "posting" }] });
  const v = validateWork({ results: [
    { type: "review", id: "smartstore:s", status: "posted" },
    { type: "review", id: "smartstore:s2", status: "failed", error: "다시 확인: 답글 없음" },
  ] });
  const res = await runWork(db, v.value, NOW);
  assert.equal(res.body.applied, 2);
  assert.equal(t[REVIEW_TABLE].get("smartstore:s").status, "posted");
  assert.equal(t[REVIEW_TABLE].get("smartstore:s2").status, "failed");
});

test("물어보기: 가린 뒤 1000자를 넘으면 거절(DB 검사 1000자와 맞춤)", () => {
  const q = "가".repeat(989) + "01012345678"; // 1000자, 가리면 1002자
  assert.equal(q.length, 1000);
  const v = validateAction({ type: "ask", question: q });
  assert.equal(v.ok, false);
});

test("ingest: 기존 줄 갱신은 묶어서 동시에 보내고 결과 수는 같다", async () => {
  const seed = Array.from({ length: 25 }, (_, i) => ({ id: `ss_qna:${i}`, status: i % 5 === 0 ? "done" : "new" }));
  const { db, t } = fakeDb({ [CS_TABLE]: seed });
  let inFlight = 0, peak = 0;
  const slow = {
    ...db,
    updateIf: async (...a) => {
      inFlight++; peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return db.updateIf(...a);
    },
  };
  const v = validateIngest({ cs: Array.from({ length: 25 }, (_, i) => cs({ ext_id: String(i), question: "갱신" })) }, NOW_ISO);
  const res = await runIngest(slow, v.value);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.cs, { inserted: 0, updated: 20, kept: 5 });
  assert.ok(peak > 1 && peak <= 10, `동시 ${peak}`);
  assert.equal(t[CS_TABLE].get("ss_qna:0").status, "done");
  assert.equal(t[CS_TABLE].get("ss_qna:1").question, "갱신");
});

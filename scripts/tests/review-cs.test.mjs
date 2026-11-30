// npm test  (= node --test scripts/tests/*.test.mjs)
// 「리뷰/CS」 탭 규칙(src/lib/review-cs-core.ts)을 가짜 DB·합성 문의로 시험한다. 실제 고객 문의는 쓰지 않는다.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  CS_TABLE, REVIEW_TABLE, ASK_TABLE, ASK_RATE_LIMIT, RETENTION_EVERY_MS,
  validateIngest, runIngest, validateAction, runAction, validateWork, runWork,
  retentionCutoffs, shouldRunRetention, kstDayStartIso, maskContact, isSafeSellerUrl, displayName,
  sortReviewQueue, isMissingTable, setupReason, postingStaleBefore, POSTING_STALE_MS, WRONG_KEY_MESSAGE, SETUP_MESSAGE,
  runClaim, requireHuman, HUMAN_ONLY_MESSAGE, PHONE_MASK, EMAIL_MASK,
} from "../../src/lib/review-cs-core.ts";
import { teamToken, isTeamCookieValid } from "../../src/lib/team-auth.ts";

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
      const next = { ...cur, ...patch };
      t[table].set(id, next);
      return { data: [{ ...next }], error: null };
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
    approvedReviewIds: async (limit) => ({
      data: [...t[REVIEW_TABLE].values()].filter((r) => r.status === "approved" && r.channel !== "coupang").slice(0, limit).map((r) => r.id),
      error: null,
    }),
    stalePostingReviews: async (before, limit) => ({
      data: [...t[REVIEW_TABLE].values()].filter((r) => r.status === "posting" && r.posting_at < before).slice(0, limit).map((r) => ({ ...r })),
      error: null,
    }),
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

test("물어보기: 1000자 꽉 찬 질문도 가린 뒤 1000자 안이라 받는다(자리표시가 원래 번호보다 짧다)", () => {
  const q = "가".repeat(989) + "01012345678";
  assert.equal(q.length, 1000);
  const v = validateAction({ type: "ask", question: q });
  assert.equal(v.ok, true);
  assert.ok(v.value.question.length <= 1000);
  assert.ok(v.value.question.endsWith(PHONE_MASK));
});

test("연락처 가림: 공용 시험 표(scripts/tests/fixtures/mask-cases.json, PC cs_archive.py 와 같은 표)", () => {
  const { cases } = JSON.parse(readFileSync(new URL("./fixtures/mask-cases.json", import.meta.url), "utf8"));
  assert.ok(cases.length >= 8);
  for (const c of cases) {
    const out = maskContact(c.text);
    if (c.expect === "unchanged") {
      assert.equal(out, c.text, c.text);
    } else {
      assert.notEqual(out, c.text, c.text);
      assert.ok(out.includes(PHONE_MASK) || out.includes(EMAIL_MASK), c.text);
      assert.equal(out.includes(c.secret), false, c.text);
    }
  }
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

test("action: 승인은 pending·failed 에서만(auto_ready·posted·쿠팡은 409), 건너뛰기는 쿠팡 보기만도", async () => {
  const { db, t } = fakeDb({
    [REVIEW_TABLE]: [
      { id: "smartstore:p", status: "pending" }, { id: "smartstore:f", status: "failed", error: "e" },
      { id: "smartstore:x", status: "posted", source: "auto" }, { id: "coupang:v", status: "view_only" },
      { id: "smartstore:a", status: "auto_ready" },
    ],
  });
  const ok = await runAction(db, validateAction({ type: "review", id: "smartstore:p", action: "approve", final: " 죄송합니다 " }).value, "이", NOW);
  assert.equal(ok.status, 200);
  const p = t[REVIEW_TABLE].get("smartstore:p");
  assert.deepEqual([p.status, p.final, p.approved_by, p.source, p.status_at], ["approved", "죄송합니다", "이", "human", NOW_ISO]);
  const again = await runAction(db, validateAction({ type: "review", id: "smartstore:f", action: "approve", final: "다시" }).value, "이", NOW);
  assert.equal(again.status, 200);
  assert.equal(t[REVIEW_TABLE].get("smartstore:f").error, null);
  for (const id of ["smartstore:x", "coupang:v", "smartstore:a", "smartstore:none"]) {
    const r = await runAction(db, validateAction({ type: "review", id, action: "approve", final: "답" }).value, "이", NOW);
    assert.equal(r.status, 409, id);
  }
  assert.equal((await runAction(db, validateAction({ type: "review", id: "smartstore:a", action: "skip" }).value, "이", NOW)).status, 409);
  const skip = await runAction(db, validateAction({ type: "review", id: "coupang:v", action: "skip" }).value, "이", NOW);
  assert.equal(skip.status, 200);
  assert.equal(t[REVIEW_TABLE].get("coupang:v").status, "manual");
});

test("action: 자동 답글 기록(posted·auto)은 승인·건너뛰기·취소 다 안 된다", async () => {
  const { db, t } = fakeDb({ [REVIEW_TABLE]: [{ id: "smartstore:auto", status: "posted", source: "auto", final: "감사합니다" }] });
  for (const body of [{ action: "approve", final: "x" }, { action: "skip" }, { action: "unapprove" }]) {
    const r = await runAction(db, validateAction({ type: "review", id: "smartstore:auto", ...body }).value, "이", NOW);
    assert.equal(r.status, 409, body.action);
  }
  assert.equal(t[REVIEW_TABLE].get("smartstore:auto").final, "감사합니다");
});

test("action: 승인 취소는 approved 에서만(PC 가 맡은 뒤 posting 이면 409)", async () => {
  const { db, t } = fakeDb({ [REVIEW_TABLE]: [{ id: "smartstore:a", status: "approved", approved_by: "이", final: "답" }, { id: "smartstore:b", status: "posting" }] });
  const r = await runAction(db, validateAction({ type: "review", id: "smartstore:a", action: "unapprove" }).value, "김", NOW);
  assert.equal(r.status, 200);
  const a = t[REVIEW_TABLE].get("smartstore:a");
  assert.deepEqual([a.status, a.approved_by, a.final], ["pending", null, "답"]);
  assert.equal((await runAction(db, validateAction({ type: "review", id: "smartstore:b", action: "unapprove" }).value, "김", NOW)).status, 409);
});

test("action: 빠른 두 번 클릭은 이미 목표 상태라 두 번째도 200 already", async () => {
  const { db } = fakeDb({ [REVIEW_TABLE]: [{ id: "smartstore:p", status: "pending" }], [CS_TABLE]: [{ id: "ss_qna:1", status: "new" }] });
  const a = validateAction({ type: "review", id: "smartstore:p", action: "approve", final: "답" }).value;
  const [r1, r2] = await Promise.all([runAction(db, a, "이", NOW), runAction(db, a, "이", NOW)]);
  assert.deepEqual([r1.status, r2.status], [200, 200]);
  assert.equal([r1, r2].filter((r) => r.body.already).length, 1);
  const c = validateAction({ type: "cs", id: "ss_qna:1", action: "done" }).value;
  assert.equal((await runAction(db, c, "이", NOW)).status, 200);
  const twice = await runAction(db, c, "이", NOW);
  assert.deepEqual([twice.status, twice.body.already], [200, true]);
  // 다른 동작이 먼저였으면 409 그대로
  assert.equal((await runAction(db, validateAction({ type: "cs", id: "ss_qna:1", action: "skip" }).value, "이", NOW)).status, 409);
});

test("action: 접근 키 단독(팀 쿠키 없음·틀림)은 403, 맞는 팀 쿠키만 통과", async () => {
  process.env.TEAM_PASSWORD = "test-team-pw";
  assert.deepEqual(requireHuman(await isTeamCookieValid(undefined)), { status: 403, body: { ok: false, error: HUMAN_ONLY_MESSAGE } });
  assert.equal(requireHuman(await isTeamCookieValid("forged")).status, 403);
  assert.equal(requireHuman(await isTeamCookieValid(await teamToken("test-team-pw"))), null);
  delete process.env.TEAM_PASSWORD;
});

test("work: posted 는 posting·failed(늦은 성공)에서, failed 는 posting 에서, already 는 posting → manual, 질문은 queued 에서만", async () => {
  const { db, t } = fakeDb({
    [REVIEW_TABLE]: [
      { id: "smartstore:a", status: "approved" }, { id: "smartstore:p", status: "posting" }, { id: "smartstore:late", status: "failed", error: "시간 초과" },
      { id: "smartstore:m", status: "manual" }, { id: "cafe24:z", status: "posting" }, { id: "smartstore:al", status: "posting" },
      { id: "smartstore:auto", status: "auto_ready" },
    ],
    [ASK_TABLE]: [{ id: "ask-1", status: "queued" }, { id: "ask-2", status: "answered", answer: "옛 답" }, { id: "ask-3", status: "queued" }],
  });
  assert.equal(validateWork({ results: [{ type: "review", id: "smartstore:a", status: "failed" }] }).ok, false);
  assert.equal(validateWork({ results: [{ type: "review", id: "smartstore:a", status: "posting" }] }).ok, false); // 맡기는 서버가 한다
  assert.equal(validateWork({ results: [{ type: "ask", id: "ask-1", status: "answered", answer: "" }] }).ok, false);
  assert.equal(validateWork({ results: [{ type: "ask", id: "ask-1", status: "failed" }] }).ok, false);
  assert.equal(validateWork({ results: [] }).ok, false);
  const v = validateWork({
    results: [
      { type: "review", id: "smartstore:a", status: "posted" }, // approved(맡기 전) → 안 됨
      { type: "review", id: "smartstore:p", status: "posted" },
      { type: "review", id: "smartstore:late", status: "posted" }, // 늦게 온 성공
      { type: "review", id: "smartstore:m", status: "posted" },
      { type: "review", id: "cafe24:z", status: "failed", error: "답글 등록 오류" },
      { type: "review", id: "smartstore:al", status: "already" },
      { type: "review", id: "smartstore:auto", status: "posted" }, // auto_ready 는 ingest posted 로만
      { type: "ask", id: "ask-1", status: "answered", answer: "2027-03-01 (11-28 확인)" },
      { type: "ask", id: "ask-2", status: "answered", answer: "덮으면 안 됨" },
      { type: "ask", id: "ask-3", status: "failed", error: "원장에 없는 상품" },
    ],
  });
  assert.equal(v.ok, true);
  const res = await runWork(db, v.value, NOW);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.items.map((i) => i.applied), [false, true, true, false, true, true, false, true, false, true]);
  assert.equal(t[REVIEW_TABLE].get("smartstore:a").status, "approved");
  assert.deepEqual([t[REVIEW_TABLE].get("smartstore:p").status, t[REVIEW_TABLE].get("smartstore:p").posted_at], ["posted", NOW_ISO]);
  assert.deepEqual([t[REVIEW_TABLE].get("smartstore:late").status, t[REVIEW_TABLE].get("smartstore:late").error], ["posted", null]);
  assert.equal(t[REVIEW_TABLE].get("smartstore:m").status, "manual");
  assert.deepEqual([t[REVIEW_TABLE].get("cafe24:z").status, t[REVIEW_TABLE].get("cafe24:z").error], ["failed", "답글 등록 오류"]);
  assert.equal(t[REVIEW_TABLE].get("smartstore:al").status, "manual");
  assert.equal(t[REVIEW_TABLE].get("smartstore:auto").status, "auto_ready");
  assert.deepEqual([t[ASK_TABLE].get("ask-1").status, t[ASK_TABLE].get("ask-1").answered_at], ["answered", NOW_ISO]);
  assert.equal(t[ASK_TABLE].get("ask-2").answer, "옛 답");
  const a3 = t[ASK_TABLE].get("ask-3");
  assert.deepEqual([a3.status, a3.error, a3.answer], ["failed", "원장에 없는 상품", null]);
});

test("맡기: approved 만 posting 으로 바꿔 내주고, 두 일꾼이 동시에 맡아도 한 리뷰는 한쪽에만", async () => {
  const { db, t } = fakeDb({
    [REVIEW_TABLE]: [
      { id: "smartstore:a", channel: "smartstore", status: "approved", final: "답 A" },
      { id: "smartstore:b", channel: "smartstore", status: "approved", final: "답 B" },
      { id: "smartstore:p", channel: "smartstore", status: "pending" },
      { id: "smartstore:old", channel: "smartstore", status: "posting", posting_at: "2026-11-30T23:00:00.000Z" },
      { id: "smartstore:new", channel: "smartstore", status: "posting", posting_at: "2026-12-01T00:00:00.000Z" },
    ],
  });
  const [w1, w2] = await Promise.all([runClaim(db, NOW), runClaim(db, NOW)]);
  const all = [...w1.reviews, ...w2.reviews];
  assert.deepEqual(all.map((r) => r.id).sort(), ["smartstore:a", "smartstore:b"]); // 겹치지 않는다
  assert.deepEqual([t[REVIEW_TABLE].get("smartstore:a").status, t[REVIEW_TABLE].get("smartstore:a").posting_at], ["posting", NOW_ISO]);
  assert.equal(all.find((r) => r.id === "smartstore:a").final, "답 A");
  assert.deepEqual(w1.recheck.map((r) => r.id), ["smartstore:old"]); // 30분 넘은 것만
  assert.equal(t[REVIEW_TABLE].get("smartstore:old").status, "posting"); // 다시 맡지 않는다
  const again = await runClaim(db, NOW + 1000);
  assert.equal(again.reviews.length, 0);
});

test("맡기: 목록을 읽은 뒤 사람이 승인을 취소하면 그 줄은 안 내준다", async () => {
  const { db, t } = fakeDb({ [REVIEW_TABLE]: [{ id: "smartstore:a", channel: "smartstore", status: "approved", final: "답" }] });
  const racing = {
    ...db,
    approvedReviewIds: async (n) => {
      const r = await db.approvedReviewIds(n);
      t[REVIEW_TABLE].set("smartstore:a", { ...t[REVIEW_TABLE].get("smartstore:a"), status: "pending" });
      return r;
    },
  };
  const w = await runClaim(racing, NOW);
  assert.equal(w.reviews.length, 0);
  assert.equal(t[REVIEW_TABLE].get("smartstore:a").status, "pending");
});

test("ingest: posting 중인 리뷰를 깨우지 않는다(상태·posting_at·updated_at·status_at 그대로)", async () => {
  const T0 = "2026-11-30T23:00:00.000Z";
  const before = { id: "smartstore:r1", status: "posting", posting_at: T0, updated_at: T0, status_at: T0, final: "답", rating: 2 };
  const { db, t } = fakeDb({ [REVIEW_TABLE]: [before] });
  await runIngest(db, validateIngest({ reviews: [rv({ status: "pending", content: "새 본문" })] }, NOW_ISO).value);
  const row = t[REVIEW_TABLE].get("smartstore:r1");
  assert.deepEqual([row.status, row.posting_at, row.updated_at, row.status_at, row.final], ["posting", T0, T0, T0, "답"]);
  assert.equal(row.content, "새 본문");
});

test("ingest: 상태가 그대로면 status_at 을 미루지 않는다(보관 기한), 바뀌면 지금으로", async () => {
  const old = "2026-11-20T00:00:00.000Z";
  const { db, t } = fakeDb({ [REVIEW_TABLE]: [{ id: "smartstore:r1", status: "pending", status_at: old }, { id: "smartstore:r2", status: "pending", status_at: old }] });
  const v = validateIngest({ reviews: [rv({ status: "pending" }), rv({ review_id: "r2", rating: 5, status: "auto_ready", draft: "감사합니다" })] }, NOW_ISO);
  await runIngest(db, v.value);
  assert.equal(t[REVIEW_TABLE].get("smartstore:r1").status_at, old);
  assert.equal(t[REVIEW_TABLE].get("smartstore:r2").status_at, NOW_ISO);
});

test("ingest posted(자동 답글 기록): smartstore·4점 이상·final 필수, source auto, 보호 상태가 된다", async () => {
  assert.equal(validateIngest({ reviews: [rv({ rating: 5, status: "posted" })] }, NOW_ISO).ok, false); // final 없음
  assert.equal(validateIngest({ reviews: [rv({ rating: 3, status: "posted", final: "x" })] }, NOW_ISO).ok, false);
  assert.equal(validateIngest({ reviews: [rv({ channel: "cafe24", rating: 5, status: "posted", final: "x" })] }, NOW_ISO).ok, false);
  const v = validateIngest({ reviews: [rv({ review_id: "r9", rating: 5, status: "posted", final: "감사합니다", posted_at: "2026-12-01T00:05:00Z" })] }, NOW_ISO);
  assert.equal(v.ok, true);
  const r9 = v.value.reviews[0];
  assert.deepEqual([r9.source, r9.final, r9.posted_at], ["auto", "감사합니다", "2026-12-01T00:05:00.000Z"]);
  // final 은 posted 일 때만 받는다(pending 에 final 을 보내도 버린다)
  assert.equal("final" in validateIngest({ reviews: [rv({ final: "몰래" })] }, NOW_ISO).value.reviews[0], false);
  const { db, t } = fakeDb({ [REVIEW_TABLE]: [{ id: "smartstore:r9", status: "auto_ready", draft: "감사합니다" }] });
  await runIngest(db, v.value);
  assert.deepEqual([t[REVIEW_TABLE].get("smartstore:r9").status, t[REVIEW_TABLE].get("smartstore:r9").source], ["posted", "auto"]);
  await runIngest(db, validateIngest({ reviews: [rv({ review_id: "r9", rating: 5, status: "auto_ready", draft: "다른" })] }, NOW_ISO).value);
  assert.equal(t[REVIEW_TABLE].get("smartstore:r9").status, "posted"); // 보호
});

test("ingest: knowledge json 이 null 이면 400", () => {
  const v = validateIngest({ knowledge: [{ key: "파미나", json: null }] }, NOW_ISO);
  assert.equal(v.ok, false);
  assert.equal(v.details[0].field, "knowledge.json");
});


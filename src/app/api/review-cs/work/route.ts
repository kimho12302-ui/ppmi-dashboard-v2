// PC 일꾼의 할 일과 결과 (2026-12-01). 규칙은 src/lib/review-cs-core.ts(validateWork·runWork).
//   GET  /api/review-cs/work   → { reviews: 이번에 맡은 리뷰(approved → posting, 서버가 조건부로 바꾼 줄만),
//                                   recheck: 30분 넘게 posting 인 리뷰(다시 달지 말고 판매처 확인용), asks: 대기 중인 물어보기 }
//                                 ★ GET 이 상태를 바꾼다(맡기). 같은 리뷰는 한 번만 나온다. 리뷰를 달 일꾼(아침·16:30 회차)만 부른다
//   GET  /api/review-cs/work?only=asks → 맡기 없이 asks 만(reviews·recheck 는 빈 배열). 5분마다 도는 물어보기 일꾼은 이 길만
//   POST /api/review-cs/work   ← { results: [{type:'review', id, status:'posted'|'failed'|'already', error?},
//                                            {type:'ask', id, status:'answered'|'failed', answer?, error?}] }
//   둘 다 헤더 x-ppmi-key 필수(라우트 안에서 다시 본다). 관리자 키가 없거나 표가 없으면 GET 200 {setupNeeded}, POST 503.
//   조건이 안 맞는 결과(이미 처리됨·없는 id)는 items[].applied=false 로 알려 주고 전체는 200.
import { NextRequest, NextResponse } from "next/server";
import { API_KEY_HEADER, isApiKeyValid } from "@/lib/team-auth";
import { loadWork, reviewCsDb } from "@/lib/review-cs";
import { runWork, validateWork } from "@/lib/review-cs-core";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "private, no-store" };
const WORK_FAIL = "할 일을 불러오지 못했습니다";
const unauthorized = () => NextResponse.json({ ok: false, error: "수집기 접근 키(x-ppmi-key)가 필요합니다" }, { status: 401 });

export async function GET(req: NextRequest) {
  if (!isApiKeyValid(req.headers.get(API_KEY_HEADER))) return unauthorized();
  const ready = reviewCsDb();
  if (!ready.ok) return NextResponse.json({ setupNeeded: true, why: ready.why }, { headers: NO_STORE });
  try {
    const res = await loadWork(ready, Date.now(), req.nextUrl.searchParams.get("only") === "asks");
    if (res.kind === "outcome") {
      const b = res.outcome.body;
      if (b.setupNeeded) return NextResponse.json({ setupNeeded: true, why: b.error }, { headers: NO_STORE });
      console.error("[review-cs work GET]", b.step ?? "", b.code ?? "");
      return NextResponse.json({ error: WORK_FAIL }, { status: 500, headers: NO_STORE });
    }
    if (res.kind === "setup") return NextResponse.json({ setupNeeded: true, why: res.why }, { headers: NO_STORE });
    if (res.kind === "error") {
      console.error("[review-cs work GET]", res.error?.code ?? "", res.error?.message ?? "");
      return NextResponse.json({ error: WORK_FAIL }, { status: 500, headers: NO_STORE });
    }
    return NextResponse.json({ setupNeeded: false, ...res.data }, { headers: NO_STORE });
  } catch (e) {
    console.error("[review-cs work GET]", e instanceof Error ? e.message : String(e));
    return NextResponse.json({ error: WORK_FAIL }, { status: 500, headers: NO_STORE });
  }
}

export async function POST(req: NextRequest) {
  if (!isApiKeyValid(req.headers.get(API_KEY_HEADER))) return unauthorized();
  const ready = reviewCsDb();
  if (!ready.ok) return NextResponse.json({ ok: false, setupNeeded: true, error: ready.why }, { status: 503 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "JSON 파싱 실패" }, { status: 400 });
  }
  const v = validateWork(body);
  if (!v.ok) return NextResponse.json({ ok: false, error: v.error, details: v.details }, { status: 400 });
  try {
    const res = await runWork(ready.db, v.value, Date.now());
    if (res.status === 500) console.error("[review-cs work POST]", res.body.step ?? "", res.body.code ?? "");
    return NextResponse.json(res.body, { status: res.status });
  } catch (e) {
    console.error("[review-cs work POST]", e instanceof Error ? e.message : String(e));
    return NextResponse.json({ ok: false, error: "결과를 저장하지 못했습니다" }, { status: 500 });
  }
}

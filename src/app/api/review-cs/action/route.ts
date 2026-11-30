// 「리뷰/CS」 화면 동작 (2026-12-01). 규칙은 src/lib/review-cs-core.ts(validateAction·runAction).
//   POST /api/review-cs/action
//     {type:'review', id, action:'approve', final}  pending·auto_ready·failed → approved (PC 일꾼이 다음 회차에 단다)
//     {type:'review', id, action:'skip'}            pending·auto_ready·failed·view_only → manual
//     {type:'cs', id, action:'done'|'skip'}         new → done|skip
//     {type:'ask', question, product_hint?}         cs_asks 에 queued 로 넣는다(같은 사람 1분 5개까지)
//   승인자·처리자·질문자 = 로그인 이름(ppmi_user 쿠키). 관리자 키가 없으면 503.
// 캐시를 쓰지 않는 표라(src/app/api/review-cs/route.ts 머리 주석) 쓰기 뒤 태그 무효화도 없다.
import { NextRequest, NextResponse } from "next/server";
import { USER_COOKIE } from "@/lib/team-auth";
import { reviewCsDb } from "@/lib/review-cs";
import { displayName, runAction, validateAction } from "@/lib/review-cs-core";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const ready = reviewCsDb();
  if (!ready.ok) return NextResponse.json({ ok: false, setupNeeded: true, error: ready.why }, { status: 503 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "JSON 파싱 실패" }, { status: 400 });
  }
  const v = validateAction(body);
  if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
  const who = displayName(req.cookies.get(USER_COOKIE)?.value);
  try {
    const res = await runAction(ready.db, v.value, who, Date.now());
    if (res.status === 500) console.error("[review-cs action]", res.body.step ?? "", res.body.code ?? "");
    return NextResponse.json(res.body, { status: res.status });
  } catch (e) {
    console.error("[review-cs action]", e instanceof Error ? e.message : String(e));
    return NextResponse.json({ ok: false, error: "처리하지 못했습니다. 잠시 뒤 다시 해 주세요." }, { status: 500 });
  }
}

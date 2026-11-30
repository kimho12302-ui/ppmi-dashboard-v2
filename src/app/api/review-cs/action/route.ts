// 「리뷰/CS」 화면 동작 (2026-12-01). 규칙은 src/lib/review-cs-core.ts(validateAction·runAction).
//   POST /api/review-cs/action
//     {type:'review', id, action:'approve', final}  pending·auto_ready·failed → approved (PC 일꾼이 다음 회차에 단다)
//     {type:'review', id, action:'skip'}            pending·auto_ready·failed·view_only → manual
//     {type:'cs', id, action:'done'|'skip'}         new → done|skip
//     {type:'ask', question, product_hint?}         cs_asks 에 queued 로 넣는다(같은 사람 1분 5개까지)
//     {type:'review', id, action:'unapprove'}       approved → pending (PC 가 맡기 전만)
//   승인자·처리자·질문자 = 로그인 이름(ppmi_user 쿠키). 관리자 키가 없으면 503.
//   ★ 사람만: 팀 로그인 쿠키(ppmi_team)를 여기서 다시 확인한다. 미들웨어는 x-ppmi-key 로도 통과시키므로 키 단독이면 403.
//   이미 목표 상태면(빠른 두 번 클릭) 409 대신 200 {already:true}.
// 캐시를 쓰지 않는 표라(src/app/api/review-cs/route.ts 머리 주석) 쓰기 뒤 태그 무효화도 없다.
import { NextRequest, NextResponse } from "next/server";
import { TEAM_COOKIE, USER_COOKIE, isTeamCookieValid } from "@/lib/team-auth";
import { reviewCsDb } from "@/lib/review-cs";
import { displayName, requireHuman, runAction, validateAction } from "@/lib/review-cs-core";
import { readJsonBody } from "@/lib/api-body";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = requireHuman(await isTeamCookieValid(req.cookies.get(TEAM_COOKIE)?.value));
  if (denied) return NextResponse.json(denied.body, { status: denied.status });
  const ready = reviewCsDb();
  if (!ready.ok) return NextResponse.json({ ok: false, setupNeeded: true, error: ready.why }, { status: 503 });
  const parsed = await readJsonBody(req, true);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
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

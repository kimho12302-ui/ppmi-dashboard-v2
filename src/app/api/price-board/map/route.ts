// 재고 화면 「가격」 보기: 판매처 상품 ↔ 제품·묶음 수 연결 확정 (2026-12-03). 검사 src/lib/price-board-core.ts validateMapItems.
//   POST /api/price-board/map
//     { items: [ { channel, store, product_id, option_id, product_key, sku_no|null, bundle_qty(1~999, null = 세트), note? } ] }  확인·수정(confirmed=true)
//     { items: [ { channel, store, product_id, option_id, remove: true } ] }  연결 끊기(다시 제안으로 돌아감)
//   한 번에 300개까지(「확신 높은 제안 모두 확인」). 누른 사람 = 로그인 이름(ppmi_user 쿠키).
//   ★ 사람만: 팀 로그인 쿠키를 여기서 다시 본다. 미들웨어는 x-ppmi-key 로도 통과시키므로 키 단독이면 403.
//   그 상품이 가격 스냅샷에 실제로 있어야 하고 sku_no 는 위킵 매칭표에 있어야 한다(아니면 400).
import { NextRequest, NextResponse } from "next/server";
import { TEAM_COOKIE, USER_COOKIE, isTeamCookieValid } from "@/lib/team-auth";
import { displayName, requireHuman } from "@/lib/review-cs-core";
import { readJsonBody } from "@/lib/api-body";
import { validateMapItems } from "@/lib/price-board-core";
import { writeMap } from "@/lib/price-board";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const denied = requireHuman(await isTeamCookieValid(req.cookies.get(TEAM_COOKIE)?.value));
  if (denied) return NextResponse.json(denied.body, { status: denied.status });
  const parsed = await readJsonBody(req, true);
  if (!parsed.ok) return parsed.response;
  const v = validateMapItems(parsed.body);
  if (!v.ok) return NextResponse.json({ ok: false, error: v.error, details: v.details }, { status: 400 });
  try {
    const res = await writeMap(v.value, displayName(req.cookies.get(USER_COOKIE)?.value));
    return NextResponse.json(res.body, { status: res.status });
  } catch (e) {
    console.error("[price-board map]", e instanceof Error ? e.message : String(e));
    return NextResponse.json({ ok: false, error: "저장하지 못했습니다. 잠시 뒤 다시 해 주세요." }, { status: 500 });
  }
}

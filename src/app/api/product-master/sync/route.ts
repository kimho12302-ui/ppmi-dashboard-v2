import { NextRequest, NextResponse } from "next/server";
import { revalidateTagsNow } from "@/lib/api-cache";
import { dailySync } from "@/lib/product-master-flow";
import { PM_KEY_MISSING_MESSAGE, masterDeps, masterFlags } from "@/lib/product-master-server";
import { API_KEY_HEADER, TEAM_COOKIE, isApiKeyValid, isCronBearerValid, isTeamCookieValid } from "@/lib/team-auth";

// 제품 목록 하루 한 번 대조(2026-12-04). Vercel 크론(vercel.json, 매일 UTC 22:10 = KST 07:10)이 부른다.
//   인증: 크론 베어러(CRON_SECRET, src/lib/team-auth.ts CRON_PATHS) · 팀 로그인 · x-ppmi-key 중 하나. 미들웨어를 지난 뒤 여기서 다시 본다.
//   쓰기 꺼짐(1·2단계): 시트 → 표 가져오기. 쓰기 켜짐(3단계): 대조만(표의 시트 상태 칸만 맞춤, 시트에 안 씀)
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const allowed = isCronBearerValid(req.headers.get("authorization")) || isApiKeyValid(req.headers.get(API_KEY_HEADER))
    || (await isTeamCookieValid(req.cookies.get(TEAM_COOKIE)?.value));
  if (!allowed) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const deps = masterDeps();
  if (!deps) return NextResponse.json({ ok: false, setupNeeded: true, error: PM_KEY_MISSING_MESSAGE }, { status: 503 });
  try {
    const res = await dailySync(deps, masterFlags().write);
    if (res.status < 300) await revalidateTagsNow(["product_master"]);
    return NextResponse.json(res.body, { status: res.status, headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("product-master sync error:", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

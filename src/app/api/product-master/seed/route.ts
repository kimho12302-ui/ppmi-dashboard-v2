import { NextRequest, NextResponse } from "next/server";
import { revalidateAfter } from "@/lib/api-cache";
import { collectorKeyDenied, readJsonBody } from "@/lib/api-body";
import { runSeed } from "@/lib/product-master-flow";
import { PM_KEY_MISSING_MESSAGE, masterDeps, pmSetupWhy } from "@/lib/product-master-server";

// 통계 시트 「상품 목록」 → 빈 제품 정본 표 처음 옮기기(2026-12-04, 설계 8절 1단계). x-ppmi-key 만(팀 로그인 쿠키로는 안 됨).
//   POST /api/product-master/seed  {}                → 미리보기: 실행 시점 시트를 읽어 줄 수만 센다(안 넣음)
//   POST /api/product-master/seed  {"preview":false,"expectRows":N} → 넣기. N 은 미리보기 줄 수(다르면 409). 표에 줄이 하나라도 있으면 409(한 번만)
// 응답 {ok, preview, counts:{rows, withCode, adPid, coupangPid, uniqueAdPid, unknownBrand, noName}, errors, warnings, inserted?}
// 시트에는 쓰지 않는다(읽기만).
export const dynamic = "force-dynamic";

async function postImpl(req: NextRequest) {
  const denied = collectorKeyDenied(req, true);
  if (denied) return denied;
  const deps = masterDeps();
  if (!deps) return NextResponse.json({ ok: false, setupNeeded: true, error: PM_KEY_MISSING_MESSAGE }, { status: 503 });
  // 몸통이 비면 미리보기({})
  const text = await req.text();
  let body: unknown = {};
  if (text.trim()) {
    const parsed = await readJsonBody({ json: async () => JSON.parse(text) }, true);
    if (!parsed.ok) return parsed.response;
    body = parsed.body;
  }
  try {
    const pre = await deps.list();
    if (pre.error) {
      const why = pmSetupWhy(pre.error);
      if (why) return NextResponse.json({ ok: false, setupNeeded: true, error: why }, { status: 503 });
    }
    const res = await runSeed(deps, body, "seed");
    return NextResponse.json(res.body, { status: res.status, headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("product-master seed error:", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

export const POST = revalidateAfter(postImpl, ["product_master"]);

import { NextRequest, NextResponse } from "next/server";
import { revalidateAfter } from "@/lib/api-cache";
import { readJsonBody } from "@/lib/api-body";
import { cookies } from "next/headers";
import { registerProduct } from "@/lib/sales-product-register";
import { USER_COOKIE } from "@/lib/team-auth";
import { PM_KEY_MISSING_MESSAGE } from "@/lib/product-master-server";
import { readProductCodes, registerDeps } from "../deps";

// 통계 시트 「상품 목록」 품목코드(2026-11-26). 「자동 판매입력」 카드의 코드 선택 상자가 쓴다.
//   GET  /api/sales-match/products → {ok, items:[{code, name, brand, category, lineup}]}
//        캐시 없이 매번 시트를 읽는다(방금 시트에 넣은 코드를 바로 고를 수 있게).
//        3단계(PRODUCT_MASTER_WRITE=on, 2026-12-04)부터는 시트 대신 제품 정본 표(사용 안 함 줄 뺌). 「새 품목 등록」도 정본 표에 넣고 시트 A~G 되쓰기.
//   POST /api/sales-match/products ← 「새 품목 등록」(2026-12-01) {code, name, category, brand, lineup?, key?, note?, warehouse?, newBrandConfirmed?, dryRun?}
//        「상품 목록」 맨 끝 다음 빈 줄에 A~E 한 줄 쓰고(기존 셀은 안 건드림), key 가 있으면 그 코드로 매칭표 저장(POST /api/sales-match 와 같은 흐름).
//        이미 있는 코드 409 {alreadyExists, existing}, 시트에 없던 브랜드명은 newBrandConfirmed 없으면 409 {newBrand}, 형식이 틀린 코드 400, 시트 쓰기 실패 502(매칭표에도 안 넣음).
//        dryRun:true 면 아무것도 안 쓰고 {wouldWrite:{row, values}} 만 돌려준다.
//        응답 {ok, registered:{row, values}|null, ...매칭 저장 결과(saved, match, patched, originalStale, warnings)}
// 규칙 src/lib/sales-product-register.ts. 인증은 미들웨어(팀 로그인 쿠키 또는 x-ppmi-key).
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const list = await readProductCodes();
    return NextResponse.json(
      { ok: true, items: list.map((p) => ({ code: p.code, name: p.name, brand: p.brand, category: p.category, lineup: p.lineup })) },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    console.error("sales-match products error:", error);
    return NextResponse.json(
      { ok: false, error: "품목코드 목록(상품 목록)을 못 읽었습니다", message: error instanceof Error ? error.message : String(error) },
      { status: 502 },
    );
  }
}

const TAGS = ["sales_match", "sales_item_codes", "sales_entry_runs", "sales_entry_lines", "product_master"] as const;
const postWithRevalidate = revalidateAfter((req) => postImpl(req), [...TAGS]);

async function postImpl(req: NextRequest) {
  const parsed = await readJsonBody(req, true);
  if (!parsed.ok) return parsed.response;
  try {
    let actor: string | null = null;
    try { actor = decodeURIComponent(cookies().get(USER_COOKIE)?.value || "") || null; } catch { actor = null; }
    const deps = registerDeps(actor);
    if (!deps) return NextResponse.json({ ok: false, registered: null, setupNeeded: true, error: PM_KEY_MISSING_MESSAGE }, { status: 503 });
    const res = await registerProduct(deps, parsed.body);
    return NextResponse.json(res.body, { status: res.status, headers: { "cache-control": "no-store" } });
  } catch (error) {
    console.error("sales-match products POST error:", error);
    return NextResponse.json({ ok: false, registered: null, error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}

/** dryRun 은 아무것도 안 쓰므로 캐시를 지우지 않는다 */
export async function POST(req: NextRequest) {
  const peek = await req.clone().json().catch(() => null);
  if (peek && typeof peek === "object" && (peek as { dryRun?: unknown }).dryRun === true) return postImpl(req);
  return postWithRevalidate(req);
}

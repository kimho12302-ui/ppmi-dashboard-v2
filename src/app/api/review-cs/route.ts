// 「리뷰/CS」 탭 화면 조회 (2026-12-01). 설계: 볼트 Work/PPMI/projects/CS-통합응대/대시보드-리뷰CS-설계.md
//   GET /api/review-cs            → 오늘·어제 문의, 승인 대기 리뷰, 최근 자동 게시, 물어보기 최근 20, 상품 참고
//   GET /api/review-cs?part=asks  → 물어보기 최근 20 만(화면이 답을 기다리는 동안 20초마다 부르는 가벼운 길)
//   GET /api/review-cs?part=knowledge&key=…  → 상품 참고 한 건(화면에서 상품을 고를 때만. 목록에는 본문을 싣지 않는다)
// 인증은 미들웨어(팀 로그인 쿠키). 관리자 키(SUPABASE_SERVICE_ROLE_KEY)가 없거나 표가 없으면 200 { setupNeeded: true, why }.
//
// ★ 캐시를 쓰지 않는다(다른 읽기 API 의 cachedGET 관례에서 일부러 벗어남, 2026-12-01).
//   ① PC 일꾼이 대시보드 밖에서 바로 쓰고, 화면은 물어보기 답을 20초마다 기다린다(5분 캐시면 답이 안 바뀐다)
//   ② 이 조회가 보관 기한 지난 줄을 지운다(캐시 적중이면 정리가 안 돈다)
//   ③ 고객 문의(가림본)가 Vercel 데이터 캐시에 남지 않게
import { NextRequest, NextResponse } from "next/server";
import { reviewCsDb, loadAsks, loadKnowledge, loadScreen } from "@/lib/review-cs";
import { isInternalKnowledgeKey } from "@/lib/review-cs-links";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "private, no-store" };
const FAIL_MESSAGE = "리뷰/CS 를 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요.";

const setup = (why: string) => NextResponse.json({ setupNeeded: true, why }, { headers: NO_STORE });
const failed = (where: string, detail: string) => {
  console.error(`[review-cs GET ${where}]`, detail);
  return NextResponse.json({ error: FAIL_MESSAGE }, { status: 500, headers: NO_STORE });
};

export async function GET(req: NextRequest) {
  const ready = reviewCsDb();
  if (!ready.ok) return setup(ready.why);
  try {
    const part = req.nextUrl.searchParams.get("part");
    if (part === "knowledge") {
      const key = req.nextUrl.searchParams.get("key") ?? "";
      if (!key || key.length > 200) return NextResponse.json({ error: "key 가 필요합니다" }, { status: 400, headers: NO_STORE });
      // 내부 줄(밑줄 시작, 재고 화면용 유통기한 원장 등)은 상품 참고가 아니다. 재고 화면은 /api/inventory 로 본다
      if (isInternalKnowledgeKey(key)) return NextResponse.json({ error: "상품 참고가 아닌 내부 항목입니다" }, { status: 404, headers: NO_STORE });
      const res = await loadKnowledge(ready.client, key);
      if (res.kind === "setup") return setup(res.why);
      if (res.kind === "error") return failed("knowledge", `${res.error?.code ?? ""} ${res.error?.message ?? ""}`);
      return NextResponse.json({ setupNeeded: false, item: res.data }, { headers: NO_STORE });
    }
    if (part === "asks") {
      const res = await loadAsks(ready.client);
      if (res.kind === "setup") return setup(res.why);
      if (res.kind === "error") return failed("asks", `${res.error?.code ?? ""} ${res.error?.message ?? ""}`);
      return NextResponse.json({ setupNeeded: false, asks: res.data }, { headers: NO_STORE });
    }
    const res = await loadScreen(ready.client, Date.now());
    if (res.kind === "setup") return setup(res.why);
    if (res.kind === "error") return failed("screen", `${res.error?.code ?? ""} ${res.error?.message ?? ""}`);
    return NextResponse.json({ setupNeeded: false, ...res.data }, { headers: NO_STORE });
  } catch (e) {
    return failed("throw", e instanceof Error ? e.message : String(e));
  }
}

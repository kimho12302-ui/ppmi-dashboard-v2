// 재고 화면 「가격」 보기 읽기 (2026-12-03). 규칙 src/lib/price-board-core.ts, DB 연결 src/lib/price-board.ts.
//   GET /api/price-board?brand=너티|사입|아이언펫|all (기본 all)
//   → { setupNeeded:false, latest, dates{판매처|스토어: 읽은 날}, columns, groups(제품 → 묶음 수 행 → 판매처 칸), unmatched(연결 확인 필요), out_of_scope, catalog }
//   표가 없거나 관리자 키가 없으면 200 { setupNeeded:true, why } (500 으로 죽이지 않는다. 화면이 「SQL 실행 필요」를 띄운다)
// 캐시하지 않는다: 「확인」을 누를 때마다 바로 다시 읽어야 하고, 이 표는 RLS 로 잠긴 보호 표다(리뷰/CS 와 같은 관례).
import { NextRequest, NextResponse } from "next/server";
import { loadBoard } from "@/lib/price-board";
import type { InvBrand } from "@/lib/inventory";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE = { "Cache-Control": "private, no-store" };
const BRAND_PARAM: Record<string, InvBrand | null> = { all: null, "너티": "nutty", "사입": "saip", "아이언펫": "ironpet", nutty: "nutty", saip: "saip", ironpet: "ironpet" };

export async function GET(req: NextRequest) {
  const brandParam = req.nextUrl.searchParams.get("brand") ?? "all";
  if (!(brandParam in BRAND_PARAM)) {
    return NextResponse.json({ error: "brand 는 너티·사입·아이언펫·all" }, { status: 400, headers: NO_STORE });
  }
  const brand = BRAND_PARAM[brandParam];
  try {
    const res = await loadBoard();
    if (res.kind === "setup") return NextResponse.json({ setupNeeded: true, why: res.why }, { headers: NO_STORE });
    const { board } = res;
    const groups = brand ? board.groups.filter((g) => g.brand === brand) : board.groups;
    // 브랜드를 못 정한 상품(tab null)은 브랜드 거르기에서도 남긴다(숨기지 않음)
    const unmatched = brand ? board.unmatched.filter((u) => !u.tab || u.tab.brand === brand) : board.unmatched;
    return NextResponse.json({
      setupNeeded: false, brand: brandParam, latest: res.latest, today: res.today, warnings: res.warnings, dropped: res.dropped, dates: res.dates, columns: board.columns, groups, unmatched,
      out_of_scope: board.out_of_scope, catalog: res.catalog, wekeep: res.wekeep,
    }, { headers: NO_STORE });
  } catch (e) {
    console.error("[price-board GET]", e instanceof Error ? e.message : String(e));
    return NextResponse.json({ error: "가격판을 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요." }, { status: 500, headers: NO_STORE });
  }
}

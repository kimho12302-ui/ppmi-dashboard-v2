import { NextResponse } from "next/server";
import { buildExport } from "@/lib/product-master-core";
import { listMasterRows, pmSetupWhy } from "@/lib/product-master-server";

// 제품 정본 표 → 지금 json(src/lib/product-master.json · marketing-dashboard data/product_master.json)과 같은 모양(2026-12-04).
//   GET /api/product-master/export → {generated_from, by_smartstore_pid, items, skipped}
//   marketing-dashboard 파이썬(sync_product_master.py, 4단계)이 x-ppmi-key 로 받아 파일로 쓴다. 인증은 미들웨어.
// 규칙은 sync_product_master.py 와 같다: 이름 빈 줄·브랜드 못 가르는 줄은 뺀다, 같은 광고 상품번호는 먼저 줄, items 는 시트 행 순.
// 사용 안 함 줄도 넣는다(과거 판매 이름 찾기). 못 읽으면 500/503(받는 쪽은 기존 파일을 그대로 둔다). 빈 표면 503.
export const dynamic = "force-dynamic";

export async function GET() {
  const r = await listMasterRows();
  if (r.error) {
    const why = pmSetupWhy(r.error) ?? (r.error.code === "KEY_MISSING" ? r.error.message ?? null : null);
    return NextResponse.json({ ok: false, error: why ?? `제품 목록 표를 못 읽었습니다: ${r.error.message ?? ""}` }, { status: why ? 503 : 500 });
  }
  if (r.data.length === 0) return NextResponse.json({ ok: false, error: "제품 목록 표가 비어 있습니다(옮기기 전)" }, { status: 503 });
  const ex = buildExport(r.data);
  return NextResponse.json(ex, { headers: { "cache-control": "no-store" } });
}

// PC 일꾼 → 대시보드: 문의·리뷰·상품 참고 묶음 올리기 (2026-12-01). 규칙은 src/lib/review-cs-core.ts(validateIngest·runIngest).
//   POST /api/review-cs/ingest   헤더 x-ppmi-key 필수(미들웨어는 로그인 쿠키로도 통과시키므로 여기서 키를 다시 본다)
//   본문 { cs?: [...], reviews?: [...], knowledge?: [{key, json}] }  정해진 칸만 받고 모르는 칸은 버린다
//   이미 done·skip 인 문의, approved·posting·posted·manual·failed 인 리뷰는 상태·초안·최종 답·시각 칸을 덮지 않는다
//   reviews[].status 'posted' = PC 가 단 4·5점 자동 답글 기록(smartstore·4점 이상·final 필수, source auto 로 저장)
//   저장 뒤 보관 기한 정리도 돈다(화면을 안 열어도 지워지게, 인스턴스당 10분에 한 번)
// 관리자 키가 없거나 표가 없으면 503.
import { NextRequest, NextResponse } from "next/server";
import { cleanupExpired, reviewCsDb } from "@/lib/review-cs";
import { runIngest, validateIngest } from "@/lib/review-cs-core";
import { collectorKeyDenied, readJsonBody } from "@/lib/api-body";
import { revalidateTagsNow } from "@/lib/api-cache";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const denied = collectorKeyDenied(req, true);
  if (denied) return denied;
  const ready = reviewCsDb();
  if (!ready.ok) return NextResponse.json({ ok: false, setupNeeded: true, error: ready.why }, { status: 503 });
  const parsed = await readJsonBody(req, true);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  const v = validateIngest(body, new Date().toISOString());
  if (!v.ok) return NextResponse.json({ ok: false, error: v.error, details: v.details }, { status: 400 });
  try {
    const res = await runIngest(ready.db, v.value);
    if (res.status === 200) await cleanupExpired(ready.client, Date.now());
    // 상품 참고(유통기한 원장 `_expiry_ledger` 포함)를 바꿨으면 재고 화면 캐시(/api/inventory, 태그 cs_knowledge)를 지운다
    if (res.status === 200 && v.value.knowledge.length) await revalidateTagsNow(["cs_knowledge"]);
    if (res.status === 500) console.error("[review-cs ingest]", res.body.step ?? "", res.body.code ?? "");
    return NextResponse.json(res.body, { status: res.status });
  } catch (e) {
    console.error("[review-cs ingest]", e instanceof Error ? e.message : String(e));
    return NextResponse.json({ ok: false, error: "저장하지 못했습니다" }, { status: 500 });
  }
}

// 광고·사입 화면이 쓰는 제품 찾기 표 고르기 (2026-12-04). 순수 모듈(시험이 그대로 부른다).
//   PRODUCT_MASTER_SOURCE=db 면 정본 표, 아니면 빌드에 묶인 json(되돌리기용, 전환 기간 2주).
//   DB 를 못 읽으면 {ok:false}. 빈 표로 계산하지 않는다(사입이 전부 「기타」로 떨어진다).
import { buildExport, lookupsFromExport, type MasterExport, type MasterLookups, type PmRow } from "./product-master-core";

export type MasterSource = "db" | "json";
export type LookupResult = { ok: true; source: MasterSource; lookups: MasterLookups } | { ok: false; source: MasterSource; error: string };

export const MASTER_READ_ERROR = "제품 목록을 못 읽었습니다";

/** 환경변수 → 스위치 둘(서로 독립). WRITE 는 「on」 글자 그대로일 때만 켜진다 */
export function readFlags(env: Record<string, string | undefined>): { source: MasterSource; write: boolean } {
  return {
    source: (env.PRODUCT_MASTER_SOURCE ?? "").trim().toLowerCase() === "db" ? "db" : "json",
    write: (env.PRODUCT_MASTER_WRITE ?? "").trim().toLowerCase() === "on",
  };
}

export async function chooseLookups(
  source: MasterSource,
  json: Pick<MasterExport, "by_smartstore_pid" | "items">,
  readDb: () => Promise<{ data: PmRow[] | null; error: { message?: string } | null }>,
): Promise<LookupResult> {
  if (source === "json") return { ok: true, source, lookups: lookupsFromExport(json) };
  try {
    const r = await readDb();
    if (r.error || !r.data) return { ok: false, source, error: `${MASTER_READ_ERROR}: ${r.error?.message ?? "응답 없음"}` };
    if (r.data.length === 0) return { ok: false, source, error: `${MASTER_READ_ERROR}: 제품 목록 표가 비어 있습니다(옮기기 전)` };
    return { ok: true, source, lookups: lookupsFromExport(buildExport(r.data)) };
  } catch (e) {
    return { ok: false, source, error: `${MASTER_READ_ERROR}: ${e instanceof Error ? e.message : String(e)}` };
  }
}

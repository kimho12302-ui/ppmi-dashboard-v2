// API route 들이 같이 쓰는 요청 경계 도우미 (2026-12-01 중복 정리).
// 「JSON 파싱 실패」 400 과 「수집기 접근 키(x-ppmi-key)가 필요합니다」 401 응답을 route 마다 같은 글자로 적고 있던 것을 모았다.
// 응답 모양은 route 에 따라 두 가지다: withOk=true 면 { ok: false, error }, false 면 { error }. 예전 그대로 고른다.
// 시험: scripts/tests/api-body.test.mjs
import { NextResponse } from "next/server";
import { API_KEY_HEADER, isApiKeyValid } from "./team-auth";

export const JSON_PARSE_ERROR = "JSON 파싱 실패";
export const COLLECTOR_KEY_ERROR = "수집기 접근 키(x-ppmi-key)가 필요합니다";

const errorBody = (error: string, withOk: boolean) => (withOk ? { ok: false, error } : { error });

/** 본문 JSON 읽기. 못 읽으면 400 응답을 돌려준다(호출하는 쪽은 그대로 return) */
export async function readJsonBody<T = unknown>(
  req: { json(): Promise<unknown> }, withOk: boolean,
): Promise<{ ok: true; body: T } | { ok: false; response: NextResponse }> {
  try {
    return { ok: true, body: (await req.json()) as T };
  } catch {
    return { ok: false, response: NextResponse.json(errorBody(JSON_PARSE_ERROR, withOk), { status: 400 }) };
  }
}

/** 수집기 접근 키(x-ppmi-key) 확인. 맞으면 null, 아니면 401 응답 */
export function collectorKeyDenied(req: { headers: { get(name: string): string | null } }, withOk: boolean): NextResponse | null {
  if (isApiKeyValid(req.headers.get(API_KEY_HEADER))) return null;
  return NextResponse.json(errorBody(COLLECTOR_KEY_ERROR, withOk), { status: 401 });
}

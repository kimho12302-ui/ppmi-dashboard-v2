// 스크립트 공용: DB 키 고르기와 REST 헤더 (2026-12-31, 익명 키 노출 대응).
// 서버 전용 키(SUPABASE_SERVICE_ROLE_KEY)를 먼저 쓴다. 익명 키는 익명 권한을 회수하기 전까지만 두는 예비다.
export function supabaseKey(env) {
  return env.SUPABASE_SERVICE_ROLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
}

/** 옛 키(JWT)는 Authorization 도 필요하다. 새 키(sb_secret_…)는 JWT 가 아니라 apikey 헤더에만 넣는다 */
export function supabaseHeaders(key) {
  return key.startsWith("eyJ") ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
}

// 대시보드 기본 DB 연결. 서버(라우트·서버 lib)에서만 쓴다.
//
// 2026-12-31: 익명 키가 공개 저장소에 노출돼 서버 전용 키(SUPABASE_SERVICE_ROLE_KEY)로 바꿨다.
//   'server-only' 는 이 파일이 화면 코드에 import 되면 빌드를 실패시킨다.
//   익명 키는 익명 권한을 회수하기 전까지만 두는 예비다. 회수가 끝나면 아래 예비 경로와 환경변수를 같이 지운다.
// ★ 이 연결은 RLS 를 우회한다. 요청에서 받은 표 이름을 그대로 넣지 말 것(src/app/api/raw/route.ts 처럼 허용 목록을 거친다).
import "server-only";
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serverKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const key = serverKey || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!url) throw new Error("NEXT_PUBLIC_SUPABASE_URL not configured");
if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");
if (!serverKey) console.warn("SUPABASE_SERVICE_ROLE_KEY 가 없어 익명 키로 연결합니다. 익명 권한을 회수하면 조회와 입력이 멈춥니다");

export const supabase = createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: {
    fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }),
  },
});

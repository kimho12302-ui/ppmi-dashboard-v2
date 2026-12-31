/** 로그인 뒤 돌아갈 주소. 이 사이트 안 경로만 받고 나머지는 첫 화면으로 보낸다.
 *  브라우저는 「\\」를 「/」로 읽고 탭·줄바꿈을 지우므로 「/\\evil.com」도 밖으로 나간다. 그래서 브라우저와 같은 방식으로 풀어 본 뒤 견준다. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/")) return "/";
  const base = "https://dashboard.invalid";
  try {
    const u = new URL(next, base);
    // 경로가 「//」로 시작하면 다시 주소로 쓸 때 밖으로 나간다(예: 「/.//evil.com」)
    return u.origin === base && !u.pathname.startsWith("//") ? u.pathname + u.search + u.hash : "/";
  } catch {
    return "/";
  }
}

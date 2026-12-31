// npm test. 로그인 뒤 돌아갈 주소(src/lib/safe-next.ts)
import { test } from "node:test";
import assert from "node:assert/strict";
import { safeNext } from "../../src/lib/safe-next.ts";

test("사이트 안 경로는 그대로", () => {
  for (const ok of ["/", "/ads", "/brand/balancelab?preset=30d&from=2026-12-01", "/settings?tab=upload#x"]) assert.equal(safeNext(ok), ok);
});

test("밖으로 나가는 주소는 첫 화면", () => {
  for (const bad of [null, undefined, "", "ads", "//evil.com", "/\\evil.com", "/\t/evil.com", "/\n\\evil.com", "\\\\evil.com", "https://evil.com", "javascript:alert(1)", "/.//evil.com", "/a/..//evil.com", "//["]) {
    assert.equal(safeNext(bad), "/", JSON.stringify(bad));
  }
});

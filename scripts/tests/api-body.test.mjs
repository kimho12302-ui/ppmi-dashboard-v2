// npm test. route 들의 「JSON 파싱 실패」 400·「수집기 접근 키」 401 사본을 src/lib/api-body.ts 로 모은 것(2026-12-01)이 예전과 같은 응답인지.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readJsonBody, collectorKeyDenied } from "../../src/lib/api-body.ts";

const reqWith = (json, key) => ({ json, headers: { get: (n) => (n === "x-ppmi-key" ? key : null) } });

test("readJsonBody: 읽히면 본문, 못 읽으면 예전과 같은 400 두 모양", async () => {
  const good = await readJsonBody(reqWith(async () => ({ a: 1 })), true);
  assert.deepEqual(good, { ok: true, body: { a: 1 } });
  const bad = () => reqWith(async () => { throw new SyntaxError("x"); });
  const withOk = await readJsonBody(bad(), true);
  assert.equal(withOk.ok, false);
  assert.equal(withOk.response.status, 400);
  assert.deepEqual(await withOk.response.json(), { ok: false, error: "JSON 파싱 실패" });
  const plain = await readJsonBody(bad(), false);
  assert.equal(plain.response.status, 400);
  assert.deepEqual(await plain.response.json(), { error: "JSON 파싱 실패" });
});

test("collectorKeyDenied: 키가 맞으면 null, 아니면 예전과 같은 401 두 모양", async () => {
  const prev = process.env.PPMI_API_KEY;
  process.env.PPMI_API_KEY = "secret-key";
  try {
    assert.equal(collectorKeyDenied(reqWith(null, "secret-key"), true), null);
    for (const key of [null, "", "wrong"]) {
      const r1 = collectorKeyDenied(reqWith(null, key), true);
      assert.equal(r1.status, 401);
      assert.deepEqual(await r1.json(), { ok: false, error: "수집기 접근 키(x-ppmi-key)가 필요합니다" });
      const r2 = collectorKeyDenied(reqWith(null, key), false);
      assert.deepEqual(await r2.json(), { error: "수집기 접근 키(x-ppmi-key)가 필요합니다" });
    }
  } finally {
    if (prev === undefined) delete process.env.PPMI_API_KEY; else process.env.PPMI_API_KEY = prev;
  }
});

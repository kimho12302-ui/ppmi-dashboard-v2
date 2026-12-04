import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { revalidateAfter, revalidateTagsNow } from "@/lib/api-cache";
import { readJsonBody } from "@/lib/api-body";
import { USER_COOKIE } from "@/lib/team-auth";
import { applyStateFixes, importFromSheet, loadWithCompare, runAction } from "@/lib/product-master-flow";
import {
  PM_KEY_MISSING_MESSAGE, isMockMode, loadWekeepLinker, masterDeps, masterFlags, pmSetupWhy, readLog, salesCountOf,
} from "@/lib/product-master-server";

// 제품 정본 표(설정 「제품 목록」 탭, 2026-12-04). 규칙 src/lib/product-master-core.ts · flow.ts, 표 docs/sql/2026-12-04-product-master.sql.
//   GET  /api/product-master          → {ok, rows, compare:{same, conflicts, pending, sheetOnly}|null, sheetError, wekeep:{id:{state,skus}}, flags, autoImport}
//        쓰기 꺼짐이면 열 때 시트에서 바뀐 줄을 자동으로 가져온다(autoImport = 그 결과)
//   GET  /api/product-master?log=<id> → {ok, log:[...]} 그 줄의 바뀐 이력
//   POST /api/product-master          ← {action, ...}
//        import  : 「시트에서 다시 가져오기」. 쓰기 꺼짐(1·2단계)이면 시트 → DB 줄 단위로 덮기, 켜짐(3단계)이면 시트에만 있는 줄만 넣기
//        add · update · active · retry · resolve : PRODUCT_MASTER_WRITE=on 일 때만(아니면 403)
// 인증은 미들웨어(팀 로그인 쿠키 또는 x-ppmi-key). 관리자 키가 없으면 503 「설정 필요」.
export const dynamic = "force-dynamic";
const NO_STORE = { "cache-control": "no-store" };

const actorOf = (): string | null => {
  try {
    return decodeURIComponent(cookies().get(USER_COOKIE)?.value || "") || null;
  } catch {
    return null;
  }
};

const setupNeeded = (error: string) => NextResponse.json({ ok: false, setupNeeded: true, error }, { status: 503, headers: NO_STORE });

export async function GET(req: NextRequest) {
  const deps = masterDeps();
  if (!deps) return setupNeeded(PM_KEY_MISSING_MESSAGE);
  const flags = masterFlags();
  const logId = req.nextUrl.searchParams.get("log");
  try {
    if (logId) {
      const id = Number(logId);
      if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ ok: false, error: "log 는 줄 번호(id)여야 합니다" }, { status: 400, headers: NO_STORE });
      const log = await readLog(id);
      if (log.error) return NextResponse.json({ ok: false, error: log.error }, { status: 500, headers: NO_STORE });
      return NextResponse.json({ ok: true, log: log.data }, { headers: NO_STORE });
    }
    let res = await loadWithCompare(deps);
    // 쓰기 꺼짐(1·2단계, 시트가 정본): 화면을 열 때 시트에서 바뀐 줄·시트에만 있는 줄을 바로 가져온다(시트에는 안 씀)
    let autoImport: Record<string, unknown> | null = null;
    const c0 = !res.error ? res.data.compare : null;
    if (!flags.write && c0 && c0.conflicts.length + c0.sheetOnly.length > 0) {
      const imp = await importFromSheet(deps, actorOf() ?? "화면 열기", false);
      autoImport = { status: imp.status, ...imp.body };
      if (imp.status < 300) await revalidateTagsNow(["product_master"]);
      res = await loadWithCompare(deps);
    }
    if (res.error) {
      const why = pmSetupWhy(res.error);
      if (why) return setupNeeded(why);
      return NextResponse.json({ ok: false, error: `제품 목록 표를 못 읽었습니다: ${res.error.message ?? ""}` }, { status: 500, headers: NO_STORE });
    }
    const { rows, compare, sheetError } = res.data;
    // 3단계(DB 가 정본)에서만 대조 결과로 DB 의 시트 상태 칸을 맞춘다(시트에는 안 쓴다).
    // 맞춘 뒤 다시 읽어 새 updated_at 을 내려준다(옛 값을 주면 화면에서 바로 고칠 때 「그새 다른 사람이 고침」이 뜬다)
    let shown = rows;
    let fixWarnings: string[] = [];
    if (flags.write && compare && compare.stateFixes.length) {
      fixWarnings = await applyStateFixes(deps, compare);
      const again = await deps.list();
      if (!again.error) shown = again.data;
      else fixWarnings.push(`시트 상태를 맞춘 뒤 다시 읽기 실패: ${again.error.message ?? ""}. 「새로 읽기」를 누르세요`);
    }
    const linker = await loadWekeepLinker();
    const wekeep = linker.link ? Object.fromEntries(shown.map((r) => [r.id, linker.link!(r)])) : null;
    return NextResponse.json({
      ok: true,
      seeded: rows.length > 0,
      rows: shown,
      compare: compare ? { same: compare.same, conflicts: compare.conflicts, pending: compare.pending, sheetOnly: compare.sheetOnly } : null,
      sheetError,
      wekeep,
      wekeepError: linker.error,
      flags: { ...flags, mock: isMockMode() },
      warnings: fixWarnings,
      autoImport,
    }, { headers: NO_STORE });
  } catch (error) {
    console.error("product-master GET error:", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, { status: 500, headers: NO_STORE });
  }
}

async function postImpl(req: NextRequest) {
  const deps = masterDeps();
  if (!deps) return setupNeeded(PM_KEY_MISSING_MESSAGE);
  const parsed = await readJsonBody(req, true);
  if (!parsed.ok) return parsed.response;
  try {
    const res = await runAction(deps, parsed.body, actorOf(), masterFlags().write, salesCountOf);
    return NextResponse.json(res.body, { status: res.status, headers: NO_STORE });
  } catch (error) {
    console.error("product-master POST error:", error);
    return NextResponse.json({ ok: false, error: error instanceof Error ? error.message : String(error) }, { status: 500, headers: NO_STORE });
  }
}

// 저장이 성공하면 광고·사입 화면 캐시(제품 찾기 표)를 지운다
export const POST = revalidateAfter(postImpl, ["product_master"]);

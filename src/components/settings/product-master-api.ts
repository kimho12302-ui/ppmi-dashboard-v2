// 설정 「제품 목록」 탭이 쓰는 응답 모양과 요청(2026-12-04). API: GET·POST /api/product-master.
import type { PmLogEntry, PmRow, Row7, SheetConflict, WekeepLink } from "@/lib/product-master-core";

export interface PmFlags { source: "db" | "json"; write: boolean; mock: boolean }
export interface PmCompareView {
  same: number;
  conflicts: SheetConflict[];
  pending: { id: number; row: number; reason: "db_changed" | "sheet_blank" }[];
  sheetOnly: { row: number; values: Row7 }[];
}
export type PmResponse =
  | { ok: false; setupNeeded?: boolean; error: string }
  | {
      ok: true;
      seeded: boolean;
      rows: PmRow[];
      compare: PmCompareView | null;
      sheetError: string | null;
      wekeep: Record<string, WekeepLink> | null;
      wekeepError: string | null;
      flags: PmFlags;
      warnings: string[];
      /** 쓰기 꺼짐일 때 화면을 열며 시트에서 가져온 결과 */
      autoImport: Record<string, unknown> | null;
    };
export type PmLogRow = PmLogEntry & { id: number; at: string };

export interface ActionResult { ok: boolean; status: number; body: Record<string, unknown> }

export async function postAction(body: Record<string, unknown>): Promise<ActionResult> {
  try {
    const r = await fetch("/api/product-master", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: r.ok && j.ok === true, status: r.status, body: j };
  } catch (e) {
    return { ok: false, status: 0, body: { error: e instanceof Error ? e.message : String(e) } };
  }
}

/** 응답의 오류 글과 경고를 한 줄로 */
export function resultText(r: ActionResult, okText: string): string {
  const warnings = Array.isArray(r.body.warnings) ? (r.body.warnings as string[]) : [];
  if (!r.ok) return [String(r.body.error ?? `HTTP ${r.status}`), ...warnings].join(" · ");
  return [okText, ...warnings].join(" · ");
}

export const TONE = {
  ok: { background: "var(--sig-ok-surface)", color: "var(--sig-ok)", borderColor: "var(--sig-ok-border)" },
  warn: { background: "var(--sig-warn-surface)", color: "var(--sig-warn)", borderColor: "var(--sig-warn-border)" },
  danger: { background: "var(--sig-danger-surface)", color: "var(--sig-danger)", borderColor: "var(--sig-danger-border)" },
  idle: { background: "var(--sig-idle-surface)", color: "var(--sig-idle)", borderColor: "var(--sig-idle-border)" },
  info: { background: "var(--sig-info-surface)", color: "var(--sig-info)", borderColor: "var(--sig-info-border)" },
} as const;

export const inputCls = "w-full text-xs px-2 py-1 rounded border border-border bg-background focus:outline-none focus:ring-2 focus:ring-primary/40";
export const btnPrimary = "min-h-8 px-2.5 rounded text-xs font-medium bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed";
export const btnGhost = "min-h-8 px-2.5 rounded text-xs font-medium border border-border hover:bg-muted/60 disabled:opacity-40 disabled:cursor-not-allowed";
/** 알림 안 오른쪽 테두리형 단추(알림 색을 따른다) */
export const btnOutline = "min-h-8 px-2.5 rounded text-xs font-medium border border-current bg-transparent hover:bg-background/40 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap";
export const alertCls = "rounded border px-3 py-2 text-xs";

// 제품 정본 표 ↔ 통계 시트 「상품 목록」 읽기·쓰기 (2026-12-04). 구글 클라이언트는 밖에서 받는다(시험은 가짜 클라이언트).
// ★ 쓰는 길은 writeRow 하나: 4~1000행 정수, A~G 일곱 칸, values.update RAW. append·batchUpdate·clear·행 삽입/삭제는 여기 없다.
//   H 이후·M·N 열·1~3행은 범위 검사(sheetWriteRange)로 막힌다.
import { SHEET_GRID_RANGE, assertSheetValues, sheetReadRange, sheetWriteRange } from "./product-master-core";
import type { SheetGrid } from "./product-master-flow";

/** googleapis sheets 클라이언트에서 쓰는 부분만 */
export interface SheetsLike {
  spreadsheets: {
    values: {
      get(p: { spreadsheetId: string; range: string }): Promise<{ data: { values?: unknown[][] | null } }>;
      update(p: { spreadsheetId: string; range: string; valueInputOption: "RAW"; requestBody: { values: (string | number)[][] } }): Promise<unknown>;
    };
    get(p: { spreadsheetId: string; fields: string }): Promise<{ data: { sheets?: { properties?: { sheetId?: number | null; title?: string | null; gridProperties?: { rowCount?: number | null } | null } | null }[] | null } }>;
  };
}

/**
 * F(쿠팡)·G(광고) 상품번호가 숫자만이면 숫자로 보낸다. 지금 시트 칸이 숫자 형식이라 글자로 쓰면 칸 형식이 바뀐다.
 * 안전한 정수(15자리 이하)만. 나머지 칸(A~E)은 글자 그대로(품목코드 앞의 0 등이 사라지지 않게)
 */
export function toSheetCells(values: readonly string[]): (string | number)[] {
  return values.map((v, i) => (i >= 5 && /^\d{1,15}$/.test(v) && Number.isSafeInteger(Number(v)) ? Number(v) : v));
}

const asStrings = (rows: unknown[][] | null | undefined): string[][] => (rows ?? []).map((r) => (r ?? []).map((c) => String(c ?? "")));

export interface SheetIo {
  readSheet(): Promise<SheetGrid>;
  readRow(row: number): Promise<string[]>;
  writeRow(row: number, values: readonly string[]): Promise<void>;
}

/**
 * read = 읽기 전용 클라이언트, write = 쓰기 클라이언트를 만드는 함수(쓸 때만 부른다).
 * tabGid·tabTitle 로 탭이 「상품 목록」인지 확인한 뒤에만 쓴다.
 */
export function makeSheetIo(spreadsheetId: string, tabGid: number, read: () => SheetsLike, write: () => SheetsLike): SheetIo {
  const checkTab = async (client: SheetsLike): Promise<number> => {
    const meta = await client.spreadsheets.get({ spreadsheetId, fields: "sheets(properties(sheetId,title,gridProperties(rowCount)))" });
    const tab = (meta.data.sheets ?? []).find((s) => s.properties?.sheetId === tabGid);
    const rowCount = tab?.properties?.gridProperties?.rowCount;
    if (!tab || typeof rowCount !== "number") throw new Error(`「상품 목록」 탭(gid ${tabGid})을 찾지 못했습니다`);
    if (tab.properties?.title !== "상품 목록") throw new Error(`gid ${tabGid} 탭 이름이 「${tab.properties?.title}」입니다. 「상품 목록」이 아니라 쓰지 않습니다`);
    return rowCount;
  };
  return {
    async readSheet() {
      const client = read();
      const [values, rowCount] = await Promise.all([
        client.spreadsheets.values.get({ spreadsheetId, range: SHEET_GRID_RANGE }),
        checkTab(client),
      ]);
      return { rows: asStrings(values.data.values), gridRowCount: rowCount };
    },
    async readRow(row: number) {
      const res = await read().spreadsheets.values.get({ spreadsheetId, range: sheetReadRange(row) });
      return asStrings(res.data.values)[0] ?? [];
    },
    async writeRow(row: number, values: readonly string[]) {
      const range = sheetWriteRange(row);
      const vals = assertSheetValues(values);
      const client = write();
      const rowCount = await checkTab(client);
      if (row > rowCount) throw new Error(`${row}행이 탭 끝(${rowCount}행) 밖입니다. 행을 늘리는 요청은 보내지 않습니다`);
      await client.spreadsheets.values.update({ spreadsheetId, range, valueInputOption: "RAW", requestBody: { values: [toSheetCells(vals)] } });
    },
  };
}

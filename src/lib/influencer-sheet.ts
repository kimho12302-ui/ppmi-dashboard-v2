// 공구 셀러 발굴: 대시보드 쪽 시트 읽기·쓰기. 정본은 협찬 리스트 시트다(2026-10-14 김호 결정).
// 대시보드는 이미 모은 후보를 읽고 상태만 바꾼다. 인스타 자동 수집과 제안 DM 은 2026-12-31 뺐다.
// 시트 구조는 influencer-schema.json 하나에 있고 PC 스크립트와 같이 쓴다. 열은 이름으로 찾는다.
//
// ★ 기존 탭(제안 리스트 등)은 건드리지 않는다. 거기엔 이름·연락처·주소가 있다.

import { google } from "googleapis";
import schema from "./influencer-schema.json";
import { kstIso } from "./date";

export const SHEET_ID = schema.sheetId;
export const SHEET_URL = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`;
export const STATUSES = schema.candidates.statuses;

export type Row = Record<string, string>;

function sheets() {
  const saKey = process.env.GOOGLE_SA_KEY;
  if (!saKey) throw new Error("GOOGLE_SA_KEY not set");
  // 로컬 .env.local 은 private_key 의 \n 이 실제 줄바꿈으로 풀려 들어와 JSON 이 깨진다. 둘 다 받는다
  let credentials;
  try { credentials = JSON.parse(saKey); } catch { credentials = JSON.parse(saKey.replace(/\r?\n/g, "\\n")); }
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return google.sheets({ version: "v4", auth });
}

const q = (tab: string) => `'${tab}'`;
// DM 열이 붙으면 Z 를 넘는다(AA, AB …)
const col = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
const kstStamp = () => kstIso(Date.now()).slice(0, 16).replace("T", " ");

/** 탭이 없으면 만들고, 머리글에 빠진 열(예: 나중에 생긴 DM 열)은 맨 오른쪽에 붙인다 */
async function ensureTab(tab: string, header: string[], seedRows: string[][] = []) {
  const s = sheets();
  const meta = await s.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: "sheets.properties.title" });
  if ((meta.data.sheets || []).some((x) => x.properties?.title === tab)) {
    const r = await s.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${q(tab)}!1:1` });
    const cur = ((r.data.values || [[]])[0] || []) as string[];
    const missing = header.filter((h) => !cur.includes(h));
    if (missing.length) await s.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${q(tab)}!A1`, valueInputOption: "RAW", requestBody: { values: [[...cur, ...missing]] } });
    return;
  }
  await s.spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: { requests: [{ addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1 } } } }] },
  });
  await s.spreadsheets.values.update({ spreadsheetId: SHEET_ID, range: `${q(tab)}!A1`, valueInputOption: "RAW", requestBody: { values: [header, ...seedRows] } });
}

/** 후보 탭을 읽는다. 탭이 없으면 빈 것으로 본다 */
export async function readBoard() {
  const s = sheets();
  const tab = schema.candidates.tab;
  const meta = await s.spreadsheets.get({ spreadsheetId: SHEET_ID, fields: "sheets.properties.title" });
  if (!(meta.data.sheets || []).some((x) => x.properties?.title === tab)) return { candidates: [] as Row[] };
  const r = await s.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${q(tab)}!A1:AZ` });
  const [header = [], ...rows] = (r.data.values || []) as string[][];
  return { candidates: rows.map((row): Row => Object.fromEntries(header.map((h, i) => [h, row[i] ?? ""]))).filter((x) => x["핸들"]) };
}

/** 후보 행을 핸들로 찾는다(시트에서 정렬해도 안전하게). 머리글에 빠진 열은 먼저 붙인다 */
async function findCandidate(handle: string) {
  const tab = schema.candidates.tab;
  await ensureTab(tab, schema.candidates.header);
  const r = await sheets().spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${q(tab)}!A1:AZ` });
  const [header = [], ...rows] = (r.data.values || []) as string[][];
  const idx = rows.findIndex((row) => (row[header.indexOf("핸들")] || "").toLowerCase() === handle.toLowerCase());
  if (idx < 0) throw new Error(`시트에서 ${handle} 을 찾지 못했습니다`);
  const write = async (patch: Row) => {
    const data = Object.entries(patch).filter(([k, v]) => v !== undefined && header.includes(k))
      .map(([k, v]) => ({ range: `${q(tab)}!${col(header.indexOf(k))}${idx + 2}`, values: [[v]] }));
    await sheets().spreadsheets.values.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { valueInputOption: "RAW", data } });
  };
  return { write };
}

/** 후보 한 명의 상태·메모를 바꾼다. */
export async function reviewCandidate(handle: string, patch: { 상태?: string; 메모?: string }, who: string) {
  const c = await findCandidate(handle);
  const values: Row = { ...patch, 검토자: who, 검토일: kstStamp() } as Row;
  await c.write(values);
}

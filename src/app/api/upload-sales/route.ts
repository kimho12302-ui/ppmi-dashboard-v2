/* eslint-disable @typescript-eslint/no-explicit-any, prefer-const */
import { NextRequest, NextResponse } from "next/server";
import { google, sheets_v4 } from "googleapis";
import { createClient } from "@supabase/supabase-js";
import * as XLSX from "xlsx";
import { triggerSheetSync } from "@/lib/github-dispatch";
import { revalidateAfter } from "@/lib/api-cache";
import { masterFlags, readProductListFromMaster } from "@/lib/product-master-server";
import { GONGGU_LABEL, GONGGU_SCHEDULE_TABLE, resolveSalesLineup, type GongguWindow } from "@/lib/gonggu";

export const maxDuration = 60;

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "";
const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
const STATS_SHEET_ID = "1FzxDCyR9FyAIduf7Q0lfUIOzvSqVlod21eOFqaPrXio";

function getAuth() {
  const saKey = process.env.GOOGLE_SA_KEY;
  if (!saKey) throw new Error("GOOGLE_SA_KEY not set");
  const creds = JSON.parse(saKey);
  return new google.auth.GoogleAuth({
    credentials: creds,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
}

// Channel mapping from 거래처명
const CHANNEL_MAP: Record<string, string> = {
  "PPMI_자사몰(카페24)": "cafe24",
  "PPMI_스마트스토어": "smartstore",
  "YS_스마트스토어": "smartstore",
  "PPMI_쿠팡": "coupang",
  "PPMI_쿠팡 로켓그로스": "coupang",
};

// Brand detection: YSIET* = balancelab, rest from product list.
// \uC0AC\uC785(saip)\uC740 \uC7AC\uACE0\uB9E4\uC785 \uC7AC\uD310\uB9E4 \uC804 \uBE0C\uB79C\uB4DC\uC758 \uCE90\uCE58\uC62C \uBC84\uD0B7(\uD30C\uBBF8\uB098/\uD14C\uB77C\uCE74\uB2C8\uC2A4/\uB2E5\uD130\uB808\uC774/\uACE0\uB124\uC774\uD2F0\uBE0C/... ).
// \uCF54\uB4DC\uAC00 \uC0C1\uD488\uBAA9\uB85D\uC5D0 \uC5C6\uC744 \uB54C\uB9CC "unknown"(\u2192 \uC0C1\uC704\uC5D0\uC11C \uBE14\uB85C\uD0B9). \uBAA9\uB85D\uC5D0 \uC788\uC73C\uBA74 \uD56D\uC0C1 4\uAC1C \uBE0C\uB79C\uB4DC \uC911 \uD558\uB098\uB85C \uADC0\uC18D.
function detectBrand(productCode: string, productListMap: Map<string, any>): string {
  if (productCode.toUpperCase().startsWith("YSIET")) return "balancelab";
  const info = productListMap.get(productCode);
  if (!info) return "unknown"; // \uC0C1\uD488\uBAA9\uB85D \uBBF8\uB4F1\uB85D \uCF54\uB4DC \u2192 \uBE14\uB85C\uD0B9
  const brandName = (info.brand || "").trim();
  if (brandName === "\uB108\uD2F0") return "nutty"; // \uB108\uD2F0
  if (brandName === "\uC544\uC774\uC5B8\uD3AB") return "ironpet"; // \uC544\uC774\uC5B8\uD3AB
  // \uBC38\uB7F0\uC2A4\uB7A9 \uBA85\uCE6D \uBCC0\uD615(\uBC38\uB7F0\uC2A4\uB7A9 / \uD050* \uAC80\uC0AC \uB77C\uC778 / \uD558\uB8E8\uAC00\uAFC8 / \uACF5\uB3D9\uAD6C\uB9E4)\uC744 \uC0AC\uC785\uC73C\uB85C \uD758\uB9AC\uC9C0 \uC54A\uACE0 balancelab \uB85C \uADC0\uC18D
  if (
    brandName.includes("\uBC38\uB7F0\uC2A4") || // \uBC38\uB7F0\uC2A4
    brandName.startsWith("\uD050") ||           // \uD050\uBAA8\uBC1C/\uD050\uD0C0\uC561/\uD050\uC9C0\uC5F0...
    brandName.includes("\uD558\uB8E8\uAC00\uAFC8") || // \uD558\uB8E8\uAC00\uAFC8
    brandName === "\uACF5\uB3D9\uAD6C\uB9E4"      // \uACF5\uB3D9\uAD6C\uB9E4
  ) return "balancelab";
  // \uADF8 \uC678(\uB108\uD2F0/\uC544\uC774\uC5B8\uD3AB/\uBC38\uB7F0\uC2A4\uB7A9\uC774 \uC544\uB2CC \uBAA8\uB4E0 \uBE0C\uB79C\uB4DC) = \uC0AC\uC785 (\uBE44\uC988\uB2C8\uC2A4 \uADDC\uCE59: \uC7AC\uD310\uB9E4 \uBC84\uD0B7)
  return "saip";
}

// 미등록 상품을 사람이 바로 알아볼 수 있게 이름 추출.
// 헤더(품목명/상품명)로 못 찾으면 → 상품코드 인접 셀 → 행 전체에서 '상품명다운' 셀(숫자·날짜·채널·코드 제외, 한글/영문 포함, 가장 긴 것) 순으로 자동 선택.
function pickProductName(row: unknown[], productNameCol: number, productCodeCol: number, productCode: string, client: string): string {
  if (productNameCol >= 0) {
    const v = String(row[productNameCol] ?? "").trim();
    if (v && v !== productCode) return v;
  }
  const isName = (s: string): boolean =>
    !!s && s !== productCode && s !== client &&
    !/^[\d,.\s]+$/.test(s) &&                              // 순수 숫자/콤마
    !/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(s) &&           // 날짜 YYYY-MM-DD 등
    !(/\b\d{1,2}:\d{2}\b/.test(s) && /\d{4}/.test(s)) &&   // JS Date 문자열(요일·시각 포함)
    /[가-힣A-Za-z]/.test(s) &&                             // 한글/영문 포함
    !/(_스마트스토어|_쿠팡|_카페24|_로켓그로스)/.test(s) && !/^(PPMI_|YS_)/.test(s); // 채널/거래처 잔재
  // 1) 이카운트는 상품명이 상품코드 바로 옆 칸인 경우가 많음 → 인접 셀 우선
  for (const idx of [productCodeCol + 1, productCodeCol - 1]) {
    if (idx >= 0 && idx < row.length) {
      const s = String(row[idx] ?? "").trim();
      if (isName(s)) return s;
    }
  }
  // 2) 행 전체에서 가장 긴 상품명다운 셀
  let best = "";
  for (const cell of row) {
    const s = String(cell ?? "").trim();
    if (isName(s) && s.length > best.length) best = s;
  }
  return best || productCode;
}

// 통계시트 Sales 탭의 날짜 키. A열 "26년9월" + B열 "9월 4일 (금)" 의 요일 앞부분.
function sheetDateKey(isoDate: string): string {
  const d = new Date(isoDate + "T00:00:00");
  const ym = `${String(d.getFullYear()).slice(2)}년${d.getMonth() + 1}월`;
  return `${ym}|${d.getMonth() + 1}월 ${d.getDate()}일`;
}

type SheetsClient = sheets_v4.Sheets;

async function verifySalesSheet(sheets: SheetsClient, rows: { date: string; revenue: number }[]) {
  const want = new Map<string, { date: string; count: number; revenue: number }>();
  for (const r of rows) {
    const key = sheetDateKey(r.date);
    const cur = want.get(key) || { date: r.date, count: 0, revenue: 0 };
    cur.count += 1;
    cur.revenue += r.revenue;
    want.set(key, cur);
  }
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: STATS_SHEET_ID,
    range: "Sales!A:J",
    valueRenderOption: "UNFORMATTED_VALUE",
  });
  const got = new Map<string, { count: number; revenue: number }>();
  for (const row of (res.data.values || []).slice(2)) {
    const key = `${String(row[0] ?? "")}|${String(row[1] ?? "").split("(")[0].trim()}`;
    if (!want.has(key)) continue;
    const cur = got.get(key) || { count: 0, revenue: 0 };
    cur.count += 1;
    cur.revenue += Number(row[9] || 0);
    got.set(key, cur);
  }
  const mismatch: { date: string; expectedRows: number; sheetRows: number; expectedRevenue: number; sheetRevenue: number }[] = [];
  for (const [key, w] of want) {
    const g = got.get(key) || { count: 0, revenue: 0 };
    if (g.count !== w.count || Math.abs(g.revenue - w.revenue) >= 1) {
      mismatch.push({ date: w.date, expectedRows: w.count, sheetRows: g.count, expectedRevenue: w.revenue, sheetRevenue: g.revenue });
    }
  }
  return mismatch;
}

async function postImpl(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file") as File;
    if (!file) return NextResponse.json({ error: "No file uploaded" }, { status: 400 });

    const userDate = formData.get("date") as string | null;

    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer, { type: "array", cellDates: true });

    let fileDate = userDate || "";
    if (!fileDate) {
      const fnMatch = file.name.match(/(\d{6})/);
      if (fnMatch) {
        const digits = fnMatch[1];
        const yy = parseInt(digits.slice(0, 2), 10);
        const mm = digits.slice(2, 4);
        const dd = digits.slice(4, 6);
        const year = yy >= 70 ? 1900 + yy : 2000 + yy;
        fileDate = `${year}-${mm}-${dd}`;
      }
    }

    const sheetName = wb.SheetNames.find(n => n.includes("\uD310\uB9E4\uC815\uB9AC"));
    if (!sheetName) {
      return NextResponse.json({ error: "\uD310\uB9E4\uC815\uB9AC \uC2DC\uD2B8\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC2B5\uB2C8\uB2E4" }, { status: 400 });
    }
    const ws = wb.Sheets[sheetName];

    const allData = XLSX.utils.sheet_to_json(ws, { header: 1 }) as any[][];

    // 헤더 행 자동 감지 — 위에서 6행까지 보고 "일자/날짜/결제일" + "품목코드/상품코드" 둘 다 있는 행
    let headerRowIdx = 0;
    for (let r = 0; r < Math.min(6, allData.length); r++) {
      const row = allData[r] as any[];
      if (!row) continue;
      const cells = row.map((c: any) => String(c ?? "").trim());
      const hasDate = cells.some((c: string) => c === "일자" || c === "날짜" || c === "결제일");
      const hasCode = cells.some((c: string) => c === "품목코드" || c === "상품코드");
      if (hasDate && hasCode) { headerRowIdx = r; break; }
    }
    const headers = allData[headerRowIdx] || [];

    const colMap: Record<string, number> = {};
    headers.forEach((h: any, i: number) => {
      if (h) colMap[String(h).trim()] = i;
    });

    // 이카운트 판매입력 포맷: 일자, 거래처명, 품목코드, 공급가액, 부가세
    // 이카운트 주문관리 포맷: 결제일, 판매몰, 상품코드, 실결제금액
    const dateCol = colMap["일자"] ?? colMap["날짜"] ?? colMap["결제일"] ?? -1;
    const clientCol = colMap["거래처명"] ?? colMap["판매몰"] ?? -1;
    const productCodeCol = colMap["품목코드"] ?? colMap["상품코드"] ?? -1;
    // 품목명/상품명 컬럼 탐지: ① 정확 매칭 → ② 헤더에 품목명/상품명/품명/제품명 포함 열 → ③ 품목코드 바로 옆 열(이카운트 관례, 숫자성 필드 제외)
    let productNameCol = colMap["품목명"] ?? colMap["상품명"] ?? colMap["품명"] ?? colMap["상품 명"] ?? colMap["품 명"] ?? colMap["제품명"] ?? colMap["name"] ?? -1;
    if (productNameCol < 0) {
      for (let ci = 0; ci < headers.length; ci++) {
        const h = String(headers[ci] ?? "").trim();
        if (/(품목명|상품명|품명|제품명)/.test(h) && ci !== productCodeCol) { productNameCol = ci; break; }
      }
    }
    if (productNameCol < 0 && productCodeCol >= 0) {
      const nextH = String(headers[productCodeCol + 1] ?? "").trim();
      if (nextH && !/(수량|단가|금액|공급가|부가세|가액|할인|합계|코드|일자|날짜|결제)/.test(nextH)) {
        productNameCol = productCodeCol + 1;
      }
    }
    const qtyCol = colMap["수량"] ?? -1;
    const unitPriceCol = colMap["단가"] ?? colMap["상품가"] ?? -1;
    const supplyCol = colMap["공급가액"] ?? -1;
    const taxCol = colMap["부가세"] ?? -1;
    const actualPayCol = colMap["실결제금액"] ?? -1;

    if (dateCol < 0 || productCodeCol < 0) {
      return NextResponse.json({
        error: `필수 컬럼 누락: 날짜(${dateCol}), 품목코드(${productCodeCol}). 헤더: ${headers.slice(0, 20).join(", ")}`,
      }, { status: 400 });
    }

    const auth = getAuth();
    const sheets = google.sheets({ version: "v4", auth });
    // \uD488\uBAA9\uCF54\uB4DC \u2192 \uCE74\uD14C\uACE0\uB9AC\u00B7\uBE0C\uB79C\uB4DC\u00B7\uB77C\uC778\uC5C5\u00B7\uC81C\uD488. 3\uB2E8\uACC4(PRODUCT_MASTER_WRITE=on)\uBD80\uD130\uB294 \uC81C\uD488 \uC815\uBCF8 \uD45C\uC5D0\uC11C \uC77D\uB294\uB2E4(2026-12-04).
    //   \uC2DC\uD2B8 \uB418\uC4F0\uAE30\uAC00 \uB300\uAE30 \uC911\uC778 \uC0C8 \uCF54\uB4DC\uB3C4 \u300C\uBBF8\uB4F1\uB85D \uD488\uBAA9\uCF54\uB4DC\u300D\uB85C \uB9C9\uD788\uC9C0 \uC54A\uAC8C. \uC0AC\uC6A9 \uC548 \uD568 \uC904\uB3C4 \uB123\uB294\uB2E4(\uACFC\uAC70 \uD310\uB9E4 \uCF54\uB4DC).
    //   \uD45C\uB97C \uBABB \uC77D\uC73C\uBA74 \uC5C5\uB85C\uB4DC\uB97C \uC2E4\uD328\uC2DC\uD0A8\uB2E4(\uBE48 \uBAA9\uB85D\uC73C\uB85C \uACC4\uC18D\uD558\uBA74 \uBAA8\uB4E0 \uC904\uC774 \uBBF8\uB4F1\uB85D\uC73C\uB85C \uBE60\uC9C4\uB2E4).
    //   \uBAA8\uC591\uC740 \uC2DC\uD2B8 A3:E1000 \uC77D\uAE30\uC640 \uAC19\uAC8C \uB9CC\uB4E0\uB2E4(0\uBC88 = 3\uD589, \uD589 \uBC88\uD638 \uADF8\uB300\uB85C). \uC544\uB798 \uB85C\uC9C1\uC740 \uADF8\uB300\uB85C\uB2E4.
    let plRows: unknown[][];
    if (masterFlags().write) {
      const list = await readProductListFromMaster(true);
      const grid: unknown[][] = [];
      for (const p of list) grid[p.sheetRow - 3] = [p.code, p.category, p.brand, p.lineup, p.name];
      plRows = Array.from(grid, (r) => r ?? []);
    } else {
      const plRes = await sheets.spreadsheets.values.get({
        spreadsheetId: STATS_SHEET_ID,
        range: "\uC0C1\uD488 \uBAA9\uB85D!A3:E1000",
      });
      plRows = plRes.data.values || [];
    }
    const productListMap = new Map<string, any>();
    // 같은 품목코드가 두 줄에 있으면 **먼저 나온 줄을 남긴다.** 나중 줄로 덮으면 이미 잘 쓰이던
    // 상품의 브랜드가 소리 없이 바뀐다(2026-09-28 P00000CT_3 이 64행 파미나와 206행 너티에 겹쳐 있었다).
    // 덮지 않고 응답에 경고로 올려 사람이 코드를 갈라 주게 한다.
    const dupCodes = new Map<string, { rows: number[]; names: string[] }>();
    plRows.forEach((row, i) => {
      const code = String(row[0] ?? "").trim();
      if (!code) return;
      const sheetRow = i + 3; // A3 부터 읽는다
      const prev = productListMap.get(code);
      if (prev) {
        const d = dupCodes.get(code) || { rows: [prev.sheetRow], names: [prev.product] };
        d.rows.push(sheetRow);
        d.names.push(row[4] || "");
        dupCodes.set(code, d);
        return;
      }
      productListMap.set(code, {
        category: row[1] || "",
        brand: row[2] || "",
        lineup: row[3] || "",
        product: row[4] || "",
        sheetRow,
      });
    });
    const dupWarnings = Array.from(dupCodes.entries()).map(([code, d]) => ({
      code,
      rows: d.rows,
      names: d.names,
    }));

    // 공구 일정표: 상품 목록에서 브랜드명이 「공동구매」인데 라인업(셀러)이 빈 코드가 있을 때만 읽는다.
    // 그 코드의 줄은 일정표로 셀러를 붙인다(없으면 '기타'). 안 붙이면 lineup 이 비어 같은 날 같은 상품의
    // 자체 줄과 한 행으로 합쳐지고 자체로 잡힌다. 표를 못 읽어도 업로드는 막지 않고 '기타' 로 간다.
    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
    let gongguSchedule: GongguWindow[] = [];
    let gongguScheduleWarning: string | null = null;
    const needsSchedule = Array.from(productListMap.values()).some(
      (p: any) => String(p.brand || "").trim() === GONGGU_LABEL && !String(p.lineup || "").trim(),
    );
    if (needsSchedule) {
      const { data, error } = await supabase.from(GONGGU_SCHEDULE_TABLE).select("seller,start_on,end_on");
      if (error) gongguScheduleWarning = `공구 일정표를 못 읽어 셀러 이름이 빈 공동구매 상품은 '기타' 로 넣음: ${error.message}`;
      else gongguSchedule = (data || []) as GongguWindow[];
    }

    interface SalesRow {
      date: string;
      channel: string;
      brand: string;
      category: string;
      lineup: string;      // DB product_sales.lineup (공구면 셀러 이름, 비지 않음)
      sheetLineup: string; // Sales 시트 F열. 상품 목록 D열 그대로(빈칸이면 빈칸: 나중에 일정표로 다시 풀 수 있게)
      product: string;
      productCode: string;
      quantity: number;
      unitPrice: number;
      revenue: number;
      supplyAmount: number;
    }

    const rows: SalesRow[] = [];
    let skipped = 0;
    let dateFiltered = 0;
    const unmatchedCodes = new Map<string, { name: string; count: number; firstRow: number; rowSample: string[] }>();

    for (let i = headerRowIdx + 1; i < allData.length; i++) {
      const row = allData[i];
      if (!row || !row[dateCol]) continue;

      let dateVal = row[dateCol];
      let dateStr = "";
      if (dateVal instanceof Date) {
        dateStr = dateVal.toISOString().slice(0, 10);
      } else {
        dateStr = String(dateVal).slice(0, 10);
      }
      if (!dateStr.match(/^\d{4}-\d{2}-\d{2}$/)) { skipped++; continue; }

      if (fileDate && dateStr !== fileDate) {
        dateFiltered++;
        continue;
      }

      const productCode = String(row[productCodeCol] || "").trim();
      if (!productCode) { skipped++; continue; }

      const client = clientCol >= 0 ? String(row[clientCol] || "").trim() : "";
      // 이카운트 판매입력: CHANNEL_MAP 정확 매칭, 주문관리: 부분 문자열 매칭
      let channel = CHANNEL_MAP[client] || (
        client.includes("스마트") ? "smartstore" :
        client.includes("쿠팡") ? "coupang" :
        client.includes("카페24") || client.includes("cafe24") ? "cafe24" :
        "other"
      );
      const qty = Number(row[qtyCol] || 0);
      const unitPrice = Number(row[unitPriceCol] || 0);
      const supply = supplyCol >= 0 ? Number(row[supplyCol] || 0) : 0;
      const tax = taxCol >= 0 ? Number(row[taxCol] || 0) : 0;

      const brand = detectBrand(productCode, productListMap);
      const plInfo = productListMap.get(productCode) || {};

      // lineup: 상품 목록 D열 > (밸런스랩 공동구매면) 공구 일정표 셀러 > 빈칸. 규칙은 lib/gonggu resolveSalesLineup.
      const lineup = resolveSalesLineup(
        { date: dateStr, brand, brandLabel: plInfo.brand, lineup: plInfo.lineup },
        gongguSchedule,
      );

      // 밸런스랩 공동구매: channel = 공구_셀러명
      if (brand === "balancelab" && String(plInfo.brand || "").trim() === GONGGU_LABEL) {
        // 거래처명에 스마트스토어 포함 시 공구 로직 스킵 (channel=smartstore + lineup=셀러, gonggu.ts 형식 A)
        if (!client.includes("스마트스토어")) {
          channel = `공구_${lineup}`;
        }
      }

      if (!productListMap.has(productCode)) {
        const prodName = pickProductName(row, productNameCol, productCodeCol, productCode, client);
        const existing = unmatchedCodes.get(productCode);
        if (existing) { existing.count++; }
        else {
          // 엑셀 row 번호: i 는 0-based 데이터 인덱스, 헤더 1행 + 1-based 표시 → i + 1 이 사용자 보는 행 번호
          const sample = row.slice(0, Math.min(row.length, 8)).map((v: unknown) => String(v ?? "").slice(0, 25));
          unmatchedCodes.set(productCode, { name: prodName, count: 1, firstRow: i + 1, rowSample: sample });
        }
      }

      // 공급가액+부가세 있으면 합산, 없으면 실결제금액 사용
      const revenue = (supply + tax > 0)
        ? supply + tax
        : (actualPayCol >= 0 ? Number(row[actualPayCol] || 0) : 0);

      rows.push({
        date: dateStr,
        channel,
        brand,
        category: plInfo.category || "",
        lineup,
        sheetLineup: plInfo.lineup || "",
        product: plInfo.product || productCode,
        productCode,
        quantity: qty,
        unitPrice,
        revenue,
        supplyAmount: supply,
      });
    }

    if (unmatchedCodes.size > 0) {
      const unmatchedList = Array.from(unmatchedCodes.entries()).map(([code, info]) => ({
        code,
        name: info.name,
        count: info.count,
        firstRow: info.firstRow,
        rowSample: info.rowSample,
      }));
      return NextResponse.json({
        error: "\uBBF8\uB4F1\uB85D \uD488\uBAA9\uCF54\uB4DC\uAC00 \uC788\uC2B5\uB2C8\uB2E4. \uC0C1\uD488 \uBAA9\uB85D \uD0ED\uC5D0 \uBA3C\uC800 \uB4F1\uB85D\uD574\uC8FC\uC138\uC694.",
        unmatchedProducts: unmatchedList,
        totalUnmatched: unmatchedList.length,
        totalRows: rows.length,
        detectedHeaders: headers,
        ...(dupWarnings.length ? { duplicateCodes: dupWarnings } : {}),
      }, { status: 400 });
    }

    // Aggregate for product_sales
    const prodAgg = new Map<string, any>();
    for (const r of rows) {
      const key = `${r.date}|${r.channel}|${r.product}|${r.lineup}`;
      const ex = prodAgg.get(key);
      if (ex) {
        ex.revenue += r.revenue;
        ex.quantity += r.quantity;
        ex.buyers += 1;
      } else {
        prodAgg.set(key, {
          date: r.date, channel: r.channel, product: r.product,
          brand: r.brand, category: r.category, lineup: r.lineup,
          revenue: r.revenue, quantity: r.quantity, buyers: 1,
        });
      }
    }
    const productSalesRows = Array.from(prodAgg.values());

    // Aggregate for daily_sales
    const dailyAgg = new Map<string, any>();
    for (const r of rows) {
      const key = `${r.date}|${r.brand}|${r.channel}`;
      const ex = dailyAgg.get(key);
      if (ex) {
        ex.revenue += r.revenue;
        ex.orders += r.quantity;
        ex.quantity += r.quantity;
      } else {
        dailyAgg.set(key, { date: r.date, brand: r.brand, channel: r.channel, revenue: r.revenue, orders: r.quantity, quantity: r.quantity });
      }
    }
    const dailySalesRows = Array.from(dailyAgg.values());

    // DB 저장 (product_sales: 날짜 삭제 후 재삽입 / daily_sales: upsert)
    let dbResults: Record<string, any> = {};
    if (gongguScheduleWarning) dbResults.gongguScheduleWarning = gongguScheduleWarning;

    // product_sales: 날짜별 delete → insert (unique: date,brand,product,channel,lineup)
    // ★ delete 실패 시 insert 하지 않음 — 옛 행이 남은 채 새 행이 추가돼 매출이 중복 집계되던 사고 방지
    const uploadDates = [...new Set(productSalesRows.map(r => r.date))];
    let productDeleteFailed = false;
    for (const d of uploadDates) {
      const { error: delErr } = await supabase.from("product_sales").delete().eq("date", d);
      if (delErr) { dbResults.productSalesError = delErr.message; productDeleteFailed = true; break; }
    }
    if (productDeleteFailed) {
      dbResults.productSalesSkippedInsert = true;
    } else {
      for (let i = 0; i < productSalesRows.length; i += 500) {
        const chunk = productSalesRows.slice(i, i + 500);
        const { error } = await supabase.from("product_sales").insert(chunk);
        if (error) { dbResults.productSalesError = error.message; break; }
      }
    }

    for (let i = 0; i < dailySalesRows.length; i += 500) {
      const chunk = dailySalesRows.slice(i, i + 500);
      const { error } = await supabase.from("daily_sales").upsert(chunk, { onConflict: "date,brand,channel" });
      if (error) dbResults.dailySalesError = error.message;
    }

    // Write to Stats sheet Sales tab
    const DAY_NAMES = ["\uC77C", "\uC6D4", "\uD654", "\uC218", "\uBAA9", "\uAE08", "\uD1A0"];
    const salesSheetRows = rows.map(r => {
      const d = new Date(r.date + "T00:00:00");
      const month = d.getMonth() + 1;
      const day = d.getDate();
      const dayName = DAY_NAMES[d.getDay()];
      const yearMonth = `${String(d.getFullYear()).slice(2)}\uB144${month}\uC6D4`;
      const dateText = `${month}\uC6D4 ${day}\uC77C (${dayName})`;

      const plInfo = productListMap.get(r.productCode) || {};
      const brandKor: Record<string, string> = {
        "nutty": "\uB108\uD2F0",
        "ironpet": "\uC544\uC774\uC5B8\uD3AB",
        "saip": plInfo.brand || "\uC0AC\uC785",
        "balancelab": "\uBC38\uB7F0\uC2A4\uB7A9",
      };
      const channelKor: Record<string, string> = {
        "cafe24": "\uCE74\uD398\u0032\u0034",
        "smartstore": "\uC2A4\uB9C8\uD2B8\uC2A4\uD1A0\uC5B4",
        "coupang": "\uCFE0\uD321",
        "pp": "\uD53C\uD53C",
        "ably": "\uC5D0\uC774\uBE14\uB9AC",
        "petfriends": "\uD3AB\uD504\uB80C\uC988",
      };
      let brandLabel = brandKor[r.brand] || plInfo.brand || r.brand;
      if (r.brand === "balancelab" && (plInfo.brand === "\uC790\uCCB4\uD310\uB9E4" || plInfo.brand === "\uACF5\uB3D9\uAD6C\uB9E4")) {
        brandLabel = plInfo.brand;
      }
      return [
        yearMonth, dateText,
        channelKor[r.channel] || r.channel,
        r.category, brandLabel,
        r.sheetLineup, r.product, r.quantity, 1, r.revenue, r.revenue,
      ];
    });

    if (salesSheetRows.length > 0) {
      try {
        const SALES_SHEET_ID = 405001148;
        const rowCount = salesSheetRows.length;

        // Delete existing rows for the same date
        // \u2605 \uC5F0\uC6D4(A\uC5F4)+\uC77C(B\uC5F4 \uC811\uB450) \uC815\uD655 \uB9E4\uCE6D \u2014 \uAE30\uC874 .includes()\uB294 "2\uC6D4 3\uC77C"\uC774 "12\uC6D4 3\uC77C"\uC5D0 \uBD80\uBD84\uC77C\uCE58\uD574
        //   \uC5C9\uB6B1\uD55C \uB2EC(\uBC0F \uB2E4\uB978 \uC5F0\uB3C4) \uD589\uAE4C\uC9C0 \uC0AD\uC81C\uD558\uB358 \uBC84\uADF8. A\uC5F4 \uC5F0\uC6D4 \uC77C\uCE58 + B\uC5F4 startsWith \uB85C \uAD50\uC815.
        // \u2605 2026-09-18: \uD30C\uC77C\uC5D0 \uB4E0 \uB0A0\uC9DC \uC804\uBD80\uB97C \uC9C0\uC6B0\uACE0(\uC608\uC804\uC5D4 \uCCAB \uD589 \uB0A0\uC9DC \uD558\uB098\uB9CC), \uC9C0\uC6B0\uAE30\u00B7\uB07C\uC6B0\uAE30\u00B7\uC4F0\uAE30\uB97C
        //   batchUpdate \uD55C \uBC88\uC73C\uB85C \uBB36\uB294\uB2E4. \uC694\uCCAD\uC744 \uB098\uB220 \uBCF4\uB0B4\uB358 \uB54C\uB294 \uC5C5\uB85C\uB4DC \uB450 \uAC1C\uAC00 \uACB9\uCE58\uBA74 \uC0AC\uC774\uC5D0 \uB07C\uC5B4\uB4E0
        //   \uCABD\uC758 \uC0BD\uC785\uC73C\uB85C \uC904 \uBC88\uD638\uAC00 \uBC00\uB824 \uC5C9\uB6B1\uD55C \uD589\uC774 \uC9C0\uC6CC\uC9C0\uAC70\uB098 \uC548 \uC9C0\uC6CC\uC84C\uB2E4(07-11\u00B709-04 2\uBC30, 08-28\u00B708-30 \uC18C\uC2E4).
        //   \uBB36\uC5B4\uB3C4 "\uC77D\uAE30 \u2192 \uC4F0\uAE30" \uC0AC\uC774 \uACBD\uD569\uC740 \uB0A8\uC73C\uBBC0\uB85C \uC544\uB798\uC5D0\uC11C \uB2E4\uC2DC \uC77D\uC5B4 \uAC80\uC99D\uD55C\uB2E4.
        const existingRes = await sheets.spreadsheets.values.get({
          spreadsheetId: STATS_SHEET_ID,
          range: "Sales!A:B",
        });
        const existingVals = existingRes.data.values || [];
        const targetKeys = new Set(
          [...new Set(rows.map(r => r.date))].map(sheetDateKey)
        );

        const deleteRequests: any[] = [];
        for (let ri = existingVals.length - 1; ri >= 2; ri--) {
          const aVal = String(existingVals[ri]?.[0] || "");
          const bVal = String(existingVals[ri]?.[1] || "");
          if (targetKeys.has(`${aVal}|${bVal.split("(")[0].trim()}`)) {
            deleteRequests.push({
              deleteDimension: {
                range: {
                  sheetId: SALES_SHEET_ID,
                  dimension: "ROWS",
                  startIndex: ri,
                  endIndex: ri + 1,
                },
              },
            });
          }
        }

        const toCell = (v: unknown) => typeof v === "number"
          ? { userEnteredValue: { numberValue: v } }
          : { userEnteredValue: { stringValue: String(v ?? "") } };

        await sheets.spreadsheets.batchUpdate({
          spreadsheetId: STATS_SHEET_ID,
          requestBody: {
            requests: [
              ...deleteRequests,
              {
                insertDimension: {
                  range: {
                    sheetId: SALES_SHEET_ID,
                    dimension: "ROWS",
                    startIndex: 2,
                    endIndex: 2 + rowCount,
                  },
                  inheritFromBefore: false,
                },
              },
              {
                updateCells: {
                  start: { sheetId: SALES_SHEET_ID, rowIndex: 2, columnIndex: 0 },
                  rows: salesSheetRows.map(r => ({ values: r.map(toCell) })),
                  fields: "userEnteredValue",
                },
              },
            ],
          },
        });

        // Format
        const formatRequests: any[] = [];

        // Dropdown: C column (판매처)
        formatRequests.push({
          setDataValidation: {
            range: { sheetId: SALES_SHEET_ID, startRowIndex: 2, endRowIndex: 2 + rowCount, startColumnIndex: 2, endColumnIndex: 3 },
            rule: {
              condition: { type: "ONE_OF_LIST", values: [
                { userEnteredValue: "\uC2A4\uB9C8\uD2B8\uC2A4\uD1A0\uC5B4" },
                { userEnteredValue: "\uCE74\uD398\u0032\u0034" },
                { userEnteredValue: "\uCFE0\uD321" },
                { userEnteredValue: "\uD53C\uD53C" },
                { userEnteredValue: "\uC5D0\uC774\uBE14\uB9AC" },
                { userEnteredValue: "\uD3AB\uD504\uB80C\uC988" },
              ]},
              strict: true, showCustomUi: true,
            },
          },
        });

        // Dropdown: D column (카테고리)
        formatRequests.push({
          setDataValidation: {
            range: { sheetId: SALES_SHEET_ID, startRowIndex: 2, endRowIndex: 2 + rowCount, startColumnIndex: 3, endColumnIndex: 4 },
            rule: {
              condition: { type: "ONE_OF_RANGE", values: [{ userEnteredValue: "='\uC0C1\uD488 \uBAA9\uB85D'!$B$4:$B" }] },
              strict: true, showCustomUi: true,
            },
          },
        });

        // Dropdown: E column (브랜드명)
        formatRequests.push({
          setDataValidation: {
            range: { sheetId: SALES_SHEET_ID, startRowIndex: 2, endRowIndex: 2 + rowCount, startColumnIndex: 4, endColumnIndex: 5 },
            rule: {
              condition: { type: "ONE_OF_RANGE", values: [{ userEnteredValue: "='\uC0C1\uD488 \uBAA9\uB85D'!$C$4:$C" }] },
              strict: true, showCustomUi: true,
            },
          },
        });

        // Dropdown: F column (라인업)
        formatRequests.push({
          setDataValidation: {
            range: { sheetId: SALES_SHEET_ID, startRowIndex: 2, endRowIndex: 2 + rowCount, startColumnIndex: 5, endColumnIndex: 6 },
            rule: {
              condition: { type: "ONE_OF_RANGE", values: [{ userEnteredValue: "='\uC0C1\uD488 \uBAA9\uB85D'!$D$4:$D" }] },
              strict: true, showCustomUi: true,
            },
          },
        });

        // Format: center align, Arial
        formatRequests.push({
          repeatCell: {
            range: { sheetId: SALES_SHEET_ID, startRowIndex: 2, endRowIndex: 2 + rowCount, startColumnIndex: 0, endColumnIndex: 11 },
            cell: {
              userEnteredFormat: {
                horizontalAlignment: "CENTER",
                verticalAlignment: "BOTTOM",
                textFormat: { fontFamily: "Arial" },
              },
            },
            fields: "userEnteredFormat(horizontalAlignment,verticalAlignment,textFormat.fontFamily)",
          },
        });

        // Number format for J,K columns
        formatRequests.push({
          repeatCell: {
            range: { sheetId: SALES_SHEET_ID, startRowIndex: 2, endRowIndex: 2 + rowCount, startColumnIndex: 9, endColumnIndex: 11 },
            cell: { userEnteredFormat: { numberFormat: { type: "NUMBER", pattern: "#,##0" } } },
            fields: "userEnteredFormat.numberFormat",
          },
        });

        await sheets.spreadsheets.batchUpdate({
          spreadsheetId: STATS_SHEET_ID,
          requestBody: { requests: formatRequests },
        });

        dbResults.sheetAppended = salesSheetRows.length;
        dbResults.sheetDeletedDuplicates = deleteRequests.length;

        // 검증: 날짜별 행 수·매출이 방금 쓴 것과 같은지 시트를 다시 읽어 본다. 다르면 조용히 넘기지 않는다.
        const mismatch = await verifySalesSheet(sheets, rows);
        if (mismatch.length > 0) dbResults.sheetMismatch = mismatch;
      } catch (e) {
        dbResults.sheetError = String(e);
      }
    }

    const brandSummary: Record<string, { count: number; revenue: number }> = {};
    for (const r of rows) {
      if (!brandSummary[r.brand]) brandSummary[r.brand] = { count: 0, revenue: 0 };
      brandSummary[r.brand].count += r.quantity;
      brandSummary[r.brand].revenue += r.revenue;
    }

    // 업로드 직후 통계시트 즉시 반영 (best-effort, 비차단)
    const allDates = [...new Set(rows.map(r => r.date))].sort();
    const sheetSyncTriggered = allDates.length > 0 ? await triggerSheetSync(allDates[0], allDates[allDates.length - 1]) : false;

    return NextResponse.json({
      ok: true,
      parsed: rows.length,
      skipped,
      dateFiltered,
      fileDate: fileDate || null,
      productSales: productSalesRows.length,
      dailySales: dailySalesRows.length,
      sheetAppended: dbResults.sheetAppended || 0,
      brandSummary,
      sheetSyncTriggered,
      dates: rows.length > 0 ? { from: rows[0].date, to: rows[rows.length - 1].date } : null,
      ...dbResults,
    });
  } catch (error) {
    console.error("Upload sales error:", error);
    return NextResponse.json({ error: String(error) }, { status: 500 });
  }
}

// 5분 캐시·쓰기 후 무효화 (src/lib/api-cache.ts)
export const POST = revalidateAfter(postImpl, ["daily_sales", "product_sales"]);

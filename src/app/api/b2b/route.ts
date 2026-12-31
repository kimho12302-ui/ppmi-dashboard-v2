import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { fetchAll } from "@/lib/db";
import { cachedGET, NO_CACHE_HEADER, revalidateAfter } from "@/lib/api-cache";
import { readJsonBody } from "@/lib/api-body";
import { isRealDate, kstDate, kstMonth } from "@/lib/date";
import { classifyB2bCampaign, isB2bService, parseInquiry, recentMonths, summarizeB2b, type B2bAdRow, type InquiryRow } from "@/lib/b2b";

// 시험분석 · 펫세이프 인증 문의와 광고비 (2026-12-31). 규칙 src/lib/b2b.ts, 표 docs/sql/2026-12-31-b2b-inquiry.sql.
//   GET    /api/b2b                       → {today, months, inquiries, adThrough, setup}
//   POST   /api/b2b {date, service, count} → 그날 그 사업의 건수를 넣거나 바꾼다
//   DELETE /api/b2b?date=&service=         → 그 줄을 지운다(「입력 없음」으로 되돌림)
// 문의 표는 관리자 키로만 읽고 쓴다. 키나 표가 없으면 setup 에 사유를 담고 광고비는 그대로 보여 준다.
export const dynamic = "force-dynamic";

const KEY_MISSING = "서버에 SUPABASE_SERVICE_ROLE_KEY 가 없어 문의 건수를 읽고 쓸 수 없습니다";
const TABLE_MISSING = "문의 표가 아직 없습니다. docs/sql/2026-12-31-b2b-inquiry.sql 을 Supabase 에서 실행하면 입력할 수 있습니다";
const tableMissing = (e: { code?: string } | null) => e?.code === "42P01" || e?.code === "PGRST205";
const messageOf = (e: unknown) => (e as { message?: string })?.message || String(e);

async function getImpl() {
  try {
    const months = recentMonths(kstMonth());
    const from = `${months[months.length - 1]}-01`;
    const admin = getSupabaseAdmin();

    // 표에 id 가 없다. 기본키 (date, campaign_id) 라 date 다음 campaign_id 로 전순서가 된다.
    const adsQ = fetchAll<B2bAdRow>(
      supabase.from("naver_campaign_daily").select("date,campaign_id,campaign,cost,clicks")
        .gte("date", from)
        .or("campaign.ilike.%와이에스%,campaign.ilike.%인증센터%,campaign.ilike.%펫%세이프%")
        .order("date"),
      "campaign_id",
    );
    const inqQ = admin
      ? fetchAll<InquiryRow>(admin.from("b2b_inquiry").select("date,service,count").gte("date", from).order("date", { ascending: false }), "service")
        .then((rows) => ({ rows, setup: null as string | null }))
        .catch((e) => {
          if (tableMissing(e)) return { rows: [] as InquiryRow[], setup: TABLE_MISSING };
          throw e;
        })
      : Promise.resolve({ rows: [] as InquiryRow[], setup: KEY_MISSING });
    const [allAds, inq] = await Promise.all([adsQ, inqQ]);

    const ads = allAds.filter((r) => classifyB2bCampaign(r.campaign));
    const adThrough = ads.reduce((m, r) => (r.date > m ? r.date : m), "") || null;
    const res = NextResponse.json({
      today: kstDate(), months: summarizeB2b(months, inq.rows, ads), inquiries: inq.rows, adThrough, setup: inq.setup,
    });
    if (inq.setup) res.headers.set(NO_CACHE_HEADER, "1"); // SQL 을 돌린 뒤 바로 풀리게
    return res;
  } catch (e) {
    console.error("b2b GET error:", e);
    return NextResponse.json({ error: messageOf(e) }, { status: 500 });
  }
}

async function postImpl(req: NextRequest) {
  const read = await readJsonBody(req, false);
  if (!read.ok) return read.response;
  const parsed = parseInquiry(read.body, kstDate());
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: KEY_MISSING }, { status: 503 });
  const { error } = await admin.from("b2b_inquiry")
    .upsert({ ...parsed.row, updated_at: new Date().toISOString() }, { onConflict: "date,service" });
  if (error) return NextResponse.json({ error: tableMissing(error) ? TABLE_MISSING : error.message }, { status: tableMissing(error) ? 503 : 500 });
  return NextResponse.json({ ok: true });
}

async function deleteImpl(req: NextRequest) {
  const date = req.nextUrl.searchParams.get("date");
  const service = req.nextUrl.searchParams.get("service");
  if (!isRealDate(date) || !isB2bService(service)) return NextResponse.json({ error: "지울 날짜와 사업이 필요합니다" }, { status: 400 });
  const admin = getSupabaseAdmin();
  if (!admin) return NextResponse.json({ error: KEY_MISSING }, { status: 503 });
  const { error } = await admin.from("b2b_inquiry").delete().eq("date", date).eq("service", service);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}

// 5분 캐시·쓰기 후 무효화 (src/lib/api-cache.ts)
export const GET = cachedGET(getImpl, ["naver_campaign_daily", "b2b_inquiry"]);
export const POST = revalidateAfter(postImpl, ["b2b_inquiry"]);
export const DELETE = revalidateAfter(deleteImpl, ["b2b_inquiry"]);

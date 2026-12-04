// Vercel Cron Job: Supabase 무료 플랜 7일 미접속 일시정지 자동 방지 (Keep-Alive Ping)
// 매일 1회 (vercel.json crons 설정) 실행되어 Supabase DB에 가벼운 SELECT 요청을 보냅니다.

export default async function handler(req, res) {
  const supabaseUrl = process.env.SUPABASE_URL || req.query.url;
  const supabaseKey = process.env.SUPABASE_ANON_KEY || req.query.key;

  if (!supabaseUrl || !supabaseKey) {
    return res.status(200).json({
      ok: true,
      message: "Keep-alive endpoint active. Set SUPABASE_URL and SUPABASE_ANON_KEY in Vercel environment variables.",
      timestamp: new Date().toISOString()
    });
  }

  try {
    const response = await fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/app_settings?select=key&limit=1`, {
      method: "GET",
      headers: String(supabaseKey).startsWith("eyJ")
        ? { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` }
        : { apikey: supabaseKey }
    });
    const data = await response.json();
    return res.status(200).json({
      ok: true,
      status: response.status,
      pinged: data,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    return res.status(500).json({
      ok: false,
      error: error.message,
      timestamp: new Date().toISOString()
    });
  }
}

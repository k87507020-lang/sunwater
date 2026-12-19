import { sql, ready, isAdmin, json } from '@/lib/db';

export const dynamic = 'force-dynamic';

function csvCell(v) {
  if (v == null) return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req) {
  if (!isAdmin(req)) return json({ error: 'unauthorized' }, 401);
  try {
    const u = new URL(req.url);
    const format = u.searchParams.get('format');
    const limit = Math.min(Math.max(Number(u.searchParams.get('limit')) || 200, 1), format === 'csv' ? 20000 : 1000);
    await ready();
    const q = sql();
    const rows = await q`SELECT id,
      to_char(created_at AT TIME ZONE 'Asia/Taipei','YYYY-MM-DD HH24:MI:SS') AS time,
      session_id, employee, question, primary_provider, provider_used, chat_model, fallback,
      fallback_reason, retrieval_mode, sources, answer, latency_ms, error, timings
      FROM query_logs ORDER BY created_at DESC LIMIT ${limit}`;
    const total = (await q`SELECT count(*)::int AS n FROM query_logs`)[0].n;

    if (format === 'csv') {
      const head = ['時間(台北)', '員工', '問題', '主要供應商', '實際使用', '模型', '是否備援', '備援原因', '檢索方式', '參考來源', '回答', '耗時ms', '向量ms', '檢索ms', '首字ms', '生成ms', '思考設定', '錯誤', 'Session'];
      const lines = [head.join(',')];
      for (const r of rows) {
        const src = (r.sources || []).map((s) => `${s.doc} p.${s.page} ${s.label || ''}`.trim()).join(' | ');
        lines.push([r.time, r.employee, r.question, r.primary_provider, r.provider_used, r.chat_model,
          r.fallback ? '是' : '否', r.fallback_reason, r.retrieval_mode, src, r.answer, r.latency_ms, r.timings?.embed, r.timings?.search, r.timings?.firstToken, r.timings?.generate, r.timings?.thinking, r.error, r.session_id]
          .map(csvCell).join(','));
      }
      return new Response('\uFEFF' + lines.join('\r\n'), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="leavebot-logs.csv"',
          'Cache-Control': 'no-store',
        },
      });
    }
    return json({ total, logs: rows });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

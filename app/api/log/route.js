import { sql, ready, json, cut } from '@/lib/db';

export const dynamic = 'force-dynamic';

// 每次查詢寫一筆：同時寫進 Neon（長期保存）和 Vercel Runtime Logs（即時查看）
// 注意：這裡永遠不會收到 API Key
export async function POST(req) {
  let b;
  try {
    b = await req.json();
  } catch {
    return json({ ok: false, error: 'bad json' }, 400);
  }
  const row = {
    session_id: cut(b.sessionId, 80),
    employee: cut(b.employee, 80),
    question: cut(b.question, 2000),
    primary_provider: cut(b.primaryProvider, 20),
    provider_used: cut(b.providerUsed, 20),
    chat_model: cut(b.chatModel, 80),
    fallback: !!b.fallback,
    fallback_reason: cut(b.fallbackReason, 500),
    retrieval_mode: cut(b.retrievalMode, 80),
    sources: Array.isArray(b.sources) ? b.sources.slice(0, 12) : [],
    answer: cut(b.answer, 8000),
    latency_ms: Number.isFinite(b.latencyMs) ? Math.round(b.latencyMs) : null,
    error: cut(b.error, 1000),
    user_agent: cut(req.headers.get('user-agent'), 300),
    timings: b.timings && typeof b.timings === 'object' ? b.timings : null,
  };

  console.log(JSON.stringify({ type: 'leavebot_query', ...row, answer: cut(row.answer, 300) }));

  try {
    await ready();
    const q = sql();
    const r = await q`INSERT INTO query_logs
      (session_id, employee, question, primary_provider, provider_used, chat_model, fallback,
       fallback_reason, retrieval_mode, sources, answer, latency_ms, error, user_agent, timings)
      VALUES (${row.session_id}, ${row.employee}, ${row.question}, ${row.primary_provider},
       ${row.provider_used}, ${row.chat_model}, ${row.fallback}, ${row.fallback_reason},
       ${row.retrieval_mode}, ${JSON.stringify(row.sources)}::jsonb, ${row.answer},
       ${row.latency_ms}, ${row.error}, ${row.user_agent},
       ${row.timings ? JSON.stringify(row.timings) : null}::jsonb)
      RETURNING id`;
    return json({ ok: true, id: r[0].id });
  } catch (e) {
    console.error('leavebot_log_db_error', e.message);
    return json({ ok: false, error: e.message });
  }
}

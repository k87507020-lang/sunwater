import { sql, ready, isAdmin, json, cut } from '@/lib/db';

export const dynamic = 'force-dynamic';

function vec(v) {
  return Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'number') ? JSON.stringify(v) : null;
}

// 後台：分批寫入切塊（避免單次請求超過 Vercel 4.5MB 上限）
export async function POST(req, { params }) {
  if (!isAdmin(req)) return json({ error: 'unauthorized' }, 401);
  try {
    const { id } = await params;
    const docId = Number(id);
    const b = await req.json();
    const list = Array.isArray(b.chunks) ? b.chunks.slice(0, 50) : [];
    await ready();
    const q = sql();
    for (const c of list) {
      await q`INSERT INTO chunks (doc_id, ord, page_from, page_to, label, content, emb_openai, emb_gemini)
        VALUES (${docId}, ${c.ord}, ${c.page_from || null}, ${c.page_to || null}, ${cut(c.label, 120)},
                ${cut(c.content, 6000)}, ${vec(c.emb_openai)}::jsonb, ${vec(c.emb_gemini)}::jsonb)`;
    }
    await q`UPDATE documents SET chunk_count = (SELECT count(*) FROM chunks WHERE doc_id=${docId}) WHERE id=${docId}`;
    return json({ ok: true, inserted: list.length });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

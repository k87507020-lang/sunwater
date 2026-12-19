import { sql, ready, isAdmin, json, cut } from '@/lib/db';

export const dynamic = 'force-dynamic';

const TIERS = ['official', 'notice', 'faq'];

// 後台：文件清單（含未完成上傳的）
export async function GET(req) {
  if (!isAdmin(req)) return json({ error: 'unauthorized' }, 401);
  try {
    await ready();
    const q = sql();
    const rows = await q`SELECT d.id, d.name, d.tier, to_char(d.version_date,'YYYY-MM-DD') AS version_date,
      d.pages, d.chunk_count, d.emb_openai_model, d.emb_gemini_model,
      to_char(d.created_at AT TIME ZONE 'Asia/Taipei','YYYY-MM-DD HH24:MI') AS created_at,
      (SELECT count(*) FROM chunks c WHERE c.doc_id=d.id AND c.emb_openai IS NOT NULL)::int AS n_openai,
      (SELECT count(*) FROM chunks c WHERE c.doc_id=d.id AND c.emb_gemini IS NOT NULL)::int AS n_gemini
      FROM documents d ORDER BY d.id`;
    return json({ documents: rows });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// 後台：建立文件（之後再分批送切塊）
export async function POST(req) {
  if (!isAdmin(req)) return json({ error: 'unauthorized' }, 401);
  try {
    const b = await req.json();
    const name = cut(b.name, 200);
    if (!name) return json({ error: '缺少文件名稱' }, 400);
    const tier = TIERS.includes(b.tier) ? b.tier : 'official';
    const vd = /^\d{4}-\d{2}-\d{2}$/.test(b.version_date || '') ? b.version_date : null;
    await ready();
    const q = sql();
    const r = await q`INSERT INTO documents (name, tier, version_date, pages, emb_openai_model, emb_gemini_model, gemini_dim)
      VALUES (${name}, ${tier}, ${vd}, ${b.pages || null}, ${cut(b.emb_openai_model, 80)},
              ${cut(b.emb_gemini_model, 80)}, ${b.gemini_dim || null})
      RETURNING id`;
    return json({ id: r[0].id });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

// 後台：刪除文件（切塊一併刪除）
export async function DELETE(req) {
  if (!isAdmin(req)) return json({ error: 'unauthorized' }, 401);
  try {
    const id = Number(new URL(req.url).searchParams.get('id'));
    if (!id) return json({ error: '缺少 id' }, 400);
    await ready();
    const q = sql();
    await q`DELETE FROM documents WHERE id=${id}`;
    return json({ ok: true });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

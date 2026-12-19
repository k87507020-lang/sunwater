import { sql, ready, json } from '@/lib/db';

export const dynamic = 'force-dynamic';

// 提供給員工端：所有已完成的文件與切塊（含兩家向量），由瀏覽器自己做檢索
export async function GET() {
  try {
    await ready();
    const q = sql();
    const documents = await q`SELECT id, name, tier, to_char(version_date,'YYYY-MM-DD') AS version_date,
      pages, chunk_count, emb_openai_model, emb_gemini_model, gemini_dim
      FROM documents WHERE chunk_count > 0 ORDER BY id`;
    const chunks = await q`SELECT c.id, c.doc_id, c.ord, c.page_from, c.page_to, c.label, c.content,
      c.emb_openai, c.emb_gemini
      FROM chunks c JOIN documents d ON d.id = c.doc_id
      WHERE d.chunk_count > 0 ORDER BY c.doc_id, c.ord`;
    return json({ documents, chunks });
  } catch (e) {
    return json({ error: e.message }, 500);
  }
}

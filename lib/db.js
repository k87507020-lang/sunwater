import { neon } from '@neondatabase/serverless';

let _sql = null;
let _ready = null;

export function sql() {
  if (!_sql) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error('資料庫未設定：請在 Vercel 連接 Neon（會自動產生 DATABASE_URL）');
    _sql = neon(url);
  }
  return _sql;
}

// 第一次呼叫時自動建表，不需要手動跑 SQL
export async function ready() {
  if (!_ready) {
    _ready = (async () => {
      const q = sql();
      await q`CREATE TABLE IF NOT EXISTS documents (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        tier TEXT NOT NULL DEFAULT 'official',
        version_date DATE,
        pages INT,
        chunk_count INT NOT NULL DEFAULT 0,
        emb_openai_model TEXT,
        emb_gemini_model TEXT,
        gemini_dim INT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
      await q`CREATE TABLE IF NOT EXISTS chunks (
        id SERIAL PRIMARY KEY,
        doc_id INT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        ord INT NOT NULL,
        page_from INT,
        page_to INT,
        label TEXT,
        content TEXT NOT NULL,
        emb_openai JSONB,
        emb_gemini JSONB
      )`;
      await q`CREATE INDEX IF NOT EXISTS chunks_doc_idx ON chunks(doc_id)`;
      await q`CREATE TABLE IF NOT EXISTS query_logs (
        id BIGSERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        session_id TEXT,
        employee TEXT,
        question TEXT,
        primary_provider TEXT,
        provider_used TEXT,
        chat_model TEXT,
        fallback BOOLEAN DEFAULT false,
        fallback_reason TEXT,
        retrieval_mode TEXT,
        sources JSONB,
        answer TEXT,
        latency_ms INT,
        error TEXT,
        user_agent TEXT
      )`;
      await q`CREATE INDEX IF NOT EXISTS query_logs_time_idx ON query_logs(created_at DESC)`;
      // v2：分段耗時（向量／檢索／首字／生成）
      await q`ALTER TABLE query_logs ADD COLUMN IF NOT EXISTS timings JSONB`;
    })().catch((e) => {
      _ready = null;
      throw e;
    });
  }
  return _ready;
}

export function isAdmin(req) {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw) return false;
  return req.headers.get('x-admin-password') === pw;
}

export function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

export function cut(v, n) {
  if (v == null) return null;
  const s = String(v);
  return s.length > n ? s.slice(0, n) : s;
}

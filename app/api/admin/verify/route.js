import { isAdmin, json } from '@/lib/db';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  if (!process.env.ADMIN_PASSWORD) {
    return json({ ok: false, error: '尚未在 Vercel 設定 ADMIN_PASSWORD 環境變數' }, 500);
  }
  return isAdmin(req) ? json({ ok: true }) : json({ ok: false, error: '密碼錯誤' }, 401);
}

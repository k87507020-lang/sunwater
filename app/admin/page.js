'use client';

import { Fragment, useEffect, useState } from 'react';
import SettingsPanel from '../SettingsPanel';
import { loadSettings, TIER } from '@/lib/client/settings';
import { extractPdfPages } from '@/lib/client/pdf';
import { chunkPages, guessMeta } from '@/lib/client/chunk';
import { embedOpenAI, embedGemini, EMB } from '@/lib/client/providers';

const r5 = (v) => (v ? v.map((x) => Math.round(x * 1e5) / 1e5) : null);

export default function AdminPage() {
  const [pw, setPw] = useState('');
  const [authed, setAuthed] = useState(false);
  const [err, setErr] = useState('');
  const [settings, setSettings] = useState(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('docs');

  useEffect(() => {
    setSettings(loadSettings());
    const saved = sessionStorage.getItem('leavebot.admin') || '';
    if (saved) verify(saved);
  }, []);

  async function verify(p) {
    setErr('');
    const r = await fetch('/api/admin/verify', { method: 'POST', headers: { 'x-admin-password': p } });
    const j = await r.json().catch(() => ({}));
    if (r.ok) {
      setPw(p);
      setAuthed(true);
      sessionStorage.setItem('leavebot.admin', p);
    } else {
      setErr(j.error || '登入失敗');
      sessionStorage.removeItem('leavebot.admin');
    }
  }

  const api = (url, opts = {}) =>
    fetch(url, { ...opts, headers: { ...(opts.headers || {}), 'x-admin-password': pw, 'Content-Type': 'application/json' } });

  if (!settings) return null;

  if (!authed) {
    return (
      <div className="wrap" style={{ maxWidth: 420, paddingTop: 80 }}>
        <div className="card">
          <h2>管理後台登入</h2>
          <div className="field">
            <label>管理密碼（Vercel 環境變數 ADMIN_PASSWORD）</label>
            <input type="password" value={pw} onChange={(e) => setPw(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && verify(pw)} />
          </div>
          {err && <p className="errbox">{err}</p>}
          <div className="row">
            <button className="primary" onClick={() => verify(pw)}>登入</button>
            <a href="/" className="muted">回問答頁</a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="topbar">
        <div>
          <h1>請假條例機器人・管理後台</h1>
          <div className="sub">上傳／刪除 PDF、查看查詢 LOG</div>
        </div>
        <div className="row">
          <a href="/" className="muted">回問答頁</a>
          <button onClick={() => setOpen(true)}>API Key 設定</button>
          <button onClick={() => { sessionStorage.removeItem('leavebot.admin'); setAuthed(false); setPw(''); }}>登出</button>
        </div>
      </div>
      <div className="wrap" style={{ maxWidth: 1100 }}>
        <div className="tabs">
          <button className={tab === 'docs' ? 'on' : ''} onClick={() => setTab('docs')}>知識庫文件</button>
          <button className={tab === 'logs' ? 'on' : ''} onClick={() => setTab('logs')}>查詢 LOG</button>
        </div>
        {tab === 'docs' ? <Docs api={api} settings={settings} /> : <Logs api={api} />}
      </div>
      {open && <SettingsPanel settings={settings} onChange={setSettings} onClose={() => setOpen(false)} showEmployee={false} />}
    </>
  );
}

function Docs({ api, settings }) {
  const [docs, setDocs] = useState([]);
  const [file, setFile] = useState(null);
  const [meta, setMeta] = useState({ name: '', tier: 'official', version_date: '' });
  const [lines, setLines] = useState([]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);

  const say = (t) => setLines((l) => [...l, t]);

  async function refresh() {
    const r = await api('/api/admin/documents');
    const j = await r.json();
    if (r.ok) setDocs(j.documents);
    else say('讀取文件清單失敗：' + j.error);
  }
  useEffect(() => { refresh(); }, []);

  function pick(f) {
    setFile(f);
    setPreview(null);
    setLines([]);
    if (f) setMeta(guessMeta(f.name));
  }

  async function parseOnly() {
    if (!file) return;
    setBusy(true);
    setLines([]);
    try {
      say('解析 PDF 中…');
      const pages = await extractPdfPages(file);
      const res = chunkPages(pages);
      setPreview(res.chunks);
      say(`共 ${res.pages} 頁，切成 ${res.chunks.length} 段。請確認下方預覽。`);
      if (!pages.join('').trim()) say('⚠️ 這份 PDF 抓不到文字（可能是掃描圖檔），需要先做 OCR。');
      return res;
    } catch (e) {
      say('解析失敗：' + e.message);
    } finally {
      setBusy(false);
    }
  }

  async function upload() {
    if (!file) return;
    if (!settings.openaiKey && !settings.geminiKey) {
      say('⚠️ 沒有任何 API Key，只能建立關鍵字索引。建議先到「API Key 設定」填好兩組。');
    }
    setBusy(true);
    setLines([]);
    try {
      say('1/4 解析 PDF…');
      const pages = await extractPdfPages(file);
      const { chunks, pages: n } = chunkPages(pages);
      if (!chunks.length) throw new Error('沒有擷取到文字，可能是掃描圖檔');
      setPreview(chunks);
      say(`　共 ${n} 頁，切成 ${chunks.length} 段`);

      const texts = chunks.map((c) => `${meta.name}｜${c.label}\n${c.content}`);
      let eo = null, eg = null;
      if (settings.openaiKey) {
        say(`2/4 建立 OpenAI 索引（${EMB.openai.model}）…`);
        try { eo = await embedOpenAI(settings.openaiKey, texts); say('　OpenAI 索引完成'); }
        catch (e) { say('　⚠️ OpenAI 索引失敗：' + e.message); }
      } else say('2/4 略過 OpenAI（沒有 Key）');
      if (settings.geminiKey) {
        say(`3/4 建立 Gemini 索引（${EMB.gemini.model}）…`);
        try { eg = await embedGemini(settings.geminiKey, texts); say('　Gemini 索引完成'); }
        catch (e) { say('　⚠️ Gemini 索引失敗：' + e.message); }
      } else say('3/4 略過 Gemini（沒有 Key）');

      say('4/4 寫入資料庫…');
      const r = await api('/api/admin/documents', {
        method: 'POST',
        body: JSON.stringify({
          ...meta, pages: n,
          emb_openai_model: eo ? EMB.openai.model : null,
          emb_gemini_model: eg ? EMB.gemini.model : null,
          gemini_dim: eg ? EMB.gemini.dim : null,
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      const rows = chunks.map((c, i) => ({ ...c, emb_openai: r5(eo?.[i]), emb_gemini: r5(eg?.[i]) }));
      for (let i = 0; i < rows.length; i += 10) {
        const rr = await api(`/api/admin/documents/${j.id}/chunks`, { method: 'POST', body: JSON.stringify({ chunks: rows.slice(i, i + 10) }) });
        if (!rr.ok) throw new Error((await rr.json()).error);
        say(`　已寫入 ${Math.min(i + 10, rows.length)} / ${rows.length}`);
      }
      say(`✅ 完成：「${meta.name}」已加入知識庫${!eo && !eg ? '（僅關鍵字索引）' : ''}`);
      setFile(null);
      await refresh();
    } catch (e) {
      say('❌ 失敗：' + e.message + '（若文件清單出現「未完成」的項目，刪除後重新上傳即可）');
    } finally {
      setBusy(false);
    }
  }

  async function del(d) {
    if (!confirm(`確定刪除「${d.name}」？這份文件的所有切塊和索引都會一起刪除，無法復原。`)) return;
    const r = await api(`/api/admin/documents?id=${d.id}`, { method: 'DELETE' });
    if (!r.ok) alert('刪除失敗：' + (await r.json()).error);
    refresh();
  }

  return (
    <>
      <div className="card">
        <h2>上傳 PDF</h2>
        <p className="note">PDF 在你的瀏覽器裡解析、切塊、用你的 Key 建立兩家索引，只把「文字段落＋向量」存進資料庫，PDF 檔本身與 API Key 都不會上傳。</p>
        <div className="field">
          <input type="file" accept="application/pdf" onChange={(e) => pick(e.target.files?.[0] || null)} />
        </div>
        {file && (
          <>
            <div className="grid2">
              <div className="field">
                <label>文件名稱（回答時會引用）</label>
                <input value={meta.name} onChange={(e) => setMeta({ ...meta, name: e.target.value })} />
              </div>
              <div className="grid2">
                <div className="field">
                  <label>文件等級</label>
                  <select value={meta.tier} onChange={(e) => setMeta({ ...meta, tier: e.target.value })}>
                    {Object.entries(TIER).map(([k, v]) => <option key={k} value={k}>{v.rank}. {v.label}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label>版本日期</label>
                  <input type="date" value={meta.version_date} onChange={(e) => setMeta({ ...meta, version_date: e.target.value })} />
                </div>
              </div>
            </div>
            <p className="muted">文件說法衝突時：等級高的優先；同等級看版本日期，新的優先。</p>
            <div className="row">
              <button onClick={parseOnly} disabled={busy}>先預覽切塊</button>
              <button className="primary" onClick={upload} disabled={busy || !meta.name}>解析並加入知識庫</button>
              <span className="muted">
                索引：{settings.openaiKey ? 'OpenAI ✓' : 'OpenAI ✗'}・{settings.geminiKey ? 'Gemini ✓' : 'Gemini ✗'}
              </span>
            </div>
          </>
        )}
        {lines.length > 0 && <div className="logline" style={{ marginTop: 12 }}>{lines.join('\n')}</div>}
        {preview && (
          <details style={{ marginTop: 10 }}>
            <summary>切塊預覽（{preview.length} 段）</summary>
            {preview.map((c) => (
              <div key={c.ord} className="src">
                <b>#{c.ord + 1} {c.label}</b> <span className="muted">（第{c.page_from}{c.page_to !== c.page_from ? `-${c.page_to}` : ''}頁，{c.content.length} 字）</span>
                <div style={{ whiteSpace: 'pre-wrap' }}>{c.content}</div>
              </div>
            ))}
          </details>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
          <h2 style={{ margin: 0 }}>知識庫文件（{docs.length}）</h2>
          <button className="small" onClick={refresh}>重新整理</button>
        </div>
        {docs.length === 0 ? (
          <p className="muted">還沒有文件，請先上傳。</p>
        ) : (
          <table>
            <thead>
              <tr><th>文件</th><th>等級</th><th>版本日期</th><th>頁/段</th><th>索引</th><th>上傳時間</th><th></th></tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td>{d.name}{d.chunk_count === 0 && <span className="pill warn">未完成</span>}</td>
                  <td>{TIER[d.tier]?.label}</td>
                  <td>{d.version_date || '—'}</td>
                  <td>{d.pages} / {d.chunk_count}</td>
                  <td>
                    <span className={`pill ${d.n_openai ? 'ok' : ''}`}>OpenAI {d.n_openai ? '✓' : '✗'}</span>
                    <span className={`pill ${d.n_gemini ? 'ok' : ''}`}>Gemini {d.n_gemini ? '✓' : '✗'}</span>
                  </td>
                  <td>{d.created_at}</td>
                  <td><button className="small danger" onClick={() => del(d)}>刪除</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted" style={{ marginTop: 10 }}>要更新某份文件：先刪除舊的，再上傳新版。範疇不變，加減文件都不用改程式。</p>
      </div>
    </>
  );
}

function Logs({ api }) {
  const [data, setData] = useState({ total: 0, logs: [] });
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(null);

  async function load() {
    setErr('');
    const r = await api('/api/admin/logs?limit=300');
    const j = await r.json();
    if (r.ok) setData(j);
    else setErr(j.error);
  }
  useEffect(() => { load(); }, []);

  async function csv() {
    const r = await api('/api/admin/logs?format=csv');
    if (!r.ok) return alert('匯出失敗');
    const blob = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `leavebot-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const L = data.logs;
  const fb = L.filter((l) => l.fallback).length;
  const errs = L.filter((l) => l.error).length;
  const avg = L.length ? Math.round(L.reduce((s, l) => s + (l.latency_ms || 0), 0) / L.length / 100) / 10 : 0;
  const sec = (v) => (v == null ? '—' : (v / 1000).toFixed(1) + 's');
  const byProv = ['gemini', 'openai'].map((p) => {
    const rows = L.filter((l) => l.provider_used === p && l.timings);
    const mean = (k) => {
      const v = rows.map((r) => r.timings[k]).filter((x) => typeof x === 'number');
      return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
    };
    return { p, n: rows.length, first: mean('firstToken'), gen: mean('generate'), total: mean('total') };
  }).filter((x) => x.n);

  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
        <h2 style={{ margin: 0 }}>查詢 LOG（共 {data.total} 筆，顯示最近 {L.length} 筆）</h2>
        <div className="row">
          <button className="small" onClick={load}>重新整理</button>
          <button className="small primary" onClick={csv}>匯出全部 CSV</button>
        </div>
      </div>
      <p className="muted">
        備援切換 {fb} 次・錯誤 {errs} 次・平均耗時 {avg} 秒。LOG 長期存在 Neon；Vercel 的 Logs 頁面也能看到即時紀錄（搜尋 leavebot_query）。
      </p>
      {byProv.length > 0 && (
        <table style={{ marginBottom: 14, maxWidth: 560 }}>
          <thead><tr><th>模型供應商</th><th>次數</th><th>平均首字</th><th>平均生成</th><th>平均總計</th></tr></thead>
          <tbody>
            {byProv.map((x) => (
              <tr key={x.p}><td>{x.p === 'gemini' ? 'Gemini' : 'OpenAI'}</td><td>{x.n}</td><td>{sec(x.first)}</td><td>{sec(x.gen)}</td><td>{sec(x.total)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {err && <p className="errbox">{err}</p>}
      <table>
        <thead>
          <tr><th>時間</th><th>員工</th><th>問題</th><th>模型</th><th>檢索</th><th>耗時</th><th>狀態</th></tr>
        </thead>
        <tbody>
          {L.map((l) => (
            <Fragment key={l.id}>
              <tr onClick={() => setOpen(open === l.id ? null : l.id)} style={{ cursor: 'pointer' }}>
                <td style={{ whiteSpace: 'nowrap' }}>{l.time}</td>
                <td>{l.employee}</td>
                <td>{l.question}</td>
                <td>{l.provider_used ? `${l.provider_used} · ${l.chat_model}` : '—'}</td>
                <td>{l.retrieval_mode || '—'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {sec(l.latency_ms)}
                  {l.timings && <div className="muted">首字 {sec(l.timings.firstToken)}・向量 {sec(l.timings.embed)}</div>}
                </td>
                <td>
                  {l.error ? <span className="pill warn">錯誤</span> : <span className="pill ok">成功</span>}
                  {l.fallback && <span className="pill warn">備援</span>}
                </td>
              </tr>
              {open === l.id && (
                <tr>
                  <td colSpan={7} style={{ background: '#fafbfc' }}>
                    {l.timings && (
                      <p className="muted">
                        分段耗時：向量 {sec(l.timings.embed)}・檢索 {l.timings.search ?? '—'}ms・首字 {sec(l.timings.firstToken)}・生成 {sec(l.timings.generate)}・總計 {sec(l.timings.total)}（思考設定：{l.timings.thinking || '—'}）
                      </p>
                    )}
                    {l.fallback_reason && <p className="warnbox">備援原因：{l.fallback_reason}</p>}
                    {l.error && <p className="errbox" style={{ whiteSpace: 'pre-wrap' }}>{l.error}</p>}
                    {l.answer && <div style={{ whiteSpace: 'pre-wrap', marginBottom: 8 }}>{l.answer}</div>}
                    <div className="muted">
                      參考來源：{(l.sources || []).map((s) => `${s.doc} p.${s.page} ${s.label}（${s.score}）`).join('｜') || '無'}
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

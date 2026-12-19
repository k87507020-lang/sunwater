'use client';

import { useEffect, useRef, useState } from 'react';
import SettingsPanel from './SettingsPanel';
import { loadSettings, saveSettings, sessionId, TIER } from '@/lib/client/settings';
import { embedQuery, chat, NAME, pickModel, isModelGone } from '@/lib/client/providers';
import { prepareKB, search, buildContext, systemPrompt, pageText } from '@/lib/client/retrieve';

const SAMPLES = ['特休今年沒休完怎麼辦？', '補休多久之內要用完？', '事假要多早申請？', '平日加班 3 小時，加班費怎麼算？', '參加員工旅遊要請假嗎？'];

function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// 簡易 Markdown：粗體、標題、條列、差異提醒醒目標示
function md(text) {
  const lines = esc(text).split('\n');
  let html = '';
  let list = null;
  const close = () => { if (list) { html += `</${list}>`; list = null; } };
  for (let raw of lines) {
    let l = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    if (/^\s*[-*•]\s+/.test(l)) {
      if (list !== 'ul') { close(); html += '<ul>'; list = 'ul'; }
      html += `<li>${l.replace(/^\s*[-*•]\s+/, '')}</li>`;
    } else if (/^\s*\d+[.、]\s+/.test(l)) {
      if (list !== 'ol') { close(); html += '<ol>'; list = 'ol'; }
      html += `<li>${l.replace(/^\s*\d+[.、]\s+/, '')}</li>`;
    } else {
      close();
      if (!l.trim()) continue;
      if (l.includes('⚠️')) html += `<div class="warnline">${l.replace(/^#+\s*/, '')}</div>`;
      else if (/^#{1,4}\s/.test(l)) html += `<h3>${l.replace(/^#+\s*/, '')}</h3>`;
      else html += `<p>${l}</p>`;
    }
  }
  close();
  return html;
}

export default function ChatPage() {
  const [settings, setSettings] = useState(null);
  const [open, setOpen] = useState(false);
  const [kbState, setKb] = useState(null);
  const kb = kbState;
  const [kbErr, setKbErr] = useState('');
  const kbPromise = useRef(null);
  const [msgs, setMsgs] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const endRef = useRef(null);

  useEffect(() => {
    const s = loadSettings();
    setSettings(s);
    if (!s.geminiKey && !s.openaiKey) setOpen(true);
    loadKB();
  }, []);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [msgs, busy]);

  // 載入知識庫；回傳 Promise，提問時若還沒載完就等它，不會誤報「沒有文件」
  // （Neon 免費版閒置會休眠，第一次喚醒可能要幾秒）
  function loadKB() {
    if (kbPromise.current) return kbPromise.current;
    setKbErr('');
    kbPromise.current = (async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const r = await fetch('/api/kb', { cache: 'no-store' });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || r.statusText);
          const prepared = prepareKB(j);
          setKb(prepared);
          return prepared;
        } catch (e) {
          if (attempt === 1) {
            setKbErr('知識庫載入失敗：' + e.message);
            kbPromise.current = null;
            return null;
          }
          await new Promise((res) => setTimeout(res, 1500));
        }
      }
    })();
    return kbPromise.current;
  }

  async function ask(qText) {
    const q = (qText ?? input).trim();
    if (!q || busy || !settings) return;
    setInput('');
    const history = msgs.filter((m) => !m.error && !m.streaming).slice(-4).map((m) => ({ role: m.role, content: m.content }));
    const botId = Date.now() + Math.random();
    setMsgs((m) => [...m, { role: 'user', content: q }]);
    setBusy(true);

    const cur = { ...settings };
    const t0 = performance.now();
    const ms = (a, b) => Math.round(b - a);
    const timings = {};
    const keyOf = (p) => (p === 'openai' ? cur.openaiKey : cur.geminiKey);
    const order = [cur.primary, cur.primary === 'gemini' ? 'openai' : 'gemini'].filter((p) => keyOf(p));
    const log = {
      sessionId: sessionId(),
      employee: cur.employee || '未填寫',
      question: q,
      primaryProvider: cur.primary,
      fallback: false,
      fallbackReason: null,
      error: null,
    };
    const reasons = [];
    const notes = [];
    const patchBot = (patch) => setMsgs((m) => m.map((x) => (x.id === botId ? { ...x, ...patch } : x)));

    try {
      if (!order.length) throw new Error('還沒有設定 API Key，請按右上角「設定」');
      let kb = kbState;
      if (!kb) {
        setStage('知識庫載入中（資料庫喚醒可能要幾秒）…');
        kb = await loadKB();
      }
      if (!kb) throw new Error('知識庫載入失敗，請重新整理頁面再試一次');
      if (!kb.chunks.length) throw new Error('知識庫目前沒有文件，請管理者到後台上傳 PDF');

      // 1) 問題轉向量（問題太短時帶上前一題，讓追問也找得到）
      setStage('搜尋相關條文…');
      const prevQ = [...msgs].reverse().find((m) => m.role === 'user')?.content;
      const rq = q.length < 8 && prevQ ? `${prevQ} ${q}` : q;
      let qvec = null, embProvider = null;
      const tE = performance.now();
      for (const p of order) {
        if (!kb.has[p]) continue;
        try {
          qvec = await embedQuery(p, keyOf(p), rq);
          embProvider = p;
          break;
        } catch (e) {
          reasons.push(`${NAME[p]} 向量失敗：${e.message}`);
        }
      }
      timings.embed = ms(tE, performance.now());

      // 2) 檢索
      const tS = performance.now();
      const hits = search(kb, rq, qvec, embProvider);
      timings.search = ms(tS, performance.now());
      const mode = embProvider ? `向量(${NAME[embProvider]})+關鍵字` : '僅關鍵字';
      log.retrievalMode = mode;
      log.sources = hits.map((h) => ({ doc: h.c.doc.name, tier: h.c.doc.tier, page: h.c.page_from, label: h.c.label, score: Math.round(h.score * 1000) / 1000 }));

      // 3) 生成（串流）：主要供應商失敗就換另一家；模型下架就自動換一個可用的
      const sys = systemPrompt(kb.documents);
      const userMsg = hits.length
        ? `參考資料：\n${buildContext(hits)}\n\n同仁的問題：${q}`
        : `參考資料：（沒有找到相關段落）\n\n同仁的問題：${q}`;
      const convo = [...history, { role: 'user', content: userMsg }];
      let result = null, used = null, model = null, tFirst = null, tG = null;
      setMsgs((m) => [...m, { id: botId, role: 'assistant', content: '', streaming: true }]);

      for (const p of order) {
        const mKey = p === 'openai' ? 'openaiModel' : 'geminiModel';
        let m = cur[mKey];
        for (let attempt = 0; attempt < 2 && !result; attempt++) {
          setStage(`${NAME[p]}（${m}）回答中…`);
          tG = performance.now();
          tFirst = null;
          patchBot({ content: '' });
          try {
            result = await chat(p, keyOf(p), m, sys, convo, {
              fast: cur.fast !== false,
              onFirstToken: () => { tFirst = performance.now(); setStage(''); },
              onDelta: (t) => patchBot({ content: t }),
            });
            used = p;
            model = m;
          } catch (e) {
            reasons.push(`${NAME[p]}(${m}) 失敗：${e.message}`);
            if (attempt === 0 && isModelGone(e)) {
              try {
                const nm = await pickModel(p, keyOf(p));
                if (nm && nm !== m) {
                  notes.push(`${NAME[p]} 模型 ${m} 已無法使用，已自動改用 ${nm} 並存入設定`);
                  m = nm;
                  cur[mKey] = nm;
                  saveSettings(cur);
                  setSettings({ ...cur });
                  continue;
                }
              } catch {}
            }
            break;
          }
        }
        if (result) break;
      }
      if (!result) throw new Error('兩家模型都無法回答：\n' + reasons.join('\n'));

      const tEnd = performance.now();
      timings.firstToken = tFirst ? ms(tG, tFirst) : null;
      timings.generate = ms(tG, tEnd);
      timings.total = ms(t0, tEnd);
      timings.thinking = result.thinking;

      log.providerUsed = used;
      log.chatModel = model;
      log.fallback = used !== cur.primary;
      log.fallbackReason = reasons.length ? reasons.join('；') : null;
      log.answer = result.text;
      log.latencyMs = timings.total;
      log.timings = timings;

      patchBot({
        content: result.text,
        streaming: false,
        meta: { used, model, mode, fallback: log.fallback, reasons: [...notes, ...reasons], ms: timings.total, timings, hits },
      });
    } catch (e) {
      log.error = e.message;
      log.fallbackReason = reasons.join('；') || null;
      log.latencyMs = ms(t0, performance.now());
      log.timings = timings;
      setMsgs((m) => [...m.filter((x) => x.id !== botId), { role: 'assistant', content: e.message, error: true }]);
    } finally {
      setBusy(false);
      setStage('');
      fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(log), keepalive: true }).catch(() => {});
    }
  }

  if (!settings) return null;
  const hasKey = settings.geminiKey || settings.openaiKey;

  return (
    <>
      <div className="topbar">
        <div>
          <h1>請假條例機器人</h1>
          <div className="sub">
            {kb ? `知識庫 ${kb.documents.length} 份文件・${kb.chunks.length} 段` : kbErr ? '知識庫載入失敗' : '載入知識庫…'}
            {settings.employee && `・${settings.employee}`}
          </div>
        </div>
        <div className="row">
          <a href="/admin" className="muted">管理後台</a>
          <button onClick={() => setOpen(true)}>設定{!hasKey && ' ⚠️'}</button>
        </div>
      </div>

      <div className="wrap">
        {kbErr && <p className="errbox">{kbErr} <button className="small" onClick={() => loadKB()}>重試</button></p>}
        {kb && kb.documents.length > 0 && (
          <div className="card">
            <div className="muted" style={{ marginBottom: 6 }}>目前依據的文件（權威順序由上到下）</div>
            {[...kb.documents]
              .sort((a, b) => (TIER[a.tier]?.rank || 9) - (TIER[b.tier]?.rank || 9) || String(b.version_date).localeCompare(String(a.version_date)))
              .map((d) => (
                <div key={d.id} style={{ fontSize: 14 }}>
                  <span className={`pill ${d.tier === 'official' ? 'ok' : ''}`}>{TIER[d.tier]?.label}</span>
                  {d.name} <span className="muted">（{d.version_date || '未標示日期'}）</span>
                </div>
              ))}
          </div>
        )}

        {msgs.length === 0 && (
          <>
            <p className="muted">試試看這些問題：</p>
            <div className="chips">{SAMPLES.map((s) => <button key={s} onClick={() => ask(s)} disabled={busy}>{s}</button>)}</div>
          </>
        )}

        <div className="msgs">
          {msgs.map((m, i) =>
            m.role === 'user' ? (
              <div key={i} className="msg user">{m.content}</div>
            ) : m.streaming ? (
              <div key={i} className="msg bot">
                {m.content ? <div className="md" dangerouslySetInnerHTML={{ __html: md(m.content) }} /> : <span className="typing">{stage || '思考中…'}</span>}
              </div>
            ) : m.error ? (
              <div key={i} className="msg bot errbox" style={{ whiteSpace: 'pre-wrap' }}>{m.content}</div>
            ) : (
              <div key={i} className="msg bot">
                <div className="md" dangerouslySetInnerHTML={{ __html: md(m.content) }} />
                <div className="meta">
                  <span className="pill ok">{NAME[m.meta.used]} · {m.meta.model}</span>
                  {m.meta.fallback && <span className="pill warn">已切換備援</span>}
                  <span className="pill">檢索：{m.meta.mode}</span>
                  <span className="pill">總計 {(m.meta.ms / 1000).toFixed(1)} 秒</span>
                  {m.meta.timings && (
                    <span className="pill">
                      向量 {(m.meta.timings.embed / 1000).toFixed(1)}s・檢索 {m.meta.timings.search}ms・
                      {m.meta.timings.firstToken != null && `首字 ${(m.meta.timings.firstToken / 1000).toFixed(1)}s・`}
                      生成 {(m.meta.timings.generate / 1000).toFixed(1)}s
                    </span>
                  )}
                  {m.meta.reasons.length > 0 && <div style={{ marginTop: 4, color: 'var(--warn)' }}>{m.meta.reasons.join('；')}</div>}
                  <details style={{ marginTop: 6 }}>
                    <summary>參考來源（{m.meta.hits.length} 段）</summary>
                    {m.meta.hits.map((h, k) => (
                      <div key={k} className="src">
                        <b>{h.c.doc.name}</b>・{pageText(h.c)}・{h.c.label}
                        <span className="muted">（相關度 {h.score.toFixed(2)}）</span>
                        <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>{h.c.content}</div>
                      </div>
                    ))}
                  </details>
                </div>
              </div>
            )
          )}
          {busy && !msgs.some((m) => m.streaming) && <div className="typing">{stage || '思考中…'}</div>}
          <div ref={endRef} />
        </div>
      </div>

      <div className="composer">
        <div className="inner">
          <textarea
            value={input}
            placeholder="輸入你的請假或加班問題，Enter 送出（Shift+Enter 換行）"
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                ask();
              }
            }}
          />
          <button className="primary" onClick={() => ask()} disabled={busy || !input.trim()}>送出</button>
        </div>
      </div>

      {open && <SettingsPanel settings={settings} onChange={setSettings} onClose={() => setOpen(false)} />}
    </>
  );
}

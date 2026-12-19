// 瀏覽器直接呼叫 OpenAI / Gemini，Key 不經過我們的伺服器
const OA = 'https://api.openai.com/v1';
const GM = 'https://generativelanguage.googleapis.com/v1beta';

// 建索引與查詢必須用同一個 embedding 模型，所以這裡固定
export const EMB = {
  openai: { model: 'text-embedding-3-small' },
  gemini: { model: 'gemini-embedding-001', dim: 768 },
};

export const NAME = { openai: 'OpenAI', gemini: 'Gemini' };

async function fetchJSON(url, opts = {}, timeoutMs = 45000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const r = await fetch(url, { ...opts, signal: ac.signal });
    const txt = await r.text();
    let j = null;
    try { j = JSON.parse(txt); } catch {}
    if (!r.ok) {
      const msg = j?.error?.message || txt.slice(0, 200) || r.statusText;
      const e = new Error(`HTTP ${r.status}：${msg}`);
      e.status = r.status;
      throw e;
    }
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error(`逾時（${timeoutMs / 1000} 秒沒有回應）`);
    if (e instanceof TypeError) throw new Error('網路連線失敗：' + e.message);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

const oaHeaders = (key) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${key}` });
const gmHeaders = (key) => ({ 'Content-Type': 'application/json', 'x-goog-api-key': key });

// ---------- Embeddings ----------
export async function embedOpenAI(key, texts) {
  const out = [];
  for (let i = 0; i < texts.length; i += 64) {
    const j = await fetchJSON(`${OA}/embeddings`, {
      method: 'POST',
      headers: oaHeaders(key),
      body: JSON.stringify({ model: EMB.openai.model, input: texts.slice(i, i + 64) }),
    });
    j.data.sort((a, b) => a.index - b.index).forEach((d) => out.push(d.embedding));
  }
  return out;
}

export async function embedGemini(key, texts, taskType = 'RETRIEVAL_DOCUMENT') {
  const out = [];
  const m = EMB.gemini.model;
  for (let i = 0; i < texts.length; i += 50) {
    const batch = texts.slice(i, i + 50);
    const j = await fetchJSON(`${GM}/models/${m}:batchEmbedContents`, {
      method: 'POST',
      headers: gmHeaders(key),
      body: JSON.stringify({
        requests: batch.map((t) => ({
          model: `models/${m}`,
          content: { parts: [{ text: t }] },
          taskType,
          outputDimensionality: EMB.gemini.dim,
        })),
      }),
    });
    (j.embeddings || []).forEach((e) => out.push(e.values));
  }
  if (out.length !== texts.length) throw new Error('Gemini 向量數量不符');
  return out;
}

export function embedQuery(provider, key, text) {
  return provider === 'openai'
    ? embedOpenAI(key, [text]).then((v) => v[0])
    : embedGemini(key, [text], 'RETRIEVAL_QUERY').then((v) => v[0]);
}

// ---------- Chat（串流 + 降低思考） ----------
// 開啟串流連線：先檢查 HTTP 狀態，錯誤時讀出訊息
async function openStream(url, opts, firstByteMs = 30000) {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), firstByteMs);
  let r;
  try {
    r = await fetch(url, { ...opts, signal: ac.signal });
  } catch (e) {
    clearTimeout(t);
    if (e.name === 'AbortError') throw new Error(`逾時（${firstByteMs / 1000} 秒沒有回應）`);
    throw new Error('網路連線失敗：' + e.message);
  }
  clearTimeout(t);
  if (!r.ok) {
    const txt = await r.text().catch(() => '');
    let msg = txt.slice(0, 300);
    try { msg = JSON.parse(txt)?.error?.message || msg; } catch {}
    const e = new Error(`HTTP ${r.status}：${msg}`);
    e.status = r.status;
    throw e;
  }
  return r;
}

// 讀 Server-Sent Events，一次吐出一個 data 內容
async function* sseData(resp, idleMs = 45000) {
  const reader = resp.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    let timer;
    const idle = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('串流中斷（太久沒有新內容）')), idleMs); });
    const { value, done } = await Promise.race([reader.read(), idle]).finally(() => clearTimeout(timer));
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (line.startsWith('data:')) {
        const d = line.slice(5).trim();
        if (d && d !== '[DONE]') yield d;
      }
    }
  }
}

// 不同模型支援的「思考」參數不一樣：依序嘗試，被拒絕（HTTP 400）就換下一個，成功的組合記起來
const workingVariant = new Map();

async function withVariants(cacheKey, variants, isParamError, run) {
  const cached = workingVariant.get(cacheKey);
  const list = cached !== undefined ? [variants[cached], ...variants.filter((_, i) => i !== cached)] : variants;
  let lastErr;
  for (const v of list) {
    try {
      const out = await run(v);
      workingVariant.set(cacheKey, variants.indexOf(v));
      return out;
    } catch (e) {
      lastErr = e;
      if (!(e.status === 400 && isParamError(e.message))) throw e;
    }
  }
  throw lastErr;
}

function geminiVariants(model, fast) {
  if (!fast) return [null];
  if (/2\.5-pro/.test(model)) return [{ thinkingBudget: 128 }, null];
  if (/2\.5|2\.0|1\.5/.test(model)) return [{ thinkingBudget: 0 }, null];
  // Gemini 3 以後與 -latest 別名
  return [{ thinkingLevel: 'low' }, { thinkingBudget: 0 }, null];
}

export async function chatGemini(key, model, system, messages, { onDelta, onFirstToken, fast = true } = {}) {
  const contents = messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  return withVariants(`g:${model}:${fast}`, geminiVariants(model, fast), (msg) => /think/i.test(msg), async (thinking) => {
    const body = { systemInstruction: { parts: [{ text: system }] }, contents };
    if (thinking) body.generationConfig = { thinkingConfig: thinking };
    const r = await openStream(`${GM}/models/${model}:streamGenerateContent?alt=sse`, {
      method: 'POST', headers: gmHeaders(key), body: JSON.stringify(body),
    });
    let text = '', finish = null, block = null;
    for await (const d of sseData(r)) {
      let j;
      try { j = JSON.parse(d); } catch { continue; }
      const c = j?.candidates?.[0];
      if (c?.finishReason) finish = c.finishReason;
      if (j?.promptFeedback?.blockReason) block = j.promptFeedback.blockReason;
      const piece = (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
      if (piece) {
        if (!text) onFirstToken?.();
        text += piece;
        onDelta?.(text);
      }
    }
    text = text.trim();
    if (!text) throw new Error(`Gemini 回傳空白（${block || finish || 'unknown'}）`);
    return { text, thinking: thinking ? JSON.stringify(thinking) : 'default' };
  });
}

export async function chatOpenAI(key, model, system, messages, { onDelta, onFirstToken, fast = true } = {}) {
  const variants = fast ? [{ reasoning_effort: 'low' }, {}] : [{}];
  return withVariants(`o:${model}:${fast}`, variants, (msg) => /reasoning/i.test(msg), async (extra) => {
    const r = await openStream(`${OA}/chat/completions`, {
      method: 'POST',
      headers: oaHeaders(key),
      body: JSON.stringify({ model, stream: true, messages: [{ role: 'system', content: system }, ...messages], ...extra }),
    });
    let text = '';
    for await (const d of sseData(r)) {
      let j;
      try { j = JSON.parse(d); } catch { continue; }
      const piece = j?.choices?.[0]?.delta?.content || '';
      if (piece) {
        if (!text) onFirstToken?.();
        text += piece;
        onDelta?.(text);
      }
    }
    text = text.trim();
    if (!text) throw new Error('OpenAI 回傳空白');
    return { text, thinking: extra.reasoning_effort ? `reasoning_effort=${extra.reasoning_effort}` : 'default' };
  });
}

export function chat(provider, key, model, system, messages, opts) {
  return provider === 'openai'
    ? chatOpenAI(key, model, system, messages, opts)
    : chatGemini(key, model, system, messages, opts);
}

// ---------- 模型清單（讓使用者自己挑，避免模型改名就壞掉） ----------
export async function listOpenAIModels(key) {
  const j = await fetchJSON(`${OA}/models`, { headers: oaHeaders(key) });
  return (j.data || [])
    .map((m) => m.id)
    .filter((id) => /^(gpt|o\d|chatgpt)/.test(id) && !/(audio|realtime|tts|transcribe|image|search|embedding|codex|live)/.test(id))
    .sort();
}

export async function listGeminiModels(key) {
  const j = await fetchJSON(`${GM}/models?pageSize=1000`, { headers: gmHeaders(key) });
  return (j.models || [])
    .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/.test(m.name) && !/(image|tts|audio|live|embedding)/.test(m.name))
    .map((m) => m.name.replace('models/', ''))
    .sort();
}

// 模型下架或名稱錯誤時，從清單自動挑一個可用的（偏好快速、便宜的型號）
export async function pickModel(provider, key) {
  const list = provider === 'openai' ? await listOpenAIModels(key) : await listGeminiModels(key);
  const desc = (a, b) => b.localeCompare(a, 'en', { numeric: true });
  const tiers = provider === 'openai'
    ? [/luna/, /^gpt-[\d.]+-mini$/, /mini/, /^gpt-[\d.]+$/]
    : [/^gemini-flash-lite-latest$/, /flash-lite(?!.*(preview|exp))/, /^gemini-flash-latest$/, /flash(?!.*(preview|exp))/, /flash/];
  for (const re of tiers) {
    const hit = list.filter((m) => re.test(m) && !/\d{4}-\d{2}-\d{2}|\d{3,}$/.test(m)).sort(desc)[0];
    if (hit) return hit;
  }
  return list.sort(desc)[0] || null;
}

export function isModelGone(e) {
  return e?.status === 404 || /deprecat|not found|does not exist|not supported for generateContent/i.test(e?.message || '');
}

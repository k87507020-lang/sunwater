import { TIER } from './settings';
import { normalizeCJK } from './chunk';

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return null;
  let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    d += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? d / Math.sqrt(na * nb) : null;
}

const STOP = new Set(['怎麼', '麼辦', '什麼', '請問', '如何', '一下', '的話', '是不', '不是', '可以', '要多', '多早', '我要', '我的', '有沒', '沒有', '嗎？', '一定']);

export function grams(s) {
  const t = normalizeCJK(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ');
  const set = new Set();
  for (const w of t.split(' ')) {
    if (!w) continue;
    if (/^[a-z0-9]+$/.test(w)) {
      if (w.length > 1 || /\d/.test(w)) set.add(w);
      continue;
    }
    if (w.length === 1) set.add(w);
    for (let i = 0; i < w.length - 1; i++) {
      const g = w.slice(i, i + 2);
      if (!STOP.has(g)) set.add(g);
    }
  }
  return set;
}

export function prepareKB(kb) {
  const docs = new Map(kb.documents.map((d) => [d.id, d]));
  const chunks = kb.chunks.map((c) => ({ ...c, doc: docs.get(c.doc_id), g: grams(c.label + ' ' + c.content) }));
  const has = {
    openai: chunks.some((c) => c.emb_openai),
    gemini: chunks.some((c) => c.emb_gemini),
  };
  return { documents: kb.documents, chunks, has };
}

// 混合檢索：向量（有就用）70% + 關鍵字 30%；向量都失敗時只用關鍵字
export function search(kb, query, qvec, provider, k = 6) {
  const qg = grams(query);
  const field = provider === 'openai' ? 'emb_openai' : 'emb_gemini';
  const scored = kb.chunks.map((c) => {
    let hit = 0;
    qg.forEach((g) => { if (c.g.has(g)) hit++; });
    const kw = qg.size ? hit / qg.size : 0;
    const v = qvec ? cosine(qvec, c[field]) : null;
    const score = v != null ? 0.7 * v + 0.3 * kw : kw;
    return { c, kw, v, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const picked = scored.slice(0, k);
  // 每份文件最相關的那段也帶進來，才看得出不同文件之間的差異
  const top = picked[0]?.score || 0;
  const seen = new Set(picked.map((p) => p.c.doc_id));
  for (const s of scored) {
    if (picked.length >= k + 3) break;
    if (!seen.has(s.c.doc_id) && s.score >= top * 0.6 && s.score > 0) {
      picked.push(s);
      seen.add(s.c.doc_id);
    }
  }
  return picked.filter((p) => p.score > 0);
}

export function pageText(c) {
  return c.page_from === c.page_to || !c.page_to ? `第${c.page_from}頁` : `第${c.page_from}-${c.page_to}頁`;
}

export function buildContext(hits) {
  return hits
    .map((h, i) => {
      const d = h.c.doc;
      const t = TIER[d.tier] || TIER.official;
      return `[資料${i + 1}] 文件：${d.name}｜等級：${t.label}（權威順位 ${t.rank}）｜版本日期：${d.version_date || '未標示'}｜${pageText(h.c)}｜段落：${h.c.label}\n${h.c.content}`;
    })
    .join('\n\n');
}

export function systemPrompt(docList) {
  const today = new Date().toISOString().slice(0, 10);
  const docs = docList
    .map((d) => `- ${d.name}（${(TIER[d.tier] || TIER.official).label}，版本日期 ${d.version_date || '未標示'}）`)
    .join('\n');
  return `你是公司的「請假條例機器人」，回答同仁關於請假、加班、補休、特休等規定的問題。今天是 ${today}。

目前知識庫的文件：
${docs}

回答規則：
1. 只能根據使用者訊息中的「參考資料」回答，不可以自己補充法條或數字。參考資料沒有寫到的，就回答「目前的文件沒有寫到這一點，建議洽詢人力資源部」。
2. 文件權威順序：權威順位數字越小越優先（正式辦法 > 補充公告 > 輔助說明／FAQ）；同一順位時，版本日期較新的優先。若正式辦法本身寫明與 FAQ 不一致時以辦法為準，也要遵守。
3. 先用一兩句話給出結論（以最優先的文件為準），再補充必要細節。每個重點後面標出處，格式：【文件名稱 第X頁 第N條或QN】。
4. 如果不同文件對同一件事的說法不一致，一定要在最後加一段「⚠️ 版本差異提醒」：逐點列出每份文件怎麼寫（含版本日期），並說明以哪一份為準、原因是什麼，提醒同仁舊的說法已不適用。說法一致或只有一份文件提到時，不要加這一段。
5. 使用繁體中文，語氣親切、簡潔，使用條列讓同仁容易看懂。`;
}

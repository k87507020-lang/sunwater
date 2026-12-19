// 依「第 N 條」「QN」切塊；找不到條號時改用固定長度切塊
const NUM = '[0-9０-９一二三四五六七八九十百零]+';
const MARK_SRC = `(?:第\\s*${NUM}\\s*條|Q\\s*\\d+(?=[\\s　]|[^\\x00-\\x7F]))`;
const MARK_AT_LINE = new RegExp(`^[ \\t　]*${MARK_SRC}`, 'gm');
// 條號／題號／項次開頭的行不要跟上一行合併
const KEEP_BREAK = new RegExp(`\\n(?=[ \\t　]*(?:${MARK_SRC}|[0-9]+[.、]|[（(][0-9一二三四五六七八九十]+[）)]|[一二三四五六七八九十]+、))`);

// PDF 擷取出的中文常在句子中間斷行，把它接回去
// 很多中文 PDF 字型會吐出「康熙部首」相似字（⽇⽉⼈⼯），外觀一樣但編碼不同，會害搜尋找不到
// 部首補充區（U+2E80–2EFF）沒有標準對應，手動補常見的
const SUPP = { '⻑': '長', '⻝': '食', '⻄': '西', '⻘': '青', '⻆': '角', '⻤': '鬼', '⻩': '黃', '⻣': '骨', '⻲': '龜', '⻢': '馬', '⻨': '麥', '⻬': '齊', '⻭': '齒', '⻯': '龍', '⻓': '長', '⻔': '門', '⻜': '飛', '⻅': '見', '⻋': '車', '⻛': '風', '⻡': '首', '⻞': '頁', '⻦': '鳥', '⻰': '龍', '⺠': '民', '⺟': '母', '⺩': '王', '⻊': '足', '⻍': '辶' };
export function normalizeCJK(s) {
  return String(s).replace(/[\u2E80-\u2FDF]/g, (c) => SUPP[c] || c.normalize('NFKC'));
}

function cleanPage(raw) {
  const t = normalizeCJK(raw)
    .replace(/([\u3400-\u9fff])[ \t　]+(?=[\u3400-\u9fff])/g, '$1')
    .replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n');
  const lines = t.split('\n');
  let out = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (i === 0) { out = line; continue; }
    const prevEnd = out.slice(-1);
    const boundary = /[。！？：:；]$/.test(out) || !out.trim();
    const keep = KEEP_BREAK.test('\n' + line);
    if (boundary || keep) out += '\n' + line;
    else out += (/[A-Za-z0-9]$/.test(prevEnd) && /^[A-Za-z0-9]/.test(line) ? ' ' : '') + line;
  }
  return out.trim();
}

function pageAt(starts, offset) {
  let p = 0;
  for (let i = 0; i < starts.length; i++) if (starts[i] <= offset) p = i;
  return p + 1;
}

function slide(text, size, overlap) {
  const parts = [];
  for (let i = 0; i < text.length; i += size - overlap) {
    parts.push({ start: i, text: text.slice(i, i + size) });
    if (i + size >= text.length) break;
  }
  return parts;
}

export function chunkPages(rawPages) {
  const pages = rawPages.map(cleanPage);
  const starts = [];
  let full = '';
  pages.forEach((p) => {
    starts.push(full.length);
    full += p + '\n';
  });

  const idx = [];
  let m;
  MARK_AT_LINE.lastIndex = 0;
  while ((m = MARK_AT_LINE.exec(full))) idx.push(m.index);

  let segs = [];
  if (idx.length >= 2) {
    if (idx[0] > 0) segs.push({ start: 0, end: idx[0] });
    idx.forEach((s, i) => segs.push({ start: s, end: i + 1 < idx.length ? idx[i + 1] : full.length }));
  } else {
    segs = slide(full, 600, 100).map((p) => ({ start: p.start, end: p.start + p.text.length }));
  }

  const chunks = [];
  for (const s of segs) {
    const text = full.slice(s.start, s.end).trim();
    if (text.length < 6) continue;
    const firstLine = text.split('\n')[0].trim();
    const label = firstLine.length > 40 ? firstLine.slice(0, 40) + '…' : firstLine;
    const pieces = text.length > 900 ? slide(text, 700, 120) : [{ start: 0, text }];
    pieces.forEach((pc, k) => {
      chunks.push({
        ord: chunks.length,
        label: k === 0 ? label : `${label}（續 ${k}）`,
        content: pc.text.trim(),
        page_from: pageAt(starts, s.start + pc.start),
        page_to: pageAt(starts, s.start + pc.start + pc.text.length - 1),
      });
    });
  }
  return { chunks, pages: rawPages.length };
}

// 從檔名猜文件等級與版本日期，管理者可再修改
export function guessMeta(filename) {
  const name = filename.replace(/\.pdf$/i, '');
  const tier = /faq|問答|q&a|說明/i.test(name) ? 'faq' : /公告|補充/.test(name) ? 'notice' : 'official';
  const y = name.match(/(20\d{2})/);
  return { name, tier, version_date: y ? `${y[1]}-01-01` : '' };
}

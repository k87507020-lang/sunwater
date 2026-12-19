// API Key 與偏好只存在「這台電腦的這個瀏覽器」(localStorage)，不會送到伺服器
const KEY = 'leavebot.settings.v1';

export const DEFAULTS = {
  openaiKey: '',
  geminiKey: '',
  primary: 'gemini', // gemini 免費版當主力，失敗自動改用 OpenAI
  openaiModel: 'gpt-5.6-luna',
  geminiModel: 'gemini-flash-lite-latest',
  employee: '',
  v: 2,
  fast: true, // 快速模式：降低模型「思考」，回答快很多
};

export function loadSettings() {
  if (typeof window === 'undefined') return { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    // v2：舊版預設模型（已下架或較慢）換成新預設，Key 保留
    if ((saved.v || 1) < 2) {
      if (saved.openaiModel === 'gpt-5-mini') delete saved.openaiModel;
      if (saved.geminiModel === 'gemini-flash-latest') delete saved.geminiModel;
      saved.v = 2;
      localStorage.setItem(KEY, JSON.stringify({ ...DEFAULTS, ...saved }));
    }
    return { ...DEFAULTS, ...saved };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {}
}

export function clearKeys() {
  const s = loadSettings();
  s.openaiKey = '';
  s.geminiKey = '';
  saveSettings(s);
  return s;
}

export function sessionId() {
  try {
    let id = sessionStorage.getItem('leavebot.sid');
    if (!id) {
      id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      sessionStorage.setItem('leavebot.sid', id);
    }
    return id;
  } catch {
    return 'na';
  }
}

export const TIER = {
  official: { label: '正式辦法', rank: 1 },
  notice: { label: '補充公告', rank: 2 },
  faq: { label: '輔助說明／FAQ', rank: 3 },
};

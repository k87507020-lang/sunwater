'use client';

import { useState } from 'react';
import { saveSettings, clearKeys } from '@/lib/client/settings';
import { listOpenAIModels, listGeminiModels } from '@/lib/client/providers';

const EMPLOYEES = ['王小明（業務部）', '林美華（財務部）', '陳志豪（資訊部）', '張雅婷（人資部）', '李建宏（研發部）'];

export default function SettingsPanel({ settings, onChange, onClose, showEmployee = true }) {
  const [s, setS] = useState(settings);
  const [models, setModels] = useState({ openai: [], gemini: [] });
  const [msg, setMsg] = useState('');

  const set = (k, v) => setS((p) => ({ ...p, [k]: v }));

  async function loadModels(p) {
    setMsg('');
    try {
      const list = p === 'openai' ? await listOpenAIModels(s.openaiKey) : await listGeminiModels(s.geminiKey);
      setModels((m) => ({ ...m, [p]: list }));
      setMsg(`${p === 'openai' ? 'OpenAI' : 'Gemini'} 連線成功，共 ${list.length} 個模型可選`);
    } catch (e) {
      setMsg(`載入失敗：${e.message}`);
    }
  }

  function save() {
    saveSettings(s);
    onChange(s);
    onClose();
  }

  function wipe() {
    const n = clearKeys();
    setS((p) => ({ ...p, openaiKey: '', geminiKey: '' }));
    onChange({ ...s, openaiKey: '', geminiKey: '' });
    setMsg('已清除這個瀏覽器裡的兩組 Key');
    return n;
  }

  const modelField = (p, key, keyField) => (
    <div className="field">
      <label>{p === 'openai' ? 'OpenAI' : 'Gemini'} 對話模型</label>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        {models[p].length ? (
          <select value={s[key]} onChange={(e) => set(key, e.target.value)}>
            {!models[p].includes(s[key]) && <option value={s[key]}>{s[key]}</option>}
            {models[p].map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        ) : (
          <input value={s[key]} onChange={(e) => set(key, e.target.value.trim())} />
        )}
        <button className="small" disabled={!s[keyField]} onClick={() => loadModels(p)} style={{ whiteSpace: 'nowrap' }}>
          測試並載入清單
        </button>
      </div>
    </div>
  );

  return (
    <>
      <div className="drawer-bg" onClick={onClose} />
      <div className="drawer">
        <h2 style={{ marginTop: 0 }}>設定</h2>
        <p className="note">API Key 只存在這個瀏覽器（localStorage），不會上傳到伺服器，也不會寫進 LOG。換電腦或清除瀏覽器資料就要重新輸入。</p>

        {showEmployee && (
          <div className="field">
            <label>我是哪位員工（會記在 LOG）</label>
            <input list="emp-list" value={s.employee} placeholder="選擇或輸入名字" onChange={(e) => set('employee', e.target.value)} />
            <datalist id="emp-list">{EMPLOYEES.map((n) => <option key={n} value={n} />)}</datalist>
          </div>
        )}

        <div className="field">
          <label>Gemini API Key（免費版即可）</label>
          <input type="password" value={s.geminiKey} placeholder="AIza..." onChange={(e) => set('geminiKey', e.target.value.trim())} />
        </div>
        <div className="field">
          <label>OpenAI API Key</label>
          <input type="password" value={s.openaiKey} placeholder="sk-..." onChange={(e) => set('openaiKey', e.target.value.trim())} />
        </div>

        <div className="field">
          <label>主要使用（失敗時自動切到另一家）</label>
          <select value={s.primary} onChange={(e) => set('primary', e.target.value)}>
            <option value="gemini">Gemini 為主，OpenAI 備援</option>
            <option value="openai">OpenAI 為主，Gemini 備援</option>
          </select>
        </div>

        <div className="field">
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--ink)', fontSize: 14 }}>
            <input type="checkbox" checked={s.fast} onChange={(e) => set('fast', e.target.checked)} style={{ width: 'auto' }} />
            快速模式（降低模型思考，查規定通常不需要深度推理）
          </label>
        </div>

        {modelField('gemini', 'geminiModel', 'geminiKey')}
        {modelField('openai', 'openaiModel', 'openaiKey')}

        {msg && <p className={msg.includes('失敗') ? 'errbox' : 'note'}>{msg}</p>}

        <div className="row" style={{ marginTop: 16 }}>
          <button className="primary" onClick={save}>儲存</button>
          <button onClick={onClose}>取消</button>
          <button className="danger" onClick={wipe} style={{ marginLeft: 'auto' }}>清除 Key</button>
        </div>
      </div>
    </>
  );
}

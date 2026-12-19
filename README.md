# 請假條例機器人（RAG）

給員工問請假、加班、補休、特休規定的問答網站。PDF 由管理者在瀏覽器上傳，可以隨時增加或刪除，不用改程式。

## 架構重點

| 項目 | 做法 |
|---|---|
| PDF 解析 | 在**管理者的瀏覽器**裡完成（pdf.js），PDF 檔本身不上傳 |
| 知識庫 | 只存「文字段落＋向量」到 Neon，所有員工共用 |
| 索引 | 每段同時建 **OpenAI**（text-embedding-3-small）和 **Gemini**（gemini-embedding-001）兩份索引，再加關鍵字檢索保底 |
| API Key | 只存在**每個人自己的瀏覽器**（localStorage），瀏覽器直接呼叫 OpenAI／Gemini，不經過伺服器、不寫進 LOG |
| 備援 | 預設 Gemini 為主；失敗（額度用完、30 秒沒回應、模型錯誤）自動改用 OpenAI，可在設定切換主從。模型下架時會自動從清單挑一個可用的 |
| 速度 | 快速模式（降低模型思考）＋串流輸出；每則回答與 LOG 都記錄向量／檢索／首字／生成的分段耗時 |
| 文件衝突 | 每份文件標「等級」與「版本日期」。回答以等級高、日期新的為準，並在最後列出「⚠️ 版本差異提醒」 |
| LOG | 每次查詢寫入 Neon 的 `query_logs` 表（長期保存），同時寫到 Vercel Runtime Logs（即時查看）。後台可查看、匯出 CSV |

## 頁面

- `/`：員工問答頁。第一次使用先按「設定」填 Key 和員工名字。
- `/admin`：管理後台。上傳／刪除 PDF、查看 LOG、匯出 CSV。

## 部署步驟（GitHub + Vercel 免費版 + Neon 免費版）

1. 在 GitHub 建一個新的 repo，把這包檔案整包拖上去（`node_modules`、`.next` 不用）。
2. Vercel → **Add New → Project** → 選這個 repo → 直接 **Deploy**。第一次部署會成功，但還沒有資料庫。
3. 進入專案 → **Storage** → **Create Database** → 選 **Neon**（Serverless Postgres）→ 選 Free 方案 → 建好後按 **Connect Project** 連到這個專案。Vercel 會自動加上 `DATABASE_URL` 環境變數。
4. 專案 → **Settings → Environment Variables** → 新增 `ADMIN_PASSWORD`（後台密碼，自己設）。
5. **Deployments** → 最新一筆右邊「⋯」→ **Redeploy**，讓環境變數生效。
6. 範例檔在 `sample-pdfs/` 資料夾。打開 `https://你的網址/admin` → 輸入密碼 → 右上「API Key 設定」填兩組 Key → 上傳兩份 PDF：
   - 管理辦法 2026：等級選「正式辦法」，版本日期 2026-01-01
   - FAQ 2025：等級選「輔助說明／FAQ」，版本日期 2025-03-01
7. 打開首頁就可以問了。資料表在第一次呼叫 API 時自動建立，不用手動跑 SQL。

## 看 LOG

- **長期保存**：`/admin` →「查詢 LOG」分頁，點一列看完整回答、參考來源、備援原因；「匯出全部 CSV」可以用 Excel 開。
- **即時**：Vercel 專案 → **Logs**，搜尋 `leavebot_query`。免費版只保留約 1 小時，所以正式紀錄以 Neon 為準。
- 也可以在 Neon 主控台直接查：`SELECT * FROM query_logs ORDER BY created_at DESC;`

## 常見狀況

- **模型名稱錯誤（HTTP 404）**：到「設定」按「測試並載入清單」，從下拉選單挑一個現有模型。
- **Gemini 429**：免費版額度用完，系統會自動切到 OpenAI，LOG 會記「備援」。
- **更新文件**：在後台刪除舊的，再上傳新版。
- **換了 embedding 模型**：舊文件要刪掉重傳，因為新舊向量無法互相比對。
- **掃描版 PDF**：抓不到文字，要先做 OCR。

## 注意

- Gemini 免費版的輸入資料可能被 Google 用來改善產品，真實公司文件請改用付費方案。
- Vercel Hobby（免費版）限非商業用途。

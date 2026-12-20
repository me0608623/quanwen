# 券問草稿測試環境

僅供 `codex/repair-local-surveys` 的獨立測試專案，僅使用合成資料。會員驗證沿用既有流程。

## 預覽環境

- 未設定 `QW_TEST_*` 時，Render 預覽使用 PGlite，資料可供不同瀏覽器讀寫，服務重啟後清除。編輯器會顯示此限制。
- 持久化測試需另建空白 Supabase 專案。核對專案識別碼及費用，確認與正式專案無關。只在該專案用管理員的 psql 工作階段執行 `apps/api/src/deployment/bootstrap-preview.sql` 一次。以 psql 變數 `project_ref` 及 `preview_password` 傳入專案識別碼與隨機密碼，避免在命令列、歷史紀錄、日誌及 Git 中留下密碼。
- 限定 Render 預覽服務 `quanwen-api-survey-preview`。設定 `QW_TEST_PROJECT_REF`、`QW_TEST_POOLER`（Session pooler 主機名，連接埠 5432）、`QW_TEST_PASSWORD`（上述應用角色的密碼，至少 32 字元）。必要時用 `QW_TEST_CA` 傳入驗證伺服器用的 CA 憑證。
- 獨立產生 `QW_TEST_PII_KEY`（32 位元組小寫十六進位）、`QW_TEST_JWT_SECRET`（至少 48 字元）、`QW_TEST_DEMO_PASSWORD`（至少 16 字元，僅初次建立測試帳號使用）。持久化後須妥善保留加密金鑰。不要設定 `DATABASE_URL`、外寄郵件、正式金鑰或服務角色金鑰。
- 啟動時檢查分支、服務、TLS、資料庫角色、專用 schema 及管理員建立的唯讀識別資料。缺少設定時中止。首次啟動使用交易建表並建立範例，重啟不會重灌範例。透過預覽站 `/api/v1/preview-status` 確認儲存模式。
- 驗證備份時，僅針對獨立測試專案執行 `pg_dump -Fc -n qw_preview`，限制檔案權限並另行保管金鑰。以具相同角色的另一個空白測試庫執行 `pg_restore --exit-on-error`。比對兩端的版本數與草稿內容。請勿將備份匯入正式環境。

## 編輯行為

每位使用者有一個尚未建立問卷的工作區和每份可編輯問卷各自的紀錄，分別保留最近 30 版。停止輸入約 1.25 秒後同步。手動儲存前會先送出最新內容，建立問卷時帶入相容的編輯紀錄。同步或手動儲存發現其他版本時會暫停，需自行決定保留哪份內容。還原會清除條款確認狀態。此分頁的暫存最長保留 24 小時。

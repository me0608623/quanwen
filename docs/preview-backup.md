# 券問測試庫備份與還原演練

## 範圍

僅限分支 `codex/repair-local-surveys` 的獨立 Supabase 預覽專案。備份程式會檢查專案識別、受限角色和 schema，只匯出 `qw_preview`。排程、喚醒票據、Supabase Auth、物件儲存、外部圖片、環境變數和資料加密金鑰都在範圍外。還原目標固定為暫時建立的本機 PostgreSQL 17，不會寫回雲端。若要在其他主機重建服務，仍需要另外保管環境設定及應用程式的資料加密金鑰。

1. 使用 Node 22、PostgreSQL 17、使用者層級 systemd、flock 和既有的受限預覽連線工具。連線目錄為 `~/.local/share/quanwen-cloud-preview/ocjpoevqxedjglxarteh`，其中的 `pg` 必須使用預覽帳號、驗證伺服器憑證並支援 psql 與 pg_dump。一般測試流程不需要這些雲端憑證。
2. 後端啟動並檢查預覽庫身分後，會建立監控檢視表。由預覽庫管理員執行 `apps/api/src/deployment/preview-monitor-clock.sql`。它沿用已安裝的 `preview-reminder-clock.sql`，每五分鐘只檢查異常狀態有無變化，最近十分鐘內已發出喚醒請求時會等下一輪。通知在 Render 收到有效單次票據後由受限應用角色建立。
3. 先在專案根目錄執行 `node apps/api/scripts/preview-backup.cjs drill`。此命令只讀取雲端資料，在記憶體加密，驗證還原及損壞檔案的拒絕行為，不留備份。
4. 執行 `bash apps/api/scripts/install-preview-backup.sh` 安裝或更新本機程式副本，再執行 `systemctl --user start quanwen-preview-backup.service` 建立第一份備份。每日台北時間 03:15 排程，錯過時會在使用者服務下次啟動後補跑。電腦離線或關機期間無法新增備份。程式或 Node 路徑更新時請重新安裝。

## 檔案與驗證

- 每次以同一份唯讀 PostgreSQL 快照匯出資料和逐表筆數、內容摘要，封裝為 AES-256-GCM 檔案。透過獨立本機資料庫還原、逐表比對後才發布與輪替。比對涵蓋背景任務、歷史獎勵、錢包與帳本，保留最近 14 份。單次匯出緩衝區上限 256 MiB，超過會失敗並告警。
- 檔案放在 `~/.local/share/quanwen-preview-backup/`，金鑰放在 `~/.config/quanwen-preview-backup/backup.key`，權限 0600。兩者仍在同一台主機，尚無異地副本。遺失金鑰無法還原，請另用受控方式分開保管。不得提交到 Git。
- 手動重驗最新備份可執行 `node apps/api/scripts/preview-backup.cjs verify`。全程離線，會先檢查完整性。只有在一次性資料庫的建表階段才略過主機專屬的 pg_attver 屬性，原始備份與資料內容保持原樣。
- 管理中心顯示最近還原驗證與未解除的異常。同一事件只發一次站內通知。備份失敗、超過 26 小時未驗證、背景任務逾期 15 分鐘、待人工處理或測試退款超過 30 分鐘會觸發提醒。資料庫無法連線時，先看本機桌面警示和服務紀錄。先核對帳本、銀行測試訂單與工作狀態，避免直接重送款項。
- 查詢排程用 `systemctl --user list-timers quanwen-preview-backup.timer`，查看結果用 `journalctl --user -u quanwen-preview-backup.service -n 20`。停止排程用 `systemctl --user disable --now quanwen-preview-backup.timer`。只停用測試庫的異常喚醒可用 `SELECT cron.unschedule('quanwen-preview-monitor')`，不影響草稿提醒排程。

# 券問測試庫備份與還原演練

## 範圍

僅限分支 `codex/repair-local-surveys` 的獨立 Supabase 預覽專案。備份程式會檢查專案識別、受限角色和 schema，只匯出 `qw_preview`。排程、喚醒票據、Supabase Auth、物件儲存、外部圖片、環境變數和資料加密金鑰都在範圍外。還原目標固定為暫時建立的本機 PostgreSQL 17，不會寫回雲端。若要在其他主機重建服務，仍需要另外保管環境設定及應用程式的資料加密金鑰。

1. 使用 Node 22、PostgreSQL 17、使用者層級 systemd、flock 和既有的受限預覽連線工具。連線目錄為 `~/.local/share/quanwen-cloud-preview/ocjpoevqxedjglxarteh`，其中的 `pg` 必須使用預覽帳號、驗證伺服器憑證並支援 psql 與 pg_dump。一般測試流程不需要這些雲端憑證。
2. 後端啟動並檢查預覽庫身分後，會建立監控檢視表。由預覽庫管理員執行 `apps/api/src/deployment/preview-monitor-clock.sql`。它沿用已安裝的 `preview-reminder-clock.sql`，每五分鐘只檢查異常狀態有無變化，最近十分鐘內已發出喚醒請求時會等下一輪。通知在 Render 收到有效單次票據後由受限應用角色建立。
3. 先在專案根目錄執行 `node apps/api/scripts/preview-backup.cjs drill`。此命令只讀取雲端資料，在記憶體加密，驗證還原及損壞檔案的拒絕行為，不留備份。
4. 執行 `bash apps/api/scripts/install-preview-backup.sh` 安裝或更新本機程式副本，再執行 `systemctl --user start quanwen-preview-backup.service` 建立第一份備份。每日台北時間 03:15 排程，錯過時會在使用者服務下次啟動後補跑。電腦離線或關機期間無法新增備份。程式或 Node 路徑更新時請重新安裝。

## 檔案與驗證

- 每次以同一份唯讀 PostgreSQL 快照匯出資料和逐表筆數、內容摘要，封裝為 AES-256-GCM 檔案。透過獨立本機資料庫還原、逐表比對後才發布與輪替。比對涵蓋背景任務、歷史獎勵、錢包與帳本，保留最近 14 份。單次匯出緩衝區上限 256 MiB，超過會失敗並告警。
- 檔案放在 `~/.local/share/quanwen-preview-backup/`，金鑰放在 `~/.config/quanwen-preview-backup/backup.key`，權限 0600。排程僅將加密備份複製到私有 Drive 資料夾，金鑰不隨檔案上傳。遺失金鑰無法還原，請另用受控方式分開保管。不得提交到 Git。
- 手動重驗最新備份可執行 `node apps/api/scripts/preview-backup.cjs verify`。全程離線，會先檢查完整性。只有在一次性資料庫的建表階段才略過主機專屬的 pg_attver 屬性，原始備份與資料內容保持原樣。
- 管理中心顯示最近還原驗證與未解除的異常。同一事件只發一次站內通知。備份失敗、超過 26 小時未驗證、背景任務逾期 15 分鐘、待人工處理或測試退款超過 30 分鐘會觸發提醒。資料庫無法連線時，先看本機桌面警示和服務紀錄。先核對帳本、銀行測試訂單與工作狀態，避免直接重送款項。
- 查詢排程用 `systemctl --user list-timers quanwen-preview-backup.timer`，查看結果用 `journalctl --user -u quanwen-preview-backup.service -n 20`。停止排程用 `systemctl --user disable --now quanwen-preview-backup.timer`。只停用測試庫的異常喚醒可用 `SELECT cron.unschedule('quanwen-preview-monitor')`，不影響草稿提醒排程。

## 異地副本與復原

台北時間 03:15 的 systemd 計時器負責本機備份。此裝置的 Codex「券問預覽站每日異地備份驗證」排在 03:45，使用已連接的 Google Drive。排程需本機 Codex、網路及 Drive 授權可用。程式更新後重新安裝本機副本，換電腦時也要在新裝置重新設定排程。

1. 在安裝目錄以 Node 22 執行 `node ~/.local/share/quanwen-preview-backup/bin/preview-backup.cjs offsite`。程式只接受最新一份、26 小時內、權限受限的本機備份。重新做完整的離線還原後才輸出檔名、路徑、表數、位元組數與 SHA-256。自訂路徑、連結、驗證失敗或檔案逾期都會停止。
2. 只把該份 .qwb 存入使用者本人獨有的「券問 QuanWen｜預覽資料庫加密備份」。資料夾若開放共享，立即停止。已有同名檔案時只核對。上傳後比對雲端父資料夾、權限、大小及 SHA-256。Codex 僅在複製失敗時通知。管理中心的本機驗證時間不能代替雲端回讀紀錄。
3. 本機保留最近 14 份。Drive 不自動刪除，需留意可用空間。將金鑰另存至受控的離線位置，勿與備份放在同一雲端資料夾。失去原主機與唯一金鑰會導致無法解密。
4. 取回時以原始 `snapshot-<17 位數字>.qwb` 檔名下載到私人目錄，核對雲端 SHA-256 後執行 `node apps/api/scripts/preview-backup.cjs verify /完整路徑/原檔名.qwb`。使用本機金鑰驗證檔案完整性並在暫存 PostgreSQL 逐表比對。此命令不會覆蓋正在使用的資料庫。

每週一在每日異地核對成功後，從 Drive 依同一份檔案 ID 下載本次加密副本，核對大小和 SHA-256，再把私密暫存檔的絕對路徑傳給 `preview-backup.cjs verify`。離線還原的表數須與當日 `offsite` 一致。清理範圍僅含本次的下載副本與空暫存目錄。失敗時通知，切勿用同名本機來源代替下載檔。

## 每次預覽更新的還原演練

於 apps/api 依序執行 `bash scripts/isolated-postgres.sh stress 40 pilot drill` 及 `bash scripts/isolated-postgres.sh stress 1000 replicas drill`。兩輪均只接受新建的本機 Unix socket 和測試帳號。壓測完成後在同一個暫時叢集以 pg_dump 與 pg_restore 建立獨立資料庫，逐表比較列數與排序後的內容摘要，檢查佇列及核銷表也在清單中，結束後清除。這項演練覆蓋本次程式建立的合成資料。現有每日加密備份和異地副本的完整性仍各自獨立驗證。

## 異地核對紀錄與復原判定

每日排程使用 `offsite-index.cjs`。在安裝目錄的 bin 下執行 `node offsite-index.cjs health` 可查看最近通過異地核對及雲端回讀還原的**快照時間**與還原表數。記錄保存在備份主機的私人目錄 offsite，檔案權限 0600。切勿提交紀錄或公開檔案 ID。

1. 從本次成功的 offsite 結果依序取 name、sha256、size、tables。用 `node offsite-index.cjs lookup "$name" "$sha256" "$size" "$tables"` 確認狀態。各動作使用相同參數，bind、verified 及 restored 於最後加同一個 Drive 檔案 ID。
2. 限定私有資料夾及唯一擁有者權限。查同名檔，再核對索引。若已綁定，一律直接查該 ID。若尚未綁定且已有同名檔，須先核實唯一性、父資料夾、檔名、檔案類型、權限、長度與摘要，才可保留該筆並綁定。僅在索引為 new 且精確搜尋無同名檔時，以 reserve 成功取得唯一上傳資格。上傳成功立即 bind，重新核實後才記 verified。
3. 若停在 reserve 而查無檔案，視為上傳結果不明，停止並通知管理者核查。若同名多檔、資料有差異、憑證無法確認或任何步驟失敗，保留現有紀錄，不覆寫、不重傳。週一自同一 ID 下載、隔離還原、核對並清理暫存成功後才記 restored。
4. 每日本機備份完成後只回傳已驗證的快照時間、還原表數與回報時間。監控門檻為 50 小時未核對或 8 天未完成雲端回讀。異地作業失敗另由原排程即時回報。安裝新版時先讓預覽後端完成監控資料表更新，再用安裝版 `preview-backup.cjs publish-health` 同步狀態。
5. 異常時先停止自動補發及寫入。以核對通過的最新副本進行隔離還原，檢查題目、答卷、AI 報告、外部活動與樣本、背景工作、優惠券、問幣和雙式分錄。舊檔可使用 verify，不能據此推斷含有新版所有資料表。確認可復原時間點、後續差額及未完成任務，再由負責人決定是否切換。驗證程序不會切換服務或寫回雲端。

# 券問預覽站的 AI 調度與比較

只在 Render 的 `quanwen-api-survey-preview`、分支 `codex/repair-local-surveys` 使用。設定都在後端。請勿把金鑰放入瀏覽器端環境變數、原始碼、問卷、日誌或截圖。

## 設定供應商

| 供應商 | 後端設定 | 用途 |
| --- | --- | --- |
| Z.ai | 保留既有 `ZAI_API_KEY` | 使用者選擇 GLM-4.7-Flash 或 GLM-4.5-Flash |
| Cloudflare | `CLOUDFLARE_ACCOUNT_ID`、`CLOUDFLARE_AI_API_TOKEN`、`CLOUDFLARE_AI_FREE_PLAN=1` | [Qwen3.8 27B](https://developers.cloudflare.com/workers-ai/models/qwen3.8-27b/) 備援及合成評測 |
| OpenRouter | `OPENROUTER_API_KEY` | [GLM 5.3 免費版](https://openrouter.ai/z-ai/glm-5.3%3Afree) 備援及合成評測 |
| NVIDIA | `NVIDIA_API_KEY`、`NVIDIA_INTERNAL_EVAL=1`，並要求 `QUANWEN_PREVIEW=1` | [Nemotron 3.5 Lightning](https://build.nvidia.com/nvidia/nemotron-3.5-lightning-30b-a3b/apireference) 僅作合成評測 |
| DeepSeek | 不設定 | 保留付費擴充位置，沒有發送請求的路徑 |

1. 先確認 Cloudflare 帳戶採用 [Workers Free](https://developers.cloudflare.com/workers-ai/platform/pricing/)，才設免費旗標。旗標是管理者聲明，程式不會查詢帳單。升級方案前請先停用旗標。使用[帳戶限定的 Workers AI 權杖](https://developers.cloudflare.com/workers-ai/get-started/rest-api/)，僅需 Workers AI 的 Read 和 Edit。
2. 使用獨立的 OpenRouter 金鑰。請求固定使用 `:free` 模型，[路由設定](https://openrouter.ai/docs/guides/routing/provider-selection)要求輸入與輸出單價為零、拒絕資料收集並排除 NVIDIA。若沒有符合要求的端點，保留限制。
3. 確認 NVIDIA 帳戶本人已完成必要的授權。啟用內部評測後，合成測試會使用該帳戶的額度。
4. 只重新部署預覽後端。到 `/admin/ai-usage` 查看「運行效能」。顯示「已設定」表示環境設定齊全。請以成功請求和有效評測批次確認服務可用。若需停用，移除對應金鑰或啟用旗標並重新部署。撤銷不用的金鑰。

## 調度規則

問卷草稿、題目重生、改善建議、檢核題、上架預審與彙總分析先嘗試所選 GLM，失敗時依序嘗試 Cloudflare、GLM-4.5-Flash（首選已是 4.5 時略過）、OpenRouter。略過未啟用或冷卻中的供應商。僅使用原有 GLM 時保留既有長任務備援。傳給新供應商的洞察不含開放題回答範例。實際逐筆品質判定和問幣發放不使用新增的供應商。

檢核題每次雲端請求最多 8 秒，整輪最多 19 秒。無法取得有效情境時改用伺服器題庫，也可在編輯器按「本地題庫」直接出題。這仍需要連線至券問後端。已儲存 5 至 19 題提供 1 題，20 題起最多 2 題，49 題只剩 1 個名額，50 題無法新增。勾選、套用後由作者儲存。

## 驗收指標

- 「運行效能」排除快取，回應成功率以服務回傳結果的次數除以請求次數。平均和 P95 耗時只採成功請求。限流次數使用新版本紀錄的 HTTP 429。成功回應仍可能無法通過題型或結構驗證。
- 「審核準確度」使用同一組 1,020 筆合成案例，每個模型分成 51 批，每批 20 筆，失敗最多共嘗試 3 次。背景工作會優先讓實際審核執行。每個模型獨立記錄，評測失敗不會借用其他模型的結果。測試會消耗供應商配額。原有前 300 筆的識別碼、順序及分批不變，另加 720 筆繁中配對案例。每對採相同作答時間與檢核訊號，避免僅從時間猜出標籤。
- 校準表以 80 分為基準，另列 90 分情境的誤退、誤放和人工複核量。90 分只用於比較，不自動改變發獎或退件條件。比較時須同時檢查已完成筆數和人工比例。
- 管理員可查看模型近期失敗數與剩餘冷卻時間。多供應商調度遇到限流或逾時先冷卻至少 45 秒，連續三次其他可恢復錯誤則冷卻 60 秒。健康狀態按執行個體分開，不儲存回答或錯誤原文。
- 自動判定準確率只計有明確標籤且由模型直接判定的案例。比較時同時看自動判定占比、有效樣本數、正常誤退及異常漏判。沒有樣本時不推算準確率。合成標籤、人工盲標與近期真人複核結果分開顯示。

## 在本機驗證供應商

在獨立測試目錄使用 Node 22 和專案指定的 pnpm。執行 `pnpm --filter api build` 後，以下檢查直接使用編譯後的程式，不啟動網站，不連線資料庫。

- `node scripts/check-preview-ai.mjs` 只列出目前環境的模型與設定狀態，不送出請求。它不會自動讀取 Render 或 .env，`configured` 只表示本機設定齊全。
- `node --test scripts/check-preview-ai.test.mjs` 使用假金鑰與模擬回覆，檢查路由限制、個別金鑰、固定答案和錯誤處理。預覽分支的 GitHub Actions 會在編譯與網站測試通過後執行。
- 如要實測，請先在本機測試環境安全注入上表的個別測試憑證及旗標。請勿把金鑰當作指令參數。每次只選一個供應商執行以下指令，會消耗該帳戶的一次推論額度。

```sh
QUANWEN_PREVIEW=1 node scripts/check-preview-ai.mjs --live cloudflare
QUANWEN_PREVIEW=1 node scripts/check-preview-ai.mjs --live openrouter
QUANWEN_PREVIEW=1 node scripts/check-preview-ai.mjs --live nvidia
```

實測只送出評測題庫的前 20 筆合成案例，標準答案留在本機。程式不重試、不切換供應商，也不寫入後台分數。缺少設定、限流、連線失敗或回覆不完整都會回傳非零結束碼。成功代表收到格式正確的整批結果，`correct / decided` 是該批自動判定的準確率，`decided` 為零時不能計算。完整比較請以後台 1,020 筆評測和有效樣本數為準。

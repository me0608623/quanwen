# 券問會員使用 Google 與 LINE 登入

這份設定用於 quanwen.tw 的會員模式。可以先開一個平台，另一個平台等申請完成後再開。原有的電子郵件與密碼登入持續可用。

## 申請與設定

1. 使用券問團隊可長期管理的帳號建立應用程式，設定支援信箱、品牌、首頁與隱私權說明。先在隔離環境測試。依 [Google 測試對象說明](https://support.google.com/cloud/answer/15549945?hl=en)，券問的基本登入範圍符合測試名單例外。External + Testing 無法保證只有指定帳號能登入。若要限制測試人員，請在網站端另做存取限制，或使用隔離環境測試。LINE 在 Developing 時則限該頻道的 Admin 或 Tester，須使用已連結的 LINE 帳號。
2. 在 [Google Cloud](https://console.cloud.google.com/auth/clients) 建立 OAuth 用戶端，選網頁應用程式，將下表中的 Google 網址加入已授權的重新導向 URI。依 [Google OpenID Connect](https://developers.google.com/identity/openid-connect/openid-connect) 設定同意畫面及測試使用者。請求範圍為 `openid email`。會員識別依據為已驗證的 `sub`。
3. 在 [LINE Developers Console](https://developers.line.biz/console/) 選擇券問的 Provider，建立 LINE Login Channel 並啟用 Web app。在 LINE Login 設定中填入下表的 Callback URL。開發期間先用具有測試資格的帳號驗收。依 [LINE Login 網頁整合指南](https://developers.line.biz/en/docs/line-login/integrate-line-login/) 使用 `openid`，無須申請讀取 LINE 信箱。
4. 使用下列完整網址，保留大小寫且不加結尾斜線。由網站接收回呼，API 負責交換授權碼與驗證身分。請勿填 Render、Vercel 預覽或本機網址。

| 平台 | 正式回呼網址 |
| --- | --- |
| Google | `https://quanwen.tw/api/v1/auth/google/callback` |
| LINE | `https://quanwen.tw/api/v1/auth/line/callback` |

## 只在 Render 後端設定

在券問 API 服務的 Environment 設定以下變數。Secret 直接存進服務的機密設定，勿放入聊天、截圖、Git、Vercel 前端或 NEXT_PUBLIC 變數。測試和正式站應分開使用不同憑證。

| 變數 | 來源 |
| --- | --- |
| `QW_MEMBER_OAUTH_ORIGIN` | `https://quanwen.tw` |
| `QW_MEMBER_GOOGLE_CLIENT_ID` | Google 網頁應用程式的 Client ID |
| `QW_MEMBER_GOOGLE_CLIENT_SECRET` | 同一個 Google 用戶端的 Client secret |
| `QW_MEMBER_LINE_CHANNEL_ID` | LINE Login 的 Channel ID |
| `QW_MEMBER_LINE_CHANNEL_SECRET` | 同一個 LINE Login 的 Channel secret |

保留既有的 QW_CLOSED_BETA、JWT_SECRET 與會員寄信設定 QW_MEMBER_MAIL_KEY。電子郵件註冊和補驗聯絡信箱需要寄信。Google 和 LINE 免密碼註冊本身不寄信。原本開發版的 GOOGLE_* 與 LINE_* 變數在會員模式啟動時會被清除。會員版使用上表五項設定，由 QW_MEMBER_OAUTH_ORIGIN 自動組成兩條回呼網址，無須另外設定 GOOGLE_CALLBACK_URL 或 LINE_CALLBACK_URL。

本機若登記 http://localhost:3001 的回呼，3001 必須由會員版 Web 接收，並將請求交給隔離的會員 API。一般 pnpm dev 的 3001 是另一套開發版 API。請勿將正式密鑰寫入專案根目錄的 .env。

## 先驗收，再公開

填入兩個 Secret 前，先在 Render API 設定 QW_MEMBER_OAUTH_TEST_EMAIL 為指定 Google 測試信箱，並讓 LINE 保持 Developing。此時一般頁面隱藏新登入按鈕。Google 登入、註冊及綁定均由後端檢查 Google 驗證過的信箱。LINE 由平台限制頻道的 Admin 或 Tester。請勿在此階段發布 LINE 頻道。

驗收時在同一個分頁開啟[註冊頁](https://quanwen.tw/auth/register?oauthTest=1)、[登入頁](https://quanwen.tw/auth/login?oauthTest=1) 或[個人資料](https://quanwen.tw/account?oauthTest=1)。參數只控制按鈕顯示，沒有授權功能。使用 oauthTest=0 可收起按鈕。確認可以對外開放後，依平台流程發布，移除 QW_MEMBER_OAUTH_TEST_EMAIL 整個變數並重新部署，勿只清空內容。

## 會員與資料

- **舊會員**先用原方式登入並驗證信箱，在「個人資料 → 登入方式」輸入目前的券問密碼，選擇要綁定的第三方帳號。每位會員每個平台限綁一個身分，每個身分也限綁一位會員。相同信箱不會觸發合併。解除綁定須再確認密碼，並會撤銷其他裝置的會員登入。
- **新會員**按下 Google 或 LINE 按鈕代表同意畫面上的條款與隱私政策。首次授權會建立會員並直接登入，之後使用相同平台帳號會回到同一會員。註冊與登入頁共用這個流程。免密碼會員不建立券問密碼，不能透過忘記密碼設定密碼。
- **聯絡信箱**依 [Google 身分驗證說明](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token) 僅採用已驗證且由 Google 管理的 Gmail 或 Workspace 信箱。若信箱已註冊，請先登入原會員再綁定。LINE 不要求信箱。無信箱時內部以隨機的 @oauth.invalid 保留地址滿足唯一欄位限制，不作寄信用途。個人資料可另外驗證聯絡信箱，驗證碼 30 分鐘有效，限試五次。發布、交卷、兌換仍須驗證信箱。
- **帳號管理**免密碼會員可先用要保留的登入方式再次確認身分，五分鐘內限目前工作階段操作一次綁定、解除綁定或停用。至少保留一個可用的登入方式。停用後以原帳號嘗試登入，再選擇申請人工複核並重新授權。若無法登入原平台，須先向該平台復原帳號或改用已綁定的另一平台。
- **後端紀錄**沿用 users.id、兩種角色資料、錢包與問卷紀錄。新會員只有一個零餘額錢包。member_identities 以平台與識別碼摘要對應會員 ID，記錄綁定、確認與最近第三方登入時間。會員登入裝置沿用 member_sessions。第三方密碼、授權權杖、頭像、原始識別碼與平台回傳的信箱不寫入綁定表。
- **短期資料**使用 member_oauth_flows 保存驗證所需的 state、nonce、PKCE verifier、瀏覽器憑證摘要、角色、問卷識別碼及綁定工作階段等。授權流程有效五分鐘。逾時立即失效，下一次啟動授權時清理。回呼經過的代碼及 Cookie 不得記錄至分析工具或複製到客服工單。

## 發布、驗收與暫停

1. 確認備份可還原，依專案發布程序部署 API 與 Web。API 啟動時在現有資料庫鎖內增補授權用途欄位以及身分確認、聯絡信箱驗證資料表，保留會員資料。先不設定平台密鑰，確認舊有信箱登入、個人資料和密碼重設正常。
2. 分別啟用已設定測試人員的平台。查看 `GET https://quanwen.tw/api/v1/members/social/providers` 的 providers，只應列出已設定的平台。此清單只代表設定齊備，仍須真實帳號完成授權。
3. 用測試帳號完成新註冊、驗證、登出和再次登入。再綁定第二個平台，核對會員 ID、問卷與問幣一致。測試從分享問卷登入、拒絕授權、逾時、跨裝置登出及解除綁定。另在手機瀏覽器和 LINE App 跳轉後確認可回到原瀏覽器。
4. 要暫停某個平台，在後端移除該平台的 Secret 並重新部署。已綁定的關係仍保留，有密碼的會員可使用信箱登入及解除綁定。若免密碼會員僅綁定該平台，暫停後將無法重新登入，請先確認影響範圍。暫停平台不會自動撤銷所有已建立的券問工作階段。

本機回歸測試可執行以下指令，使用隔離資料與模擬平台回應，無須操作正式帳號。

```sh
pnpm --filter api exec vitest run src/deployment/member-social.integration.test.ts src/auth/oauth.integration.test.ts
pnpm --filter web exec vitest run src/lib/member-social-relay.test.ts
```

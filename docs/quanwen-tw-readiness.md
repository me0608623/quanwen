# quanwen.tw 上線前檢查

2026-12-22 檢查當下，三台權威 DNS 均未提供根網域 A、AAAA、MX 記錄，www 查詢回覆 NXDOMAIN。網域已有委派。此文件僅供準備，沒有異動名稱伺服器、網站服務、Git 主分支或正式資料庫。

## 先公開介紹頁

- 可先在獨立專案準備靜態介紹頁，保留發問卷與填問卷兩個入口的介紹，清楚標註封閉測試中。避免提供尚未開放的發獎、付款、填答、測試登入或管理入口。先驗證介紹頁完全沒有連到預覽 API 或測試資料庫。
- 若沿用既有正式專案，先確認目前對外顯示的版本。直接把網域加到該專案可能會公開該專案既有的正式部署。不可把測試分支或測試帳號直接公開。
- 經授權才在確認過的 Vercel 專案加入 quanwen.tw 及 www.quanwen.tw。建議以前者為主站，後者導向主站並保留路徑與查詢參數。
- 在原 DNS 管理商照 Vercel 專案當下提供的記錄配置根網域 A、www 的 CNAME，以及必要的驗證記錄。保留既有 NS、郵件及其他驗證記錄。不要套用別的專案提供的值。參考 [Vercel 自訂網域設定](https://vercel.com/docs/domains/working-with-domains/add-a-domain)。
- 以權威 DNS 與公共解析結果再次確認。用外部瀏覽器分別核對兩個 HTTPS 網址的憑證、重新導向與實際頁面內容。先確認條款與隱私頁的 legal@quanwen.tw、privacy@quanwen.tw 有可用收件信箱或改成已驗證管道。寄件服務與收件信箱須分開驗收。

## 開放平台前

- 確認正式環境 NEXT_PUBLIC_API_URL 指向正式 API。apps/web/src/app/api/v1/[...path]/route.ts 是預覽專用代理。檢查 WEB_URL 與 CORS_ORIGINS 僅包含預期來源，核對分享網址和郵件連結。會員登入另案處理。
- apps/api/src/db/work-queue.ts、responses/fill-draft.store.ts、admin/calibration.ts 等目前在預覽或記憶體測試模式啟用。先準備正式可用的功能設定、權限與可逆的結構遷移，在隔離副本測試。禁止用 QUANWEN_PREVIEW、USE_PG_MEM、測試帳密或測試資料庫作為正式環境替代設定。
- 先在隔離環境完成交卷、重送、草稿、獎勵、核銷、備份還原、監控、權限及個資遮蔽驗收。若暫緩會員登入或尚未準備好獎勵結算，就只開放靜態介紹頁。
- 參考 [審核校準](preview-ai-routing.md) 核對盲評和實際複核，預先安排人工接單與申訴處理。未達標不提高自動審核比例。正式公開前另行確認發布範圍、維運人員、備份及回復方案。

---
name: quanwen-motion
description: Design, implement and verify QuanWen soft paper UI motion. Use when editing 券問 interactions, progress, guest choices, illustrated headers, scroll stories, feedback or reduced motion.
---

# 券問動態設計

先讀 apps/web/src/components/paper/system.css 與 system.ts。選擇一次互動、一個可觀察的結果。記下輸入、原狀、完成、取消、失敗和減少動態時各自看得到的內容。延用既有插畫、變數和狀態來源。

| 用途 | 時間 | 做法 |
| --- | --- | --- |
| 按下 | --qw-press | 下移 1px，放開即恢復 |
| 指向、進度更新 | --qw-hover | 細線橫向伸展，觸控保留標籤 |
| 內容切換 | --qw-turn | 短距離移動，保留鍵盤焦點 |
| 雙頁展開 | --qw-open | 紙張微旋，裝飾層與文字分開 |
| 成功送出 | 760ms | 僅在首次成功回應蓋章 |
| 品牌敘事 | 1200–2000ms | 單次繪線，滑動時沿紙頁連結兩個角色 |

1. 靜態樣式先呈現完整資訊。動畫放在 prefers-reduced-motion: no-preference 內。捲動時間軸另用 @supports 保護。只動 transform 或 opacity，細小 SVG 可用 stroke-dashoffset。
2. 背景加 pointer-events: none，裝飾 SVG 標示 aria-hidden。不可阻擋點擊、攔截捲動、依賴動畫結束才開放操作，或以 key 重掛表單。按鈕保留清晰焦點與至少 44px 點擊高度。
3. 使用 AnswerProgress 傳入現有百分比，勿預測完成時間。答案選項保持中立。使用 PaperSeal 前確認首次交卷成功，待審、重複、離線及錯誤分開處理。收件與獎勵入帳是兩種狀態。
4. 以合成資料測鍵盤、連點、320 與 390px、桌面、減少動態、列印及 JS 尚未載入時的版面。檢查橫向溢位、焦點順序、進度讀值和網路請求次數。
5. 在儲存庫根目錄執行 pnpm --filter web exec vitest run src/components/paper src/components/brand src/app/beta 。依修改補跑相應頁面測試及型別檢查。記錄實測尺寸、結果與限制。

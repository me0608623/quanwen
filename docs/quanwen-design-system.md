# QuanWen Design System 2.0

首頁用左右兩頁說明媒合的兩方。橘色紙鳥陪使用者發問，綠色紙鳥陪使用者回答。進入工作區後，色彩說明當前工作。任務與獎勵狀態必須同時標示文字。

## 元件與規格

| 用途 | 來源 | 套用方式 |
| --- | --- | --- |
| 紙色與墨色 | apps/web/src/components/paper/system.ts | PaperSurface 按路徑設定 --sheet-ink 和 --sheet-wash |
| 字體與紙紋 | apps/web/src/components/paper/system.css | 標題用 --qw-song，內文用 --qw-sans，紙面用 --qw-paper 與 --qw-fibre |
| 品牌頁 | components/brand/frame.tsx | 使用 BrandFrame 與 Mark，導覽與章節保持可直接連結 |
| 角色選擇 | app/beta/guest-choices.tsx | 整張紙頁可按，忙碌時兩個選項一同鎖定 |
| 清單 | components/paper/workspace.tsx | PaperPage 設定插畫，空白頁用 PaperDivider，數值用 Metric |
| 作答 | components/paper/motion.tsx | AnswerProgress 只呈現已算好的百分比，PaperSeal 只表示成功送出 |

路徑以 apps/web/src 為基準。工作區內容寬度上限為 1240px。外側留白隨視窗縮放，手機操作區至少 44px。桌面用對頁，窄螢幕按相同順序上下排列。保留跳至主要內容、焦點外框、網址錨點及鍵盤操作。

## 新頁面的檢查

- 路徑配色需有測試，勿用顏色控制權限或付款狀態。
- 問卷保留作者設定，答題選項採同等字重、色彩和動態。驗證錯誤必須另有文字說明。
- 使用本機圖檔，裝飾層不攔截事件。慣用時長、減少動態及驗收方式見 [.agents 內的 Motion Skill](../.agents/skills/quanwen-motion/SKILL.md)。
- 檢查 320px、390px 和桌機版面。含測試資料的操作只在隔離環境進行。

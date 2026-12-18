# 券問開發指南｜換電腦也能接著做

**Ubuntu 新機**可直接[一鍵安裝](#ubuntu-install)。其他平台或想手動安裝，請看第 1、2 節。**兩台都裝好了**，直接用[第 3 節的交接流程](#handoff)。正式站由 Vercel、Render 和 Neon 提供服務，舊電腦可以關機。

| 想做什麼 | 需要什麼 | 資料留在哪裡 |
| --- | --- | --- |
| 改網頁、API、跑測試 | Git、Node.js、pnpm | PGlite 記憶體，API 重啟就重設 |
| 重啟後保留本機問卷 | 另裝 Docker 和 Compose v2，見第 4 節 | 這台機器的 PostgreSQL volume |
| 開發 Android App | 同一份 repo，另見 [Mobile 指南](../apps/mobile/README.md) | 取決於 App 連哪個 API |

GitHub 只會同步已經 **commit 並 push** 的內容。兩台電腦各自建立本機設定，無須搬移 `node_modules`、`.next`、`.git` 或部署憑證。

<a id="ubuntu-install"></a>

## Ubuntu 22.04 / 24.04 一鍵安裝

從任意資料夾開啟 Bash，使用一般帳號執行。這行會先下載完整的[安裝腳本](../scripts/install-ubuntu.sh)，下載成功才執行。若系統精簡到沒有 wget，先執行 `sudo apt-get update && sudo apt-get install -y wget ca-certificates`。

```bash
f=$(mktemp) && wget -nv -O "$f" https://raw.githubusercontent.com/me0608623/quanwen/main/scripts/install-ubuntu.sh && bash "$f" && rm "$f"
```

1. 腳本檢查 Ubuntu 版本。只有缺 Git、curl、CA 憑證或 xz-utils 時，才會用 sudo 安裝缺少的套件。
2. 沿用現有 nvm，或安裝 nvm 0.40.3。若 `~/.bashrc` 沒有 nvm 載入設定，會在檔尾補上。接著用 nvm 選取 Node.js 22.22.0，並在該版本下安裝 pnpm 11.5.2。
3. 從公開 GitHub repo 下載到 `~/projects/quanwen`，依 lockfile 安裝依賴，建立缺少的本機環境檔，最後執行 `pnpm type-check`。下載不需要 GitHub 登入，推送進度才需要寫入權限。
4. 看到「安裝完成」後，開一個新的 Bash 終端機，執行以下指令。安裝程式不會自動啟動背景服務。

```bash
cd ~/projects/quanwen && nvm use 22.22.0 && pnpm dev
```

確認 [API 健康檢查](http://localhost:3001/health) 回傳 `"status":"ok"`，再到 [登入頁](http://localhost:3000/auth/login) 用本機測試帳號 `user1@quanwen.com`、密碼 `000` 登入。用 Ctrl+C 停止。已安裝成功可跳過下面的手動安裝流程。

**重跑與換機**　同一路徑已有 QuanWen 時，腳本核對 origin 後使用目前分支，不執行 pull、切換分支或覆寫既有環境檔。若為其他專案則停止。啟動前請確認現有環境設定指向本機。要接手另一台電腦的修改，請按[分支交接步驟](#handoff)操作。

預設用 PGlite，API 重啟後測試資料會重設。腳本不安裝選用的 Docker、Playwright 瀏覽器或 Android SDK，也不讀取正式站金鑰。若要手動安裝，請從下一節開始。

## 1. 手動安裝開發工具

**Ubuntu 24.04.3 LTS 桌機和 Ubuntu 22.04 LTS 筆電可以交替開發。** 兩台各裝一份 **Node.js 22.22.0 和 pnpm 11.5.2**，作業系統版本可以不同。NestJS、Next.js、TypeScript 等都由 pnpm 安裝。

- **macOS** 可在終端機執行 `xcode-select --install` 取得 Git。
- **Ubuntu 22.04 / 24.04 或 Debian** 請使用下方 Bash 指令。
- **Windows** 可在系統管理員 PowerShell 執行 `wsl --install -d Ubuntu`，依提示重啟。之後在 Ubuntu 內依下方指令安裝 Git。把 repo 放在 Linux 家目錄下，所有指令都在同一個 Ubuntu 終端環境執行。

已在 Ubuntu 24.04.3 LTS 和隔離的 Ubuntu 22.04.5 LTS 使用者空間（皆為 x86-64）驗證安裝、啟動、首頁、健康檢查和測試帳號登入。

### Ubuntu 兩台都用同一組指令

在各自的終端機先用 `grep PRETTY_NAME /etc/os-release` 查看版本。已經有指定版本的電腦可直接做最後的版本檢查。新電腦先裝 Git 和下載工具。

```bash
sudo apt update
sudo apt install -y git curl ca-certificates
```

使用 [nvm](https://github.com/nvm-sh/nvm#installing-and-updating) 管理 Node 版本。若 `command -v nvm` 已顯示 `nvm`，直接跳到下一段。全新 Ubuntu 使用 Bash 時，以下指令只需執行一次。

```bash
installer=$(mktemp) &&
  curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh -o "$installer" &&
  bash "$installer" &&
  source ~/.bashrc
```

macOS 也可以先依 nvm 的安裝說明設定 shell，再從這裡開始。使用 nvm 時不需要在 npm 前加 sudo。

```bash
nvm install 22.22.0
nvm use 22.22.0
npm install -g pnpm@11.5.2
```

### 每台電腦確認版本和 GitHub 權限

```bash
git --version
node --version   # v22.22.0
pnpm --version   # 11.5.2
```

新終端機若顯示不同的 Node 版本，先執行 `nvm use 22.22.0`。在兩台各自安裝依賴，讓 pnpm 挑選符合各機器的原生套件。

要推送進度，請用有寫入權限的 GitHub 帳號。使用 HTTPS 時，可安裝 [GitHub CLI](https://cli.github.com/)，執行 `gh auth login`，選 GitHub.com、HTTPS、瀏覽器登入，再執行 `gh auth setup-git`。已在新機設定 GitHub SSH 的人也可以用 `git@github.com:me0608623/quanwen.git`。

## 2. 下載專案、啟動、確認登入

在希望存放專案的資料夾執行一次。若舊機有未完成的工作，先依第 3 節推送。新機先完成一次初始化，再依第 3 節切回工作分支。

```bash
git clone https://github.com/me0608623/quanwen.git
cd quanwen
pnpm install --frozen-lockfile
node scripts/setup-local.mjs
pnpm dev
```

之後所有指令都從 repo 根目錄執行。用編輯器或 Codex 開啟整個 `quanwen` 資料夾，讓工具讀得到 [AGENTS.md](../AGENTS.md) 和 [CLAUDE.md](../CLAUDE.md)。若新機有自訂的全域指令，請確認工作目錄符合新機的實際路徑。

1. 開啟 [API 健康檢查](http://localhost:3001/health)，應看到 `"status":"ok"`。健康檢查的路徑是 `/health`。
2. 開啟 [首頁](http://localhost:3000/) 和 [登入頁](http://localhost:3000/auth/login)。用本機測試帳號 `user1@quanwen.com`、密碼 `000` 登入。僅在本機使用測試資料，請勿公開開發伺服器。
3. 用 Ctrl+C 停止。下次直接執行 `pnpm dev`。只跑單邊可用 `pnpm --filter api dev` 或 `pnpm --filter web dev`。要做型別檢查及測試，執行 `pnpm verify`。

非 CI 且記憶體不超過 8 GiB 時，Vitest 預設讓 Web、API 各用 2 個 worker，API 測試時限 60 秒、初始化及清理時限 120 秒，讓 PGlite 有足夠時間啟動。CI 沿用原本的並行度和時限。

### 選用瀏覽器端對端測試

Ubuntu 22.04 和 24.04 的 x86-64 電腦都可以執行這組測試。[GitHub CI](../.github/workflows/ci.yml) 的測試機固定用 Ubuntu 24.04，筆電不用跟著升級。專案鎖定的 Playwright 1.60.0 無法在 Ubuntu 26.04 自動安裝 Chromium 相依套件。日常開發和 `pnpm verify` 可跳過這一步。

保持本機 `pnpm dev` 運作，使用預設連接埠和 PGlite，在另一個終端機從根目錄執行。第一行只需在首次使用或更新 Playwright 時執行，安裝系統套件時可能要求管理員權限。

```bash
pnpm --filter web exec playwright install --with-deps chromium
pnpm --filter web test:e2e
```

### 本機設定放在哪裡

[初始化腳本](../scripts/setup-local.mjs) 只建立缺少的檔案，保留既有內容。若看到「已保留」，啟動前請核對該檔和終端機已匯出的變數，特別是資料庫與 API 位址。已匯出的環境變數可能覆蓋檔案。

| 檔案 | 初始化內容 |
| --- | --- |
| 根目錄 `.env` | API 使用 `USE_PG_MEM=true`，自建資料表與示範帳號。啟動檢查仍需 `DATABASE_URL`，因此保留本機連線字串。每台各自產生隨機 JWT 與個資加密金鑰。 |
| `apps/web/.env.local` | `NEXT_PUBLIC_API_URL=http://localhost:3001/api/v1`，留空 `NEXT_PUBLIC_OAUTH_PROVIDERS` 隱藏第三方登入。 |

本機未設定 Redis 且使用 PGlite 時，`/ready` 會標記 Redis 為 `disabled`，資料庫正常即回傳 200。若明確設定 Redis、使用 PostgreSQL 或在正式模式執行，Redis 必須可連線，否則回傳 503。

一般開發不需要 Docker、Redis、Z.ai、Google、LINE 或正式站金鑰。Google 的預留值用於啟動登入模組。需要串接外部服務時，參考 [完整變數範本](../.env.example) 逐項加入測試憑證。改完設定請重啟服務。範本預設使用外部 PostgreSQL，請勿直接覆蓋生成的檔案。

**這是公開 repo。** 不要把密鑰、資料庫備份、真實個資或私有測試資料放進 Git。需要共用的測試憑證請用密碼管理器傳遞。任何 `NEXT_PUBLIC_*` 或 `EXPO_PUBLIC_*` 值都應視為公開資訊。

<a id="handoff"></a>

## 3. 每次換電腦

從 24.04 桌機換到 22.04 筆電，或從筆電回到桌機，都照同一個順序操作。以下用 `feat/survey-editor` 示範，請換成實際分支名稱。先用 `git status -sb` 確認所在分支。新功能只在第一台建立一次分支，例如從已更新的 main 執行 `git switch -c feat/survey-editor`。已有分支就接著用。

**離開舊電腦前**，先確認 Git 的提交名稱和信箱已設定。需要時用 `git config user.name "你的名字"` 和 `git config user.email "你的 GitHub 提交信箱"` 設定此 repo。公開提交可用 GitHub 提供的 noreply 信箱。

```bash
git status -sb
git add -p
# 若有新檔案，請另外指定實際路徑，例如 git add docs/notes.md
git diff --cached
git commit -m "WIP: 儲存問卷編輯進度"
git push -u origin HEAD
git log -1 --oneline
```

確認 push 成功，記下分支名稱和最後一筆 commit 短碼。若沒有新變更，可跳過 add 和 commit。未追蹤檔案、未提交的修改和 `git stash` 都只留在原機。

**到另一台電腦後**，第一次先照第 2 節完成初始化並停止服務。若已有 repo，直接進入根目錄。確認工作區乾淨後再切換。

```bash
git status -sb
git fetch origin
git switch feat/survey-editor
git pull --ff-only
git log -1 --oneline
pnpm install --frozen-lockfile
pnpm dev
```

核對兩邊的 commit 短碼。第一次切換時，Git 通常會自動追蹤同名遠端分支。若找不到，先用 `git branch -r` 確認遠端有該分支，再用 `git switch --track origin/feat/survey-editor`。同一分支一次在一台機器修改即可。準備合併時先跑 `pnpm verify`，再開 PR。

## 4. 選用本機 PostgreSQL 保留資料

只有需要跨 API 重啟保留測試資料時才做。先停止 API，確認 Docker 正在執行，且 5432 沒有其他服務。把根目錄 `.env` 的 `USE_PG_MEM` 改成 `false`，確認 `DATABASE_URL` 與下方本機網址完全一致。第一次建立空白開發庫時執行以下指令。

```bash
docker compose up -d --wait postgres
export DATABASE_URL=postgresql://quanwen:quanwen@localhost:5432/quanwen_dev
pnpm --filter api exec drizzle-kit push
pnpm db:seed
unset DATABASE_URL
pnpm dev
```

Drizzle CLI 和 seed 需要明確傳入連線字串。請逐行執行，確認結構變更清單後再同意，若前一步失敗就先停止。**不要在正式 Neon 上執行上述操作。** 停用時用 `docker compose stop postgres`，再次使用時啟動 postgres 和 `pnpm dev` 即可。切回記憶體模式只需改回 `USE_PG_MEM=true` 並重啟 API。

兩台電腦的 Docker volume 各自獨立。建議兩台各自建立測試資料。確實需要搬移相同資料時，請透過加密管道移轉本機開發庫備份，另用密碼管理器保存對應的 `PII_ENCRYPTION_KEY` 及自訂的 `PII_KDF_SALT`，否則舊加密欄位可能無法讀取。

## 5. 常見問題

| 現象 | 先檢查 |
| --- | --- |
| pnpm 安裝失敗 | 核對 Node 和 pnpm 版本及分支，從根目錄重跑安裝。保留 `pnpm-lock.yaml`。 |
| API 嘗試連線 5432 | 確認根目錄 `.env` 使用 `USE_PG_MEM=true`，並檢查終端機是否已匯出其他值。 |
| 3001 已占用 | 可在根目錄 `.env` 改成 `PORT=3101`、`API_URL=http://localhost:3101`，在 `apps/web/.env.local` 改成 `NEXT_PUBLIC_API_URL=http://localhost:3101/api/v1`。重啟後改查 3101 的 `/health`。 |
| API 正常但網頁無法登入 | 確認網址是 `http://localhost:3000`，與 `WEB_URL` 一致。前端 API 網址要有 `/api/v1`。 |
| 找不到初始化腳本 | 用 `git branch --show-current` 確認分支。舊分支可先在包含腳本的分支完成初始化，再切回舊分支。 |
| push 被拒或無法 fast-forward | 先 `git fetch origin`，再用 `git log --oneline --left-right HEAD...@{u}` 確認兩端差異。保留兩邊提交，解決分歧後再同步，不要強制推送。 |

#!/usr/bin/env bash
# Run as your normal Ubuntu user. Only apt needs sudo.
set -eo pipefail

repo=https://github.com/me0608623/quanwen.git
project="$HOME/projects/quanwen"
node_version=22.22.0
pnpm_version=11.5.2

fail() {
  printf '安裝中止。%s\n' "$*" >&2
  exit 1
}

check_project() {
  [[ ! -e "$project" && ! -L "$project" ]] && return 0
  [[ -d "$project" && ! -L "$project" ]] || fail "$project 不是一般資料夾。"
  [[ -z "$(ls -A "$project")" ]] && return 0
  [[ -e "$project/.git" ]] || fail "$project 已有其他檔案，請先確認位置。"
  local origin
  origin=$(git -C "$project" remote get-url origin) || fail '現有專案缺少 origin。'
  case "${origin%.git}" in
    https://github.com/me0608623/quanwen|git@github.com:me0608623/quanwen|ssh://git@github.com/me0608623/quanwen) ;;
    *) fail '現有目錄的 origin 並非 QuanWen，已保留原狀。' ;;
  esac
  [[ -f "$project/scripts/setup-local.mjs" ]] ||
    fail '目前分支缺少 scripts/setup-local.mjs，請先確認工作進度並更新分支。'
}

install_system_tools() {
  local missing=() package
  for package in git curl ca-certificates xz-utils; do
    if [[ $(dpkg-query -W -f='${db:Status-Status}' "$package" 2>/dev/null || true) != installed ]]; then
      missing+=("$package")
    fi
  done
  if (( ${#missing[@]} )); then
    printf '需要安裝 %s，請依提示輸入本機 sudo 密碼。\n' "${missing[*]}"
    sudo apt-get update
    sudo apt-get install -y --no-install-recommends "${missing[@]}"
  fi
}

install_node() {
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  if [[ ! -s "$NVM_DIR/nvm.sh" ]]; then
    [[ ! -e "$NVM_DIR" || -z "$(ls -A "$NVM_DIR")" ]] ||
      fail '現有 NVM_DIR 缺少 nvm.sh，請確認 nvm 設定。'
    git -c advice.detachedHead=false clone --depth 1 --branch v0.40.3 https://github.com/nvm-sh/nvm.git "$NVM_DIR"
    [[ $(git -C "$NVM_DIR" rev-parse HEAD) == 977563e97ddc66facf3a8e31c6cff01d236f09bd ]] ||
      fail 'nvm 版本驗證失敗。'
  fi
  # shellcheck source=/dev/null
  . "$NVM_DIR/nvm.sh" --no-use
  if [[ "$(nvm version "$node_version" || true)" == N/A ]]; then
    nvm install -b "$node_version"
  fi
  nvm use "$node_version"
  [[ "$(node -v)" == "v$node_version" ]] || fail 'Node.js 版本不符。'
  if [[ "$(pnpm --version 2>/dev/null || true)" != "$pnpm_version" ]]; then
    npm install --global "pnpm@$pnpm_version"
    hash -r
  fi
  [[ "$(pnpm --version)" == "$pnpm_version" ]] || fail 'pnpm 版本不符。'

  if ! grep -qF 'nvm.sh' "$HOME/.bashrc" 2>/dev/null; then
    {
      printf '\n# nvm (QuanWen)\nexport NVM_DIR=%q\n' "$NVM_DIR"
      # Expand NVM_DIR when opening a new shell.
      # shellcheck disable=SC2016
      echo '[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"'
    } >> "$HOME/.bashrc"
  fi
}

main() {
  [[ $EUID != 0 ]] || fail '請使用一般帳號執行，勿用 sudo bash。'
  # shellcheck source=/dev/null
  . /etc/os-release
  case "$ID:$VERSION_ID" in
    ubuntu:22.04|ubuntu:24.04) ;;
    *) fail '此腳本適用於 Ubuntu 22.04 或 24.04 LTS。' ;;
  esac
  cd "$HOME"
  printf '[1/4] 檢查 Ubuntu %s 與系統工具\n' "$VERSION_ID"
  install_system_tools
  check_project
  printf '[2/4] 安裝 Node.js %s 與 pnpm %s\n' "$node_version" "$pnpm_version"
  install_node
  printf '[3/4] 準備 %s\n' "$project"
  if [[ ! -e "$project/.git" ]]; then
    mkdir -p "$HOME/projects"
    git clone "$repo" "$project"
  else
    echo '保留目前的分支和檔案，不自動執行 git pull。'
  fi
  cd "$project"
  pnpm install --frozen-lockfile --prod=false
  node scripts/setup-local.mjs
  printf '[4/4] 驗證 Web、API 和 Mobile 型別\n'
  pnpm type-check
  printf '\n安裝完成。請開新 Bash 終端機，確認環境設定指向本機後執行\n'
  printf 'cd ~/projects/quanwen && nvm use %s && pnpm dev\n' "$node_version"
  printf '網頁 http://localhost:3000  API http://localhost:3001/health\n'
}

# Keep the entry point last so a truncated download cannot start installation.
main

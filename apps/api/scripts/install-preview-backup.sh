#!/usr/bin/env bash
# Install only into the current user's account. Keep the executable copy
# independent of subsequent branch switches, updates and local work in progress.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
[[ "$(git branch --show-current)" == codex/repair-local-surveys && "$(id -u)" != 0 ]]
node_bin=$(command -v node)
[[ "$node_bin" =~ ^/[a-zA-Z0-9_.\/-]+$ ]]
"$node_bin" -e 'if (+process.versions.node.split(".")[0]<22) process.exit(1)'
test -x "$HOME/.local/share/quanwen-cloud-preview/ocjpoevqxedjglxarteh/pg"
unit_dir="$HOME/.config/systemd/user"
runtime="$HOME/.local/share/quanwen-preview-backup/bin"
mkdir -p "$unit_dir" "$runtime"
name=quanwen-preview-backup
for target in "$unit_dir/$name.service" "$unit_dir/$name.timer" "$unit_dir/$name-alert.service"; do
 if [[ -e "$target" ]] && ! grep -qx '# QuanWen preview backup' "$target"; then
   echo "Unrecognized user unit, refusing to overwrite" >&2
   exit 1
 fi
done
install -m 0700 preview-backup.cjs offsite-index.cjs isolated-postgres.sh "$runtime/"
cat > "$unit_dir/$name.service" <<UNIT
# QuanWen preview backup
[Unit]
Description=Verify an encrypted QuanWen preview snapshot
OnFailure=$name-alert.service

[Service]
Type=oneshot
UMask=0077
TimeoutStartSec=12min
Environment=PATH=$(dirname "$node_bin"):/usr/bin:/bin
ExecStart=/usr/bin/flock -n %t/$name.lock $node_bin %h/.local/share/quanwen-preview-backup/bin/preview-backup.cjs run
UNIT
cat > "$unit_dir/$name-alert.service" <<'UNIT'
# QuanWen preview backup
[Unit]
Description=Display a local warning after a failed QuanWen preview backup

[Service]
Type=oneshot
ExecStart=/usr/bin/notify-send --urgency=critical "券問預覽站" "備份或還原驗證失敗，請查看使用者服務執行紀錄。"
UNIT
cat > "$unit_dir/$name.timer" <<UNIT
# QuanWen preview backup
[Unit]
Description=Daily verified QuanWen preview backup

[Timer]
OnCalendar=*-*-* 03:15:00 Asia/Taipei
Persistent=true
AccuracySec=1min
Unit=$name.service

[Install]
WantedBy=timers.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now "$name.timer"
systemctl --user list-timers "$name.timer" --no-pager

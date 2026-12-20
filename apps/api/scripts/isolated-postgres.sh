#!/usr/bin/env bash
# Run a tool in a private, short-lived PostgreSQL cluster. Never connect to
# an application URL. Requires PostgreSQL 17, or the local preview toolchain.
set -euo pipefail
umask 077
unset PGHOST PGHOSTADDR PGSERVICE PGDATABASE PGUSER PGPORT PGPASSWORD PGOPTIONS PGSERVICEFILE PGSSLMODE
unset DATABASE_URL REDIS_URL SMTP_HOST ZAI_API_KEY
export NODE_ENV=test DATABASE_URL=postgres://127.0.0.1:1/disabled USE_PG_MEM=true
PGHOST=$(mktemp -d /tmp/qw-local.XXXXXXXX)
export PGHOST
export PGUSER=qw_local PGDATABASE=postgres PGPORT=5432
cluster="$PGHOST/db"
nix="$HOME/.local/share/quanwen-supabase-test/runtime/nix"
wrapper=()
if [[ -n "${PG17_BIN:-}" ]];then
 bin=$PG17_BIN
elif command -v postgres >/dev/null && [[ $(postgres --version) == *" 17."* ]];then
 bin=$(dirname "$(command -v postgres)")
elif [[ -x /usr/lib/postgresql/17/bin/postgres ]]; then
 bin=/usr/lib/postgresql/17/bin
else
 candidates=("$nix"/store/*-postgresql-and-plugins-17.*/bin)
 path=${candidates[0]}
 [[ -x "$path/postgres" ]] || { rmdir "$PGHOST"; echo "PostgreSQL 17 required" >&2;exit 2; }
 bin=/nix/"${path#"$nix"/}"
 wrapper=(bwrap --unshare-user --unshare-net --die-with-parent --ro-bind /usr /usr --ro-bind /etc /etc --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --tmpfs /tmp --ro-bind "$nix" /nix --bind "$PGHOST" "$PGHOST" --dev /dev --proc /proc --chdir "$PGHOST")
fi
local_pg_tool(){ local tool=$1;shift;"${wrapper[@]}" "$bin/$tool" "$@"; }
cleanup_cluster(){
 if [[ -f "$cluster/postmaster.pid" ]];then local_pg_tool pg_ctl -D "$cluster" -m immediate -w stop >/dev/null || return;fi
 [[ "$PGHOST" =~ ^/tmp/qw-local\.[a-zA-Z0-9]{8}$ ]] && rm -rf -- "$PGHOST"
}
trap cleanup_cluster EXIT
local_pg_tool initdb -U "$PGUSER" -A trust -E UTF8 --no-locale -D "$cluster" </dev/null > /dev/null
local_pg_tool postgres -D "$cluster" -k "$PGHOST" -h '' </dev/null >"$PGHOST/pg.log" 2>&1 &
pid=$!
for ((i=0;i<100;i++));do
 kill -0 "$pid" || { echo 'Local PostgreSQL stopped' >&2;exit 2; }
 if local_pg_tool pg_isready -q;then break;fi
 sleep 0.1
done
local_pg_tool psql -X -Atqc "select current_user='qw_local' AND inet_server_addr() IS NULL" | grep -qx t
case "$1" in
 stress) node_modules/.bin/tsx scripts/concurrency.cjs "${2:-50}" "${3:-duplicate}" ;;
 verify)
   # Custom archives only, supplied on standard input. No owner or grants
   # from the hosted database are required for an isolated recovery drill.
   archive="$PGHOST/preview.dump"
   cat > "$archive"
   # Supabase may include host-specific pg_attver attributes. Filter just
   # that DDL from the schema stream, never COPY rows or the saved archive.
   local_pg_tool pg_restore --no-owner --no-acl --section=pre-data -f - "$archive" |
     sed -E '/^ALTER TABLE ONLY qw_preview\.[a-z_0-9]+ ALTER COLUMN [a-z_0-9]+ SET \(pg_attver=-?[0-9]+\);$/d' |
     local_pg_tool psql -X -q -v ON_ERROR_STOP=1 -o /dev/null
   local_pg_tool pg_restore --exit-on-error --no-owner --no-acl --section=data --section=post-data -d postgres "$archive"
   rm -- "$archive"
   local_pg_tool psql -X -Atq -v ON_ERROR_STOP=1 < "$2" ;;
 *) echo 'Expected stress or verify' >&2;exit 2;;
esac

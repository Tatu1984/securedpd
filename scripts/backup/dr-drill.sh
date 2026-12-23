#!/usr/bin/env bash
# Disaster-recovery drill (PLT-007): back up the live database, restore it into a brand-new local Postgres,
# start a second SecuredPD against the restored copy, sign in, and check that the data and the audit chain
# (hashes + signed anchors) are intact. Everything temporary is removed at the end.
#   scripts/backup/dr-drill.sh            (needs Postgres server binaries: brew install postgresql@17)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-$(dirname "$(command -v initdb 2>/dev/null || echo /opt/homebrew/opt/postgresql@17/bin/initdb)")}"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/spd-drill.XXXXXX")"
PGPORT="${DRILL_PG_PORT:-5544}"; APPPORT="${DRILL_APP_PORT:-3199}"
APP_PID=""
# Next rewrites tsconfig.json for a new build directory: keep the project's copy as it was.
cp "$ROOT/tsconfig.json" "$WORK/tsconfig.json.keep"
cleanup() {
  pkill -f "next dev -p $APPPORT" 2>/dev/null || true
  [ -n "$APP_PID" ] && wait "$APP_PID" 2>/dev/null || true
  for i in 1 2 3 4 5; do pgrep -f "next dev -p $APPPORT" >/dev/null || break; sleep 1; done
  "$PGBIN/pg_ctl" -D "$WORK/pg" -m fast stop >/dev/null 2>&1 || true
  [ -f "$WORK/tsconfig.json.keep" ] && cp "$WORK/tsconfig.json.keep" "$ROOT/tsconfig.json"
  rm -rf "$WORK" "$ROOT/.next-drill"
}
trap cleanup EXIT
t0=$(date +%s)
echo "1. Backup of the live database"
node "$ROOT/scripts/backup/backup.mjs" --out "$WORK/bk" > "$WORK/manifest.out"
FILE="$(ls "$WORK"/bk/*.spdbak)"
echo "   $(basename "$FILE") ($(du -h "$FILE" | cut -f1))"
echo "2. A fresh Postgres on :$PGPORT"
"$PGBIN/initdb" -D "$WORK/pg" -U drill -A trust >/dev/null
"$PGBIN/pg_ctl" -D "$WORK/pg" -o "-p $PGPORT -k $WORK" -l "$WORK/pg.log" start >/dev/null
"$PGBIN/createdb" -h 127.0.0.1 -p "$PGPORT" -U drill securedpd
TARGET="postgres://drill@127.0.0.1:$PGPORT/securedpd?sslmode=disable"
t1=$(date +%s)
echo "3. Restore"
node "$ROOT/scripts/backup/restore.mjs" "$FILE" --target "$TARGET"
echo "4. SecuredPD on :$APPPORT against the restored copy (scheduler and simulation off)"
( cd "$ROOT" && DATABASE_URL="$TARGET" NEXT_DIST_DIR=.next-drill SPD_JOBS=off SPD_SIMULATION=off SPD_DEMO_LOGIN=on \
    ./node_modules/.bin/next dev -p "$APPPORT" > "$WORK/app.log" 2>&1 ) &
APP_PID=$!
for i in $(seq 1 90); do curl -s -o /dev/null "http://127.0.0.1:$APPPORT/login" && break; sleep 2; done
echo "5. Sign in and verify"
node "$ROOT/scripts/backup/verify-restore.mjs" "http://127.0.0.1:$APPPORT" "$WORK/manifest.out"
t2=$(date +%s)
echo "Drill passed. Restore + start + verify: $((t2 - t1)) s (whole drill $((t2 - t0)) s)."

#!/bin/bash
# Linux equivalent of Codex scripts/wo005-native.mjs: one fresh PostgreSQL 16 cluster per suite.
# Usage: native-linux.sh <checkout dir> <output dir> <suite>...
set -u
RUN="$1"; OUT="$2"; shift 2
SCR=/tmp/claude-0/-home-claude/6f29b2ec-1a8c-533a-b55f-2e62d8b92bf9/scratchpad
BIN=/usr/lib/postgresql/16/bin
mkdir -p "$OUT"
port=55500
for suite in "$@"; do
  port=$((port+1))
  for d in /tmp/claude-0 /tmp/claude-0/-home-claude /tmp/claude-0/-home-claude/6f29b2ec-1a8c-533a-b55f-2e62d8b92bf9 $SCR; do chmod o+x "$d"; done
  D=$(mktemp -d "$SCR/wo6/pg-XXXX"); chmod 755 "$D"; chown postgres "$D"
  su postgres -c "$BIN/initdb -D $D/data -U postgres -A trust --no-locale -E UTF8 >/dev/null && $BIN/pg_ctl -D $D/data -l $D/server.log -o '-h 127.0.0.1 -p $port -k /tmp -c fsync=off -c max_connections=30' -w -t 30 start >/dev/null"
  name="vv_wo005_$(openssl rand -hex 8)"
  psql -h 127.0.0.1 -p $port -U postgres -qc "CREATE DATABASE $name"
  label=$(basename "$suite" .test.mjs); label=${label%.mjs}
  ( cd "$RUN" && VV_WO005_ADMIN_URL="postgresql://postgres@127.0.0.1:$port/$name" VV_WO005_OWNER_PASSWORD=$(openssl rand -hex 32) \
      node --test --test-concurrency=1 --test-reporter=tap "$suite" > "$OUT/native-$label.tap" 2>&1 )
  echo "$suite exit=$? $(grep -E '^# (tests|pass|fail|skipped)' "$OUT/native-$label.tap" | tr '\n' ' ')"
  su postgres -c "$BIN/pg_ctl -D $D/data -w -m fast stop >/dev/null"
done

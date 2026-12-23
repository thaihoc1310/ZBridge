#!/usr/bin/env bash
# Backs up what cannot be rebuilt from the repository:
#   - the Postgres database (customers, debts, automations, users)
#   - the encrypted Zalo session (losing it only costs a QR re-scan)
#   - the uploaded cutting drawings (not recoverable from anywhere else)
#
# Everything is compressed, optionally encrypted, then optionally pushed to any
# S3-compatible bucket via rclone (Cloudflare R2, Backblaze B2, AWS S3, ...).
# A failure alerts Telegram through the running backend: a backup that quietly
# stopped working is worse than no backup at all.
#
# Usage:  ./deploy/backup.sh [destination-dir]
# Cron (host-timezone independent; `%` must stay escaped in crontab):
#   * * * * * vn_time="$(TZ=Asia/Ho_Chi_Minh date +\%H:\%M)"; case "$vn_time" in 09:00|11:00|14:00|16:00|18:00) cd /opt/zbridge && ./deploy/backup.sh >> /var/log/zbridge-backup.log 2>&1 ;; esac
set -euo pipefail

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
ENV_FILE="${ENV_FILE:-.env.prod}"
DEST="${1:-${BACKUP_DIR:-./backups}}"
RETENTION_DAYS="${RETENTION_DAYS:-14}"
# Drawings are archived whole once a day, so they get their own, shorter retention.
CUTTING_RETENTION_DAYS="${CUTTING_RETENTION_DAYS:-10}"
# The backups share the disk with Postgres, Redis and the Zalo outbox.
DISK_ALERT_PERCENT="${DISK_ALERT_PERCENT:-85}"
# Anything smaller means pg_dump failed rather than produced a small database.
MIN_DUMP_BYTES="${MIN_DUMP_BYTES:-2000}"

compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }
log() { echo "[$(date -Is)] $*"; }

read_env() {
  local key="$1" fallback="${2:-}"
  local value
  value="$(grep -E "^${key}=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true)"
  echo "${value:-$fallback}"
}

# Report through the backend so the alert path (dedup, Telegram) is the same one
# the application uses. Never let alerting failures mask the backup failure.
notify_failure() {
  local message="$1" code="${2:-BACKUP_FAILED}" severity="${3:-CRITICAL}"
  compose exec -T backend python - "$message" "$code" "$severity" <<'PY' || true
import json, os, sys, urllib.request
payload = json.dumps({
    "code": sys.argv[2],
    "message": sys.argv[1],
    "severity": sys.argv[3],
    "context": {"Nguồn": "deploy/backup.sh"},
}).encode()
request = urllib.request.Request(
    "http://localhost:8000/internal/zalo/alerts",
    data=payload,
    headers={
        "Content-Type": "application/json",
        "X-Zalo-Event-Secret": os.environ["ZALO_EVENT_SECRET"],
    },
)
urllib.request.urlopen(request, timeout=10)
PY
}

fail() {
  log "FAILED: $*"
  notify_failure "Backup thất bại: $*"
  exit 1
}

DB_USER="$(read_env POSTGRES_USER zbridge)"
DB_NAME="$(read_env POSTGRES_DB zbridge)"
PASSPHRASE="${BACKUP_PASSPHRASE:-$(read_env BACKUP_PASSPHRASE)}"
REMOTE="${BACKUP_REMOTE:-$(read_env BACKUP_REMOTE)}"

mkdir -p "$DEST"
DEST_ABS="$(cd "$DEST" && pwd)"
STAMP="$(date +%Y%m%d-%H%M%S)"
SUFFIX=""

if [ -n "$PASSPHRASE" ]; then
  command -v gpg >/dev/null || fail "BACKUP_PASSPHRASE được đặt nhưng không có gpg trên máy"
  SUFFIX=".gpg"
  encrypt() { gpg --batch --quiet --symmetric --cipher-algo AES256 \
                  --passphrase-fd 3 --output "$1" 3<<<"$PASSPHRASE"; }
  decrypt() { gpg --batch --quiet --decrypt --passphrase-fd 3 "$1" 3<<<"$PASSPHRASE"; }
else
  log "WARNING: BACKUP_PASSPHRASE trống — backup sẽ KHÔNG được mã hoá"
  encrypt() { cat > "$1"; }
  decrypt() { cat "$1"; }
fi

# ── Database ─────────────────────────────────────────────────────────────────
DUMP="$DEST_ABS/postgres-$STAMP.sql.gz$SUFFIX"
log "dumping database $DB_NAME"
# Written under a .partial name and renamed only once verified: a pg_dump that
# died midway used to leave a truncated file named like a good backup, which a
# restore picking "the latest" would load as a partial database.
PARTIAL="$DUMP.partial"
compose exec -T postgres pg_dump -U "$DB_USER" -d "$DB_NAME" | gzip | encrypt "$PARTIAL" \
  || { rm -f "$PARTIAL"; fail "pg_dump không chạy được"; }

SIZE="$(stat -c %s "$PARTIAL")"
[ "$SIZE" -ge "$MIN_DUMP_BYTES" ] || { rm -f "$PARTIAL"; fail "dump chỉ có ${SIZE} bytes, nghi ngờ lỗi"; }
# pg_dump writes this trailer last, so its presence proves the dump is whole and
# that the file decrypts and decompresses.
decrypt "$PARTIAL" | gunzip | tail -n 5 | grep -q "PostgreSQL database dump complete" \
  || { rm -f "$PARTIAL"; fail "dump không đầy đủ (thiếu dòng kết thúc của pg_dump)"; }
mv "$PARTIAL" "$DUMP"
log "database dump ok and verified (${SIZE} bytes)"

# ── Zalo session ─────────────────────────────────────────────────────────────
# Read it through the gateway service so the compose volume prefix never has to
# be guessed.
SESSION="$DEST_ABS/zalo-session-$STAMP.tgz$SUFFIX"
# Test for the file rather than judging by archive size: an empty directory still
# produces a ~170 byte archive, which would look like a real backup.
if compose run --rm --no-deps -T zalo-gateway \
     test -f /data/zalo-session/session.enc >/dev/null 2>&1; then
  # tar exits 1 when a file changed while being read, which the live event
  # outbox does during business hours; that archive is still usable. Treating
  # it as a failure silently skipped the session backup.
  if compose run --rm --no-deps -T zalo-gateway sh -c \
       'tar czf - --warning=no-file-changed -C /data/zalo-session .; [ $? -le 1 ]' \
       | encrypt "$SESSION"; then
    log "zalo session archived ($(stat -c %s "$SESSION") bytes)"
  else
    # Losing it costs a QR re-scan and any queued events: report, but keep the
    # database backup and the upload going.
    rm -f "$SESSION"
    log "WARNING: không đọc được session Zalo — bỏ qua"
    notify_failure "Backup session Zalo thất bại (backup database vẫn chạy tiếp)."
  fi
else
  log "chưa có session Zalo (bot chưa liên kết) — bỏ qua"
fi

# ── Cutting drawings ─────────────────────────────────────────────────────────
# A one-off backend container (the only service mounting the volume) works even
# while the backend itself is down or restarting.
# Drawings are write-once, so one whole archive a day is enough: taken by the
# evening run (17:00+ VN) to cover the day's uploads, or by any run when none is
# younger than a day (first install, or the evening run failed).
# shortcut: whole-volume archive; switch to incremental once a daily copy gets slow.
CUTTING="$DEST_ABS/cutting-files-$STAMP.tgz$SUFFIX"
# Look back to today's 17:00 VN in the evening, else a whole day.
VN_HHMM="$(TZ=Asia/Ho_Chi_Minh date +%H%M)"
SINCE_17=$(( (10#${VN_HHMM:0:2} - 17) * 60 + 10#${VN_HHMM:2:2} ))
WINDOW_MIN=$(( SINCE_17 >= 0 ? SINCE_17 + 1 : 1440 ))
RECENT_CUTTING="$(find "$DEST_ABS" -maxdepth 1 -name 'cutting-files-*' ! -name '*.partial' -mmin "-$WINDOW_MIN" -print -quit)"
if [ -n "$RECENT_CUTTING" ]; then
  log "bản vẽ phiếu cắt đã có bản $(basename "$RECENT_CUTTING") — bỏ qua lượt này"
else
  CUTTING_STATE=$(compose run --rm --no-deps -T backend sh -c \
    'if [ -n "$(ls -A /data/cutting-files)" ]; then echo has; else echo empty; fi' 2>/dev/null \
    || echo error)
  # Written as .partial and renamed only after it lists cleanly, like the dump.
  if [ "$CUTTING_STATE" = has ] && compose run --rm --no-deps -T backend sh -c \
       'tar czf - --warning=no-file-changed -C /data/cutting-files .; [ $? -le 1 ]' \
       | encrypt "$CUTTING.partial" \
     && decrypt "$CUTTING.partial" | tar tzf - >/dev/null; then
    mv "$CUTTING.partial" "$CUTTING"
    log "cutting files archived and verified ($(stat -c %s "$CUTTING") bytes)"
  elif [ "$CUTTING_STATE" = empty ]; then
    log "chưa có bản vẽ phiếu cắt — bỏ qua"
  else
    rm -f "$CUTTING.partial"
    log "WARNING: không đọc được thư mục bản vẽ cắt — bỏ qua"
    notify_failure "Backup bản vẽ phiếu cắt thất bại (backup database vẫn chạy tiếp)."
  fi
fi

# ── Off-site copy ────────────────────────────────────────────────────────────
if [ -n "$REMOTE" ]; then
  log "uploading to $REMOTE"
  # Only the rclone settings: the whole env file used to hand every production
  # secret (JWT, session key, backup passphrase, DB password) to this container.
  # Pinned to the digest of v1.75.0, the version this ran with before pinning.
  docker run --rm --env-file <(grep -E '^RCLONE_' "$ENV_FILE") -v "$DEST_ABS":/data \
    rclone/rclone@sha256:b06aed988cf5967de7c25be5925240983981c757f4ed1ac9d2fa659d51d60548 \
    copy /data "$REMOTE" --include "*-$STAMP.*" --s3-no-check-bucket \
    || fail "không upload được lên $REMOTE"
  log "upload ok"
  # Each drawings archive is a full copy, so the bucket would gain one whole copy a
  # day forever; prune them remotely too. Dumps/sessions are small: bucket policy.
  docker run --rm --env-file <(grep -E '^RCLONE_' "$ENV_FILE") \
    rclone/rclone@sha256:b06aed988cf5967de7c25be5925240983981c757f4ed1ac9d2fa659d51d60548 \
    delete "$REMOTE" --include "cutting-files-*" --min-age "${CUTTING_RETENTION_DAYS}d" \
    || notify_failure "Không xoá được gói bản vẽ cũ trên $REMOTE (bucket sẽ phình dần)." BACKUP_PRUNE_FAILED WARNING
else
  log "BACKUP_REMOTE trống — chỉ giữ bản local"
fi

find "$DEST_ABS" -type f \( -name 'postgres-*' -o -name 'zalo-session-*' \) \
  -mtime "+$RETENTION_DAYS" -print -delete
find "$DEST_ABS" -type f -name 'cutting-files-*' -mtime "+$CUTTING_RETENTION_DAYS" -print -delete
log "backup complete, giữ $RETENTION_DAYS ngày (bản vẽ $CUTTING_RETENTION_DAYS ngày) trong $DEST_ABS"

USED_PERCENT="$(df --output=pcent "$DEST_ABS" | tail -1 | tr -dc 0-9)"
if [ "${USED_PERCENT:-0}" -ge "$DISK_ALERT_PERCENT" ]; then
  log "WARNING: ổ đĩa backup đã dùng ${USED_PERCENT}%"
  notify_failure "Ổ đĩa chứa backup đã dùng ${USED_PERCENT}% (ngưỡng ${DISK_ALERT_PERCENT}%). Database, Redis và outbox Zalo dùng chung ổ này." DISK_LOW WARNING
fi

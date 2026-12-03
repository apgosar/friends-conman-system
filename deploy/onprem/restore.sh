#!/usr/bin/env bash
# Neev CMS on-prem restore: puts a backup made by backup.sh back, on this server or on a new one.
#
#   bash restore.sh <backup.neevbak> [--passphrase-file <file>] [-y]
#
# Run it in the app folder (~/neev-cms). On a new machine that folder may be empty apart from this script: the
# backup brings .env, the tunnel, the compose files and the registry login with it. Docker must be installed.
#
# What it does, in order:
#   1. opens the backup and checks every part (nothing on this server is touched if this fails)
#   2. if this server already has data, makes a backup of it first (backups/before-restore-...)
#   3. puts the backup's settings in place and downloads the app version it needs (the backup's version, or the
#      one already installed here if that is newer); if the download fails, the old settings are put back
#   4. replaces the database and the documents with the ones in the backup
#   5. applies any newer database changes, runs one-time conversions not yet run, starts the app, checks it
#
# The passphrase is read from --passphrase-file, else from .backup-passphrase, else it is asked for.
# -y answers yes to the question before step 2 (for the installer).
#
# IMPORTANT when restoring onto a NEW machine: switch the old one off (or stop its app) first. Both would connect to
# the same Cloudflare tunnel and visitors would be sent to either one.

# ---- Vendor settings ---------------------------------------------------------
SUPPORT="your Neev CMS vendor"
HEALTH_TIMEOUT=240
BACKUP_FORMAT=1
# ------------------------------------------------------------------------------

set -u
set -o pipefail
umask 077

FILE=""
PASS_FILE=""
ASSUME_YES=0
while [ $# -gt 0 ]; do
  case "$1" in
    --passphrase-file) PASS_FILE="${2:-}"; shift ;;
    -y|--yes) ASSUME_YES=1 ;;
    -h|--help) sed -n '2,22p' "${BASH_SOURCE[0]}"; exit 0 ;;
    -*) echo "Unknown option: $1 (see: bash restore.sh --help)"; exit 2 ;;
    *) FILE="$1" ;;
  esac
  shift
done

[ -z "$FILE" ] || FILE="$(readlink -f -- "$FILE" 2>/dev/null || printf '%s' "$FILE")"
[ -z "$PASS_FILE" ] || PASS_FILE="$(readlink -f -- "$PASS_FILE" 2>/dev/null || printf '%s' "$PASS_FILE")"
if [ -f "${BASH_SOURCE[0]:-}" ]; then
  APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
else
  APP_DIR="$PWD"
fi
cd "$APP_DIR" || { echo "Cannot open $APP_DIR"; exit 1; }

STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p update-logs backups || { echo "Cannot create folders in $APP_DIR"; exit 1; }
chmod 700 backups 2>/dev/null
LOG="update-logs/restore-$STAMP.log"
WORK=""
GPG_HOME=""
ASKED_PASS=""
SAFETY=""
OLD_CONFIG=""

say()  { printf '%s\n' "$*"; }
step() { printf '\n[%s/6] %s\n' "$1" "$2"; }
ok()   { printf '  [ok] %s\n' "$*"; }
warn() { printf '  [!!] %s\n' "$*"; }
fail() {
  printf '\n  [FAILED] %s\n' "$*"
  printf '  Log file: %s/%s\n  If you need help, send that file to %s.\n' "$APP_DIR" "$LOG" "$SUPPORT"
  exit 1
}

cleanup() {
  if [ -n "$GPG_HOME" ]; then gpgconf --homedir "$GPG_HOME" --kill gpg-agent >/dev/null 2>&1; rm -rf -- "$GPG_HOME"; fi
  if [ -n "$WORK" ] && [ -d "$WORK" ]; then rm -rf -- "$WORK"; fi
  if [ -n "$ASKED_PASS" ]; then rm -f -- "$ASKED_PASS"; fi
}

env_value() {
  grep -E "^$1=" "${2:-.env}" 2>/dev/null | tail -1 | tr -d '\r' | sed -E "s/^$1=//; s/^[\"']//; s/[\"']\$//"
}

set_env_tag() {
  local tmp
  tmp="$(mktemp ".env.XXXXXX")" || return 1
  awk -v tag="$1" '
    BEGIN { done = 0 }
    /^IMAGE_TAG=/ { if (!done) { print "IMAGE_TAG=\"" tag "\""; done = 1 }; next }
    { print }
    END { if (!done) print "IMAGE_TAG=\"" tag "\"" }
  ' .env > "$tmp" || { rm -f "$tmp"; return 1; }
  chmod 600 "$tmp"
  mv "$tmp" .env
}

# is $2 an older version than $1
is_older() {
  local a b
  a="$(printf '%s' "$1" | sed -E 's/^v//; s/[-+].*$//')"
  b="$(printf '%s' "$2" | sed -E 's/^v//; s/[-+].*$//')"
  [[ "$a" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$b" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || return 1
  [ "$a" != "$b" ] && [ "$(printf '%s\n%s\n' "$a" "$b" | sort -V | head -1)" = "$b" ]
}

manifest_value() { sed -nE "s/^ *\"$1\": *\"?([^\",]*)\"?,?\$/\\1/p" "$WORK/pack/manifest.json" | head -1; }

db_query() {
  docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -F "|" -c "$1"' _ "$1" </dev/null 2>/dev/null | tr -d '\r'
}

volume_of() {
  docker volume ls -q --filter "label=com.docker.compose.project=$1" --filter "label=com.docker.compose.volume=$2" | head -1
}

wait_db() {
  local deadline=$((SECONDS + 120))
  while [ "$SECONDS" -lt "$deadline" ]; do
    docker compose exec -T db sh -c 'pg_isready -q -U "$POSTGRES_USER"' </dev/null >/dev/null 2>&1 && return 0
    sleep 2
  done
  return 1
}

wait_healthy() {
  local deadline=$((SECONDS + $1)) cid status restarts
  printf '  waiting for the app to become healthy '
  while [ "$SECONDS" -lt "$deadline" ]; do
    cid="$(docker compose ps -q web 2>/dev/null | head -1)"
    if [ -n "$cid" ]; then
      status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}nohealthcheck{{end}}' "$cid" 2>/dev/null)"
      restarts="$(docker inspect --format '{{.RestartCount}}' "$cid" 2>/dev/null)"
      case "$status" in
        healthy) printf ' ok\n'; return 0 ;;
        unhealthy) printf ' unhealthy\n'; return 1 ;;
        nohealthcheck)
          if docker compose exec -T web wget -qO- http://localhost:8080/api/health </dev/null >/dev/null 2>&1; then
            printf ' ok\n'; return 0
          fi ;;
      esac
      if [ "${restarts:-0}" -ge 2 ]; then printf ' keeps restarting\n'; return 1; fi
    fi
    printf '.'
    sleep 3
  done
  printf ' timed out\n'
  return 1
}

# Puts the settings that were here before step 3 back (used when the download of the app fails).
put_old_config_back() {
  [ -n "$OLD_CONFIG" ] && [ -d "$OLD_CONFIG" ] || return 0
  local f
  for f in .env docker-compose.yml docker-compose.override.yml data-migrations.applied; do
    if [ -f "$OLD_CONFIG/$f" ]; then cp -p "$OLD_CONFIG/$f" "$f"; else rm -f "$f"; fi
  done
  if [ -d "$OLD_CONFIG/cloudflared" ]; then rm -rf cloudflared && cp -rp "$OLD_CONFIG/cloudflared" cloudflared; fi
}

main() {
  trap cleanup EXIT
  say "Neev CMS restore   ($(date '+%Y-%m-%d %H:%M'))"
  say "Keep this window open until it says the restore has finished."

  step 1 "Opening the backup"
  [ -n "$FILE" ] || fail "Say which backup to restore: bash restore.sh <file.neevbak>"
  [ -f "$FILE" ] || fail "$FILE was not found."
  command -v docker >/dev/null 2>&1 || fail "Docker is not installed."
  docker info >/dev/null 2>&1 || fail "Cannot talk to Docker. Wait a minute and try again."
  docker compose version >/dev/null 2>&1 || fail "The 'docker compose' command is missing."
  command -v gpg >/dev/null 2>&1 || fail "gpg is missing. Install it with: sudo apt-get install -y gnupg"
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$APP_DIR/.update.lock"
    flock -n 9 || fail "An update or another restore is running right now."
  fi

  if [ -z "$PASS_FILE" ] && [ -s "$APP_DIR/.backup-passphrase" ]; then PASS_FILE="$APP_DIR/.backup-passphrase"; fi
  if [ -z "$PASS_FILE" ]; then
    [ -t 0 ] || fail "The backup passphrase is needed: give it with --passphrase-file <file>."
    local p
    read -r -s -p "  Backup passphrase: " p </dev/tty; printf '\n'
    ASKED_PASS="$(mktemp)"; printf '%s\n' "$p" > "$ASKED_PASS"; PASS_FILE="$ASKED_PASS"
  fi
  [ -s "$PASS_FILE" ] || fail "The passphrase file $PASS_FILE is empty or missing."

  if [ -f "$FILE.sha256" ]; then
    (cd "$(dirname "$FILE")" && sha256sum --quiet -c "$(basename "$FILE").sha256") \
      || fail "$(basename "$FILE") does not match its .sha256 file: it is damaged. Use another backup."
  fi
  local size_kb
  size_kb=$(( $(wc -c < "$FILE") / 1024 ))
  [ "$(df -Pk "$APP_DIR" | awk 'NR==2 {print $4}')" -ge $(( size_kb * 3 + 1048576 )) ] \
    || fail "Not enough free space in $APP_DIR to open the backup (about $(( size_kb * 3 / 1024 + 1024 )) MB is needed)."

  WORK="$(mktemp -d "$APP_DIR/.restore-work.XXXXXX")" || fail "Could not make a scratch folder in $APP_DIR."
  mkdir -p "$WORK/pack"
  GPG_HOME="$(mktemp -d "${TMPDIR:-/tmp}/neev-gpg.XXXXXX")" && chmod 700 "$GPG_HOME"
  if ! gpg --homedir "$GPG_HOME" --batch --yes --quiet --no-tty --pinentry-mode loopback --passphrase-file "$PASS_FILE" \
        --decrypt "$FILE" 2>"$WORK/gpg.err" | tar -xf - -C "$WORK/pack" 2>>"$WORK/gpg.err"; then
    if grep -qiE 'bad session key|bad passphrase|decryption failed: bad' "$WORK/gpg.err"; then
      fail "The backup passphrase is wrong. Nothing was changed."
    fi
    sed 's/^/      /' "$WORK/gpg.err"
    fail "$(basename "$FILE") is damaged or incomplete. Nothing was changed. Use another backup."
  fi
  [ -f "$WORK/pack/manifest.json" ] && [ -f "$WORK/pack/SHA256SUMS" ] || fail "$(basename "$FILE") is not a Neev CMS backup."
  (cd "$WORK/pack" && sha256sum --quiet -c SHA256SUMS) || fail "$(basename "$FILE") is damaged: a part does not match its checksum. Nothing was changed."
  local format
  format="$(manifest_value format)"
  [ "${format:-0}" -le "$BACKUP_FORMAT" ] || fail "This backup was made by a newer version of these scripts. Download restore.sh for that version and run it again."
  [ -f "$WORK/pack/config/.env" ] && [ -f "$WORK/pack/config/docker-compose.yml" ] || fail "The backup has no settings in it."

  local b_tag b_mig b_created b_host
  b_tag="$(manifest_value image_tag)"; b_mig="$(manifest_value migration)"
  b_created="$(manifest_value created)"; b_host="$(manifest_value host)"
  ok "The backup opens and every part is complete"
  say ""
  say "  Backup made : $b_created on $b_host"
  say "  App version : $b_tag"
  say "  Records     : $(manifest_value users) users, $(manifest_value projects) projects, $(manifest_value sales) sales, $(manifest_value payments) payments, $(manifest_value files) documents"
  say "  Web address : $(manifest_value app_url)"
  say ""
  say "  Everything in the app on THIS computer will be replaced by this backup."
  say "  If the backup comes from another computer, switch that one off first (both would answer the same web address)."
  if [ "$ASSUME_YES" != "1" ]; then
    local reply
    read -r -p "  Type RESTORE to continue: " reply </dev/tty || fail "No input was received."
    [ "$reply" = "RESTORE" ] || { say "Cancelled. Nothing was changed."; exit 0; }
  fi

  step 2 "Keeping a copy of what is here now"
  local has_stack=0 has_data=0
  if [ -f docker-compose.yml ] && [ -f .env ] && [ -n "$(docker compose ps -q db 2>/dev/null)" ]; then
    has_stack=1
    [ "$(db_query 'SELECT count(*) FROM users' | head -1)" -gt 0 ] 2>/dev/null && has_data=1
  fi
  OLD_CONFIG="backups/before-restore-$STAMP"
  mkdir -p "$OLD_CONFIG"
  local f
  for f in .env docker-compose.yml docker-compose.override.yml data-migrations.applied; do [ -f "$f" ] && cp -p "$f" "$OLD_CONFIG/"; done
  [ -d cloudflared ] && cp -rp cloudflared "$OLD_CONFIG/cloudflared"
  if [ "$has_data" = "1" ]; then
    if [ -f backup.sh ] && [ -s .backup-passphrase ]; then
      NEEV_UPDATE_LOCK_HELD=1 bash <(tr -d '\r' < backup.sh) --to "$APP_DIR/$OLD_CONFIG" </dev/null 2>&1 | sed 's/^/      /'
      [ "${PIPESTATUS[0]}" -eq 0 ] || fail "Could not back up the data that is here now, so nothing was changed."
      SAFETY="$APP_DIR/$OLD_CONFIG (a backup restore.sh can put back)"
    else
      docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" --clean --if-exists --no-owner "$POSTGRES_DB"' </dev/null | gzip > "$OLD_CONFIG/db.sql.gz"
      [ "${PIPESTATUS[0]}" -eq 0 ] && gzip -t "$OLD_CONFIG/db.sql.gz" || fail "Could not back up the database that is here now, so nothing was changed."
      SAFETY="$APP_DIR/$OLD_CONFIG (database and settings)"
    fi
    ok "What was here before: $SAFETY"
  else
    ok "There is no data on this computer yet"
  fi

  step 3 "Putting the settings in place and downloading the app"
  local here_tag tag
  here_tag="$(env_value IMAGE_TAG)"
  cp -p "$WORK/pack/config/.env" .env && chmod 600 .env
  cp -p "$WORK/pack/config/docker-compose.yml" docker-compose.yml
  for f in docker-compose.override.yml data-migrations.applied; do
    if [ -f "$WORK/pack/config/$f" ]; then cp -p "$WORK/pack/config/$f" "$f"; else rm -f "$f"; fi
  done
  if [ -d "$WORK/pack/config/cloudflared" ]; then rm -rf cloudflared && cp -rp "$WORK/pack/config/cloudflared" cloudflared && chmod -R go+rX cloudflared; fi
  if [ -f "$WORK/pack/config/docker-config.json" ] && [ ! -s "$HOME/.docker/config.json" ]; then
    mkdir -p "$HOME/.docker" && cp -p "$WORK/pack/config/docker-config.json" "$HOME/.docker/config.json" && chmod 600 "$HOME/.docker/config.json"
  fi
  tag="$b_tag"
  if [ -n "$here_tag" ] && is_older "$here_tag" "$b_tag"; then tag="$here_tag"; fi
  [ "$tag" = "$b_tag" ] || set_env_tag "$tag" || fail "Could not update .env."
  ok "Settings from the backup are in place (app version $tag)"

  # The app that was running keeps running while this downloads. An image that cannot be downloaded but is already on
  # this computer (put there by the installer, or no internet right now) is used as it is.
  docker compose pull --ignore-pull-failures </dev/null 2>&1 | tail -n 5 | sed 's/^/      /'
  local img missing=""
  while read -r img; do
    [ -n "$img" ] || continue
    docker image inspect "$img" >/dev/null 2>&1 || missing="$missing $img"
  done < <(docker compose config --images 2>/dev/null)
  if [ -n "$missing" ]; then
    put_old_config_back
    fail "The app could not be downloaded:$missing. Check the internet connection and the registry login. Nothing was changed."
  fi
  local newest
  newest="$(docker compose run --rm --no-deps -T web sh -c 'ls -1 /app/prisma/migrations' </dev/null 2>/dev/null | tr -d '\r' | grep -E '^[0-9]' | sort | tail -1)"
  if [ -n "$b_mig" ] && [ -n "$newest" ] && [ "$(printf '%s\n%s\n' "$b_mig" "$newest" | sort | tail -1)" != "$newest" ]; then
    put_old_config_back
    fail "The backup was made by a newer version than $tag. Install that version (or newer) and restore again. Nothing was changed."
  fi
  ok "Downloaded $tag"

  step 4 "Replacing the database and the documents"
  local project pg_vol files_vol
  project="$(docker compose config 2>/dev/null | awk '/^name:/ {print $2; exit}')"
  [ -n "$project" ] || project="$(basename "$APP_DIR")"
  docker compose down </dev/null >/dev/null 2>&1
  pg_vol="$(volume_of "$project" pgdata)"; files_vol="$(volume_of "$project" files)"
  [ -z "$pg_vol" ] || docker volume rm "$pg_vol" >/dev/null || fail "Could not clear the old database. What was here before: ${SAFETY:-nothing}"
  [ -z "$files_vol" ] || docker volume rm "$files_vol" >/dev/null || fail "Could not clear the old documents. What was here before: ${SAFETY:-nothing}"

  docker compose up -d db </dev/null 2>&1 | sed 's/^/      /'
  wait_db || fail "The database did not start. What was here before: ${SAFETY:-nothing}"
  gunzip -c "$WORK/pack/db.sql.gz" \
    | docker compose exec -T db sh -c 'psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >"$WORK/psql.out" 2>&1
  if [ "${PIPESTATUS[1]}" -ne 0 ]; then
    tail -n 15 "$WORK/psql.out" | sed 's/^/      /'
    fail "The database could not be loaded from the backup. What was here before: ${SAFETY:-nothing}"
  fi
  ok "Database restored"

  docker compose create web </dev/null >/dev/null 2>&1
  files_vol="$(volume_of "$project" files)"
  [ -n "$files_vol" ] || fail "The documents volume could not be made."
  local db_image
  db_image="$(docker inspect --format '{{.Config.Image}}' "$(docker compose ps -q db | head -1)")"
  docker run --rm -i -v "$files_vol":/data --entrypoint sh "$db_image" -c 'cd /data && tar -xf - && chown -R 1001:1001 /data' < "$WORK/pack/files.tar" \
    || fail "The documents could not be restored. What was here before: ${SAFETY:-nothing}"
  ok "Documents restored ($(manifest_value files) files)"

  step 5 "Bringing the database up to $tag"
  docker compose run --rm --no-deps -T -e CHECKPOINT_DISABLE=1 -e PRISMA_HIDE_UPDATE_MESSAGE=1 web npx prisma migrate deploy </dev/null 2>&1 | tail -n 3 | sed 's/^/      /'
  [ "${PIPESTATUS[0]}" -eq 0 ] || fail "The database changes for $tag did not apply. What was here before: ${SAFETY:-nothing}"
  local listing name
  listing="$(docker compose run --rm --no-deps -T web sh -c 'if [ -d /app/data-migrations ]; then ls -1 /app/data-migrations | sort; fi' </dev/null 2>/dev/null)"
  while IFS= read -r name; do
    name="${name%$'\r'}"
    [[ "$name" =~ ^[A-Za-z0-9._-]+\.js$ ]] || continue
    if [ -f data-migrations.applied ] && awk -v n="$name" '{ sub(/\r$/, "") } $1 == n { f = 1 } END { exit !f }' data-migrations.applied; then continue; fi
    say "  Converting existing data: $name"
    docker compose run --rm --no-deps -T web node "/app/data-migrations/$name" </dev/null 2>&1 | sed 's/^/      /'
    [ "${PIPESTATUS[0]}" -eq 0 ] || fail "The data conversion $name did not finish. Run this restore again."
    printf '%s %s %s\n' "$name" "$(date '+%Y-%m-%dT%H:%M:%S')" "$tag" >> data-migrations.applied
  done <<< "$listing"
  ok "Database is up to date"

  step 6 "Starting the app"
  docker compose up -d </dev/null 2>&1 | sed 's/^/      /'
  if ! wait_healthy "$HEALTH_TIMEOUT"; then
    docker compose logs --no-log-prefix --tail=30 web 2>&1 | sed 's/^/      /'
    fail "The app did not start after the restore. What was here before: ${SAFETY:-nothing}"
  fi
  local now
  IFS='|' read -r u p _ s _ pay _ <<< "$(db_query 'SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM projects), 0, (SELECT count(*) FROM sales), 0, (SELECT count(*) FROM payments), 0')"
  now="$u users, $p projects, $s sales, $pay payments"
  ok "Running: $now"
  if [ "$u" != "$(manifest_value users)" ] || [ "$s" != "$(manifest_value sales)" ] || [ "$pay" != "$(manifest_value payments)" ]; then
    warn "These numbers differ from the backup's. Check the app before using it, and contact $SUPPORT."
  fi
  if [ ! -s .backup-passphrase ]; then
    cp "$PASS_FILE" .backup-passphrase && chmod 600 .backup-passphrase && ok "The backup passphrase is kept for the next backups"
  fi

  say ""
  say "============================================================"
  say " Restore complete: the app is back as it was on $b_created"
  say " Version : $tag"
  [ -n "$SAFETY" ] && say " Before  : $SAFETY"
  say " Log     : $APP_DIR/$LOG"
  say " Sign in and check a few records before people start working."
  say "============================================================"
}

main 2>&1 | tee -i -a "$LOG"
exit "${PIPESTATUS[0]}"

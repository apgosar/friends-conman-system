#!/usr/bin/env bash
# Neev CMS on-prem backup: everything needed to bring the server back on a new machine, in one encrypted file.
#
#   Scheduled:  Run-NeevBackup.bat runs this inside WSL twice a day, then copies the result to any drive
#               labelled NEEVBACKUP.
#   Manual:     cd to the folder holding docker-compose.yml and .env, then
#                 bash backup.sh                      make a backup now
#                 bash backup.sh --set-passphrase     choose the backup passphrase (once, before the first backup)
#                 bash backup.sh --verify <file>      check that a backup opens and is complete
#
#   Options:    --to <folder>            where to write it (default: /mnt/d/NeevCMS/backups, i.e. D:\NeevCMS\backups)
#               --skip-recent <hours>    do nothing if that folder already has a backup that new (scheduled runs)
#               --copy-to <folder>       copy the backups that are not there yet into <folder> (the external drive),
#                                        check each copy, then thin out old ones there by the same rule
#               --passphrase-file <file> use this passphrase instead of .backup-passphrase (with --verify)
#
# One backup file (neev-backup-<host>-<YYYYMMDD-HHMM>.neevbak, with a .sha256 file next to it) holds:
#   db.sql.gz        the database (the same pg_dump the updater takes before every update)
#   files.tar        the uploaded documents (the `files` volume)
#   config/          .env (it holds PII_ENCRYPTION_KEY: without it PAN and Aadhaar in the database cannot be read),
#                    cloudflared/, the compose files, the list of one-time conversions already run, the registry login
#   manifest.json    the app version, the newest database migration, row counts, sizes
#   SHA256SUMS       a checksum of every part
# It is encrypted with gpg (AES-256) using the passphrase in .backup-passphrase. That passphrase is NOT in the backup:
# write it down and keep it away from the server. Without it no backup can be opened.
#
# The database is copied before the documents, so every document a record points at is in the backup. The app keeps
# running during a backup. A backup is written as .part and renamed only when it is complete and checked, so one that
# was cut off by a shutdown is never mistaken for a good one (and is deleted by the next run).
#
# Old backups are thinned out after each run: the newest 3 are always kept, plus the newest of each of the last
# 14 days, 8 weeks and 12 months. restore.sh puts a backup back.
#
# Exit codes: 0 done (or skipped), 1 other failure, 2 wrong usage, 3 no backup passphrase yet, 4 the folder cannot be
# used (drive missing), 5 not enough free space, 6 database copy failed, 7 documents copy failed,
# 8 documents are still in MinIO (run switch-to-local-storage.sh first), 9 a backup did not pass the check.

# ---- Vendor settings ---------------------------------------------------------
SUPPORT="your Neev CMS vendor"
DEFAULT_DEST="/mnt/d/NeevCMS/backups"
KEEP_NEWEST=3
KEEP_DAYS=14
KEEP_WEEKS=8
KEEP_MONTHS=12
BACKUP_FORMAT=1
# ------------------------------------------------------------------------------

set -u
set -o pipefail
umask 077

DEST=""
SKIP_RECENT=""
COPY_TO=""
VERIFY=""
PASS_FILE=""
SET_PASS=0
while [ $# -gt 0 ]; do
  case "$1" in
    --to) DEST="${2:-}"; shift ;;
    --skip-recent) SKIP_RECENT="${2:-}"; shift ;;
    --copy-to) COPY_TO="${2:-}"; shift ;;
    --verify) VERIFY="${2:-}"; shift ;;
    --passphrase-file) PASS_FILE="${2:-}"; shift ;;
    --set-passphrase) SET_PASS=1 ;;
    -h|--help) sed -n '2,40p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "Unknown option: $1 (see: bash backup.sh --help)"; exit 2 ;;
  esac
  shift
done

if [ -f "${BASH_SOURCE[0]:-}" ]; then
  APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
else
  APP_DIR="$PWD"
fi
cd "$APP_DIR" || { echo "Cannot open $APP_DIR"; exit 1; }

STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p update-logs || { echo "Cannot create folders in $APP_DIR"; exit 1; }
LOG="update-logs/backup-$STAMP.log"
[ -n "$PASS_FILE" ] || PASS_FILE="$APP_DIR/.backup-passphrase"
WORK=""
GPG_HOME=""

say()  { printf '%s\n' "$*"; }
ok()   { printf '  [ok] %s\n' "$*"; }
warn() { printf '  [!!] %s\n' "$*"; }
fail() {
  local code="$1"; shift
  printf '\n  [FAILED] %s\n' "$*"
  printf '  Log file: %s/%s\n  If you need help, send that file to %s.\n' "$APP_DIR" "$LOG" "$SUPPORT"
  exit "$code"
}

cleanup() {
  if [ -n "$GPG_HOME" ]; then gpgconf --homedir "$GPG_HOME" --kill gpg-agent >/dev/null 2>&1; rm -rf -- "$GPG_HOME"; fi
  if [ -n "$WORK" ] && [ -d "$WORK" ]; then rm -rf -- "$WORK"; fi
}
trap cleanup EXIT

env_value() {
  grep -E "^$1=" .env 2>/dev/null | tail -1 | tr -d '\r' | sed -E "s/^$1=//; s/^[\"']//; s/[\"']\$//"
}

human() { awk -v b="$1" 'BEGIN { split("B KB MB GB TB", u); i = 1; while (b >= 1024 && i < 5) { b /= 1024; i++ } printf (i == 1 ? "%d %s" : "%.1f %s"), b, u[i] }'; }
free_kb() { df -Pk "$1" 2>/dev/null | awk 'NR==2 {print $4}'; }

# A folder on a Windows drive (/mnt/d/...) is only there when the drive is: refuse instead of filling the Linux disk.
usable_folder() {
  local dir="$1" drive
  case "$dir" in
    /mnt/[a-z]/*|/mnt/[a-z])
      drive="$(printf '%s' "$dir" | cut -d/ -f1-3)"
      if command -v mountpoint >/dev/null 2>&1 && ! mountpoint -q "$drive"; then
        return 1
      fi ;;
  esac
  mkdir -p "$dir" 2>/dev/null && [ -w "$dir" ]
}

windows_name() {
  case "$1" in
    /mnt/[a-z]/*) printf '%s:\\%s' "$(printf '%s' "$1" | cut -c6 | tr '[:lower:]' '[:upper:]')" "$(printf '%s' "$1" | cut -d/ -f4- | tr '/' '\\')" ;;
    *) printf '%s' "$1" ;;
  esac
}

GPG=()
new_gpg_home() {
  GPG_HOME="$(mktemp -d "${TMPDIR:-/tmp}/neev-gpg.XXXXXX")" || fail 1 "Could not prepare the encryption."
  chmod 700 "$GPG_HOME"
  GPG=(gpg --homedir "$GPG_HOME" --batch --yes --quiet --no-tty --pinentry-mode loopback --passphrase-file "$PASS_FILE")
}

passphrase_ok() { [ -s "$PASS_FILE" ] && [ "$(head -1 "$PASS_FILE" | tr -d '\r\n' | wc -c)" -ge 12 ]; }

# ---- the newest database migration and a few row counts (to compare after a restore) ----------------------------
db_query() {
  docker compose exec -T db sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tA -F "|" -c "$1"' _ "$1" </dev/null 2>/dev/null | tr -d '\r'
}

COUNT_SQL="SELECT (SELECT count(*) FROM users), (SELECT count(*) FROM projects), (SELECT count(*) FROM units), (SELECT count(*) FROM sales), (SELECT count(*) FROM buyers), (SELECT count(*) FROM payments), (SELECT count(*) FROM documents)"

# ---- keeping old backups: newest 3, then the newest of each of the last 14 days, 8 weeks, 12 months --------------
list_backups() {
  local f b
  for f in "$1"/neev-backup-*.neevbak; do
    [ -f "$f" ] || continue
    b="$(basename "$f")"
    if [[ "$b" =~ -([0-9]{8})-([0-9]{4})\.neevbak$ ]]; then printf '%s%s %s\n' "${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "$b"; fi
  done | sort -r
}

prune() {
  local dir="$1" stamp name day week month keep n=0 nd=0 nw=0 nm=0 removed=0
  local -A days=() weeks=() months=()
  while read -r stamp name; do
    n=$((n + 1)); keep=0
    day="${stamp:0:8}"; month="${stamp:0:6}"
    week="$(date -d "$day" +%G-%V 2>/dev/null || echo "$day")"
    [ "$n" -le "$KEEP_NEWEST" ] && keep=1
    if [ -z "${days[$day]:-}" ]; then days[$day]=1; nd=$((nd + 1)); [ "$nd" -le "$KEEP_DAYS" ] && keep=1; fi
    if [ -z "${weeks[$week]:-}" ]; then weeks[$week]=1; nw=$((nw + 1)); [ "$nw" -le "$KEEP_WEEKS" ] && keep=1; fi
    if [ -z "${months[$month]:-}" ]; then months[$month]=1; nm=$((nm + 1)); [ "$nm" -le "$KEEP_MONTHS" ] && keep=1; fi
    if [ "$keep" -eq 0 ]; then
      rm -f -- "$dir/$name" "$dir/$name.sha256" && removed=$((removed + 1))
    fi
  done < <(list_backups "$dir")
  # pieces left behind by a run that was cut off (a shutdown in the middle of a backup)
  find "$dir" -maxdepth 1 -name 'neev-backup-*.part' -mmin +720 -delete 2>/dev/null
  if [ "$removed" -gt 0 ]; then ok "Removed $removed old backup(s) from $(windows_name "$dir")"; fi
}

# ---- --set-passphrase ----------------------------------------------------------------------------------------------
set_passphrase() {
  local a b
  say "Choose the passphrase that protects the backups (at least 12 characters)."
  say "Write it down and keep it away from this server: without it no backup can be opened, and it cannot be recovered."
  if [ -t 0 ]; then
    read -r -s -p "Passphrase: " a; printf '\n'
    read -r -s -p "Same passphrase again: " b; printf '\n'
  else
    read -r a || true; read -r b || true
    # Windows PowerShell ends the text it pipes in with CR LF (the installer), so a line can end in \r, and it can
    # start the text with a UTF-8 byte order mark
    a="${a#$'\xef\xbb\xbf'}"; a="${a%$'\r'}"; b="${b%$'\r'}"
  fi
  [ "${#a}" -ge 12 ] || { say "That is shorter than 12 characters. Nothing was changed."; exit 2; }
  [ "$a" = "$b" ] || { say "The two entries are not the same. Nothing was changed."; exit 2; }
  if [ -s "$PASS_FILE" ]; then
    cp -p "$PASS_FILE" "$PASS_FILE.before-$STAMP"
    say "The previous passphrase was kept in $(basename "$PASS_FILE").before-$STAMP: backups made before today still need it."
  fi
  printf '%s\n' "$a" > "$PASS_FILE.new" && chmod 600 "$PASS_FILE.new" && mv "$PASS_FILE.new" "$PASS_FILE" \
    || { say "Could not save the passphrase."; exit 1; }
  say "Saved. New backups are protected with this passphrase."
  exit 0
}

# ---- --verify <file> -------------------------------------------------------------------------------------------------
# Opens a backup into a scratch folder and checks every part. Used on its own and by restore.sh's checks.
open_backup() {
  local file="$1" into="$2" err
  err="$into/.gpg-error"
  new_gpg_home
  if ! "${GPG[@]}" --decrypt "$file" 2>"$err" | tar -xf - -C "$into" 2>>"$err"; then
    if grep -qiE 'bad session key|bad passphrase|decryption failed: bad' "$err"; then
      fail 9 "The backup passphrase is wrong for $(basename "$file")."
    fi
    sed 's/^/      /' "$err"
    fail 9 "$(basename "$file") is damaged or incomplete and cannot be used."
  fi
  rm -f "$err"
  [ -f "$into/manifest.json" ] && [ -f "$into/SHA256SUMS" ] || fail 9 "$(basename "$file") is not a Neev CMS backup."
  (cd "$into" && sha256sum --quiet -c SHA256SUMS) || fail 9 "$(basename "$file") is damaged: a part does not match its checksum."
  gzip -t "$into/db.sql.gz" 2>/dev/null || fail 9 "The database copy in $(basename "$file") is damaged."
  tar -tf "$into/files.tar" >/dev/null 2>&1 || fail 9 "The documents copy in $(basename "$file") is damaged."
}

manifest_value() { sed -nE "s/^ *\"$1\": *\"?([^\",]*)\"?,?\$/\\1/p" "$2" | head -1; }

verify() {
  local file="$1"
  [ -f "$file" ] || fail 2 "$file was not found."
  passphrase_ok || fail 3 "No backup passphrase: give it with --passphrase-file <file>, or set it with: bash backup.sh --set-passphrase"
  if [ -f "$file.sha256" ]; then
    (cd "$(dirname "$file")" && sha256sum --quiet -c "$(basename "$file").sha256") || fail 9 "$(basename "$file") does not match its .sha256 file: it is damaged."
  fi
  WORK="$(mktemp -d "$APP_DIR/.backup-check.XXXXXX")" || fail 1 "Could not make a scratch folder in $APP_DIR."
  open_backup "$file" "$WORK"
  local m="$WORK/manifest.json"
  ok "$(basename "$file") opens and every part is complete"
  say "  Made        : $(manifest_value created "$m") on $(manifest_value host "$m")"
  say "  App version : $(manifest_value image_tag "$m")"
  say "  Records     : $(manifest_value users "$m") users, $(manifest_value projects "$m") projects, $(manifest_value sales "$m") sales, $(manifest_value payments "$m") payments"
  say "  Documents   : $(manifest_value files "$m") files"
}

# ---- --copy-to <folder> (the external drive) -------------------------------------------------------------------------
copy_to() {
  local target="$1" src="$2" stamp name copied=0 failed=0
  usable_folder "$target" || fail 4 "$(windows_name "$target") cannot be used. Is the backup drive plugged in?"
  [ -d "$src" ] || fail 4 "There are no backups in $(windows_name "$src") to copy."
  while read -r stamp name; do
    [ -f "$target/$name" ] && [ -f "$target/$name.sha256" ] && continue
    if [ "$(free_kb "$target")" -lt $(( $(wc -c < "$src/$name") / 1024 + 102400 )) ]; then
      warn "The drive $(windows_name "$target") is full; $name was not copied."
      failed=$((failed + 1)); break
    fi
    if cp -- "$src/$name" "$target/$name.part" \
       && (cd "$target" && sed "s/\\.neevbak\$/.neevbak.part/" "$src/$name.sha256" | sha256sum --quiet -c -) \
       && mv -f -- "$target/$name.part" "$target/$name" && cp -- "$src/$name.sha256" "$target/$name.sha256"; then
      copied=$((copied + 1))
    else
      rm -f -- "$target/$name.part"
      warn "$name could not be copied to $(windows_name "$target") (the copy did not match)."
      failed=$((failed + 1))
    fi
  done < <(list_backups "$src" | sort)
  ok "Copied $copied backup(s) to $(windows_name "$target")"
  prune "$target"
  [ "$failed" -eq 0 ] || fail 1 "$failed backup(s) could not be copied to $(windows_name "$target")."
}

# ---- making a backup ---------------------------------------------------------------------------------------------------
make_backup() {
  local dest="$1"
  say "Neev CMS backup   ($(date '+%Y-%m-%d %H:%M'))"

  command -v docker >/dev/null 2>&1 || fail 1 "Docker is not installed."
  docker info >/dev/null 2>&1 || fail 1 "Cannot talk to Docker. Wait a minute and try again."
  command -v gpg >/dev/null 2>&1 || fail 1 "gpg is missing. Install it with: sudo apt-get install -y gnupg"
  [ -f docker-compose.yml ] && [ -f .env ] || fail 1 "docker-compose.yml or .env was not found in $APP_DIR."
  passphrase_ok || fail 3 "There is no backup passphrase yet. Set one first, in the Ubuntu window: cd $APP_DIR && bash backup.sh --set-passphrase"
  case "$(env_value STORAGE_PROVIDER)" in
    s3) fail 8 "The documents are still kept in MinIO. Switch to local storage first (switch-to-local-storage.sh), then back up." ;;
  esac
  local db_cid
  db_cid="$(docker compose ps -q db 2>/dev/null | head -1)"
  [ -n "$db_cid" ] || fail 6 "The database is not running, so it cannot be backed up."
  usable_folder "$dest" || fail 4 "The backup folder $(windows_name "$dest") cannot be used. Is drive $(windows_name "$dest" | cut -c1): there?"

  if [ -n "$SKIP_RECENT" ]; then
    [[ "$SKIP_RECENT" =~ ^[0-9]+$ ]] || fail 2 "--skip-recent needs a number of hours."
    if [ -n "$(find "$dest" -maxdepth 1 -name 'neev-backup-*.neevbak' -mmin -"$((SKIP_RECENT * 60))" 2>/dev/null | head -1)" ]; then
      ok "A backup from the last $SKIP_RECENT hours is already there; nothing to do."
      exit 0
    fi
  fi
  if command -v flock >/dev/null 2>&1; then
    exec 9>"$APP_DIR/.backup.lock"
    flock -n 9 || { ok "Another backup is running right now; nothing to do."; exit 0; }
    # An update (Update Neev CMS, or one approved in the app, which is checked every 15 minutes) changes the database
    # and the app version while it runs, so a backup waits for it, and no update starts while a backup is being made.
    # restore.sh already holds this lock when it makes its safety backup, and says so with NEEV_UPDATE_LOCK_HELD.
    if [ -z "${NEEV_UPDATE_LOCK_HELD:-}" ]; then
      exec 8>"$APP_DIR/.update.lock"
      if ! flock -n 8; then
        say "An update is running. Waiting for it to finish (up to 30 minutes)..."
        flock -w 1800 8 || fail 1 "An update has been running for 30 minutes, so no backup was made this time."
        ok "The update has finished."
      fi
    fi
  fi

  # the documents live in this project's `files` volume
  local project volume db_image
  project="$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$db_cid" 2>/dev/null)"
  volume="$(docker volume ls -q --filter "label=com.docker.compose.project=$project" --filter "label=com.docker.compose.volume=files" | head -1)"
  [ -n "$volume" ] || fail 7 "The documents volume of this app was not found."
  # The database image is already on this computer and has tar, so nothing has to be downloaded for the copy.
  db_image="$(docker inspect --format '{{.Config.Image}}' "$db_cid")"

  local db_kb files_kb need
  db_kb="$(db_query 'SELECT pg_database_size(current_database()) / 1024')"
  files_kb="$(docker run --rm -v "$volume":/data:ro --entrypoint du "$db_image" -sk /data 2>/dev/null | awk '{print $1}')"
  [[ "${db_kb:-}" =~ ^[0-9]+$ ]] || fail 6 "Could not read the database size. Is the database working?"
  [[ "${files_kb:-}" =~ ^[0-9]+$ ]] || fail 7 "Could not read the documents volume."
  need=$(( files_kb + db_kb / 2 + 102400 ))
  [ "$(free_kb "$dest")" -ge "$need" ] || fail 5 "Not enough free space on $(windows_name "$dest"): about $(human $((need * 1024))) is needed."
  [ "$(free_kb "$APP_DIR")" -ge "$need" ] || fail 5 "Not enough free space for the backup's scratch copy: about $(human $((need * 1024))) is needed."

  WORK="$(mktemp -d "$APP_DIR/.backup-work.XXXXXX")" || fail 1 "Could not make a scratch folder in $APP_DIR."
  mkdir -p "$WORK/pack/config"

  # 1. the database
  docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" --clean --if-exists --no-owner "$POSTGRES_DB"' </dev/null | gzip > "$WORK/pack/db.sql.gz"
  local dump_rc="${PIPESTATUS[0]}"
  if [ "$dump_rc" -ne 0 ] || ! gzip -t "$WORK/pack/db.sql.gz" 2>/dev/null || [ "$(wc -c < "$WORK/pack/db.sql.gz")" -lt 100 ]; then
    fail 6 "The database copy failed. No backup was made."
  fi
  ok "Database copied ($(human "$(wc -c < "$WORK/pack/db.sql.gz")"))"

  # 2. the documents (after the database, so every document a record points at is included)
  docker run --rm -v "$volume":/data:ro --entrypoint tar "$db_image" -cf - -C /data . > "$WORK/pack/files.tar" \
    || fail 7 "The documents could not be copied. No backup was made."
  local file_count
  file_count="$(tar -tf "$WORK/pack/files.tar" | grep -vc '/$')"
  ok "Documents copied ($file_count files, $(human "$(wc -c < "$WORK/pack/files.tar")"))"

  # 3. the settings that make this server this server
  cp -p .env docker-compose.yml "$WORK/pack/config/"
  local f
  for f in docker-compose.override.yml data-migrations.applied; do [ -f "$f" ] && cp -p "$f" "$WORK/pack/config/"; done
  [ -d cloudflared ] && cp -rp cloudflared "$WORK/pack/config/cloudflared"
  [ -f "$HOME/.docker/config.json" ] && cp -p "$HOME/.docker/config.json" "$WORK/pack/config/docker-config.json"
  ok "Settings copied (.env, tunnel, compose files)"

  # 4. what is in it
  local counts migration host created
  counts="$(db_query "$COUNT_SQL")"
  migration="$(db_query 'SELECT MAX(migration_name) FROM _prisma_migrations WHERE finished_at IS NOT NULL')"
  host="$(hostname -s 2>/dev/null | tr -c 'A-Za-z0-9-\n' '-' | head -c 40)"; [ -n "$host" ] || host="server"
  created="$(date '+%Y-%m-%dT%H:%M:%S%z')"
  IFS='|' read -r c_users c_projects c_units c_sales c_buyers c_payments c_documents <<< "$counts"
  cat > "$WORK/pack/manifest.json" <<EOF
{
  "format": $BACKUP_FORMAT,
  "created": "$created",
  "host": "$host",
  "image_tag": "$(env_value IMAGE_TAG)",
  "migration": "$migration",
  "app_url": "$(env_value APP_URL)",
  "users": ${c_users:-0},
  "projects": ${c_projects:-0},
  "units": ${c_units:-0},
  "sales": ${c_sales:-0},
  "buyers": ${c_buyers:-0},
  "payments": ${c_payments:-0},
  "documents": ${c_documents:-0},
  "files": $file_count
}
EOF
  (cd "$WORK/pack" && find . -type f ! -name SHA256SUMS -printf '%P\0' | sort -z | xargs -0 sha256sum > SHA256SUMS) \
    || fail 1 "Could not make the checksums."

  # 5. encrypt it into the backup folder, then check what landed on the disk
  local name part out_sha disk_sha
  name="neev-backup-$host-$(date +%Y%m%d-%H%M).neevbak"
  part="$dest/$name.part"
  new_gpg_home
  tar -cf - -C "$WORK/pack" . \
    | "${GPG[@]}" --symmetric --cipher-algo AES256 --compress-algo none \
        --s2k-mode 3 --s2k-digest-algo SHA512 --s2k-count 65011712 -o - \
    | tee "$part" | sha256sum > "$WORK/written.sha256"
  local rc=("${PIPESTATUS[@]}")
  if [ "${rc[0]}" -ne 0 ] || [ "${rc[1]}" -ne 0 ] || [ "${rc[2]}" -ne 0 ]; then
    rm -f -- "$part"
    fail 1 "The backup could not be written to $(windows_name "$dest")."
  fi
  out_sha="$(awk '{print $1}' "$WORK/written.sha256")"
  disk_sha="$(sha256sum "$part" | awk '{print $1}')"
  if [ "$out_sha" != "$disk_sha" ]; then
    rm -f -- "$part"
    fail 1 "The backup written to $(windows_name "$dest") does not read back the same. Check that drive."
  fi
  mv -f -- "$part" "$dest/$name" || fail 1 "Could not finish the backup file in $(windows_name "$dest")."
  printf '%s  %s\n' "$disk_sha" "$name" > "$dest/$name.sha256"
  ok "Backup saved: $(windows_name "$dest/$name") ($(human "$(wc -c < "$dest/$name")"))"

  printf '%s %s %s\n' "$created" "$(windows_name "$dest/$name")" "$(wc -c < "$dest/$name")" >> backup-history.log
  tail -n 200 backup-history.log > backup-history.log.tmp 2>/dev/null && mv -f backup-history.log.tmp backup-history.log

  prune "$dest"
  ls -1t update-logs/backup-*.log 2>/dev/null | tail -n +61 | while read -r f; do rm -f -- "$f"; done

  say ""
  say "============================================================"
  say " Backup complete: $(windows_name "$dest/$name")"
  say " Records: ${c_users:-0} users, ${c_projects:-0} projects, ${c_sales:-0} sales, ${c_payments:-0} payments; $file_count documents"
  say " Keep a copy away from this computer (a drive labelled NEEVBACKUP is copied to automatically)."
  say "============================================================"
}

main() {
  trap cleanup EXIT
  if [ "$SET_PASS" = "1" ]; then set_passphrase; fi
  if [ -n "$VERIFY" ]; then verify "$VERIFY"; return; fi
  local dest="${DEST:-}"
  if [ -z "$dest" ]; then
    if [ -d /mnt/d ]; then dest="$DEFAULT_DEST"; else dest="$APP_DIR/backups/full"; warn "There is no drive D:, so the backup is kept inside the app's own disk. Copy it to an external drive."; fi
  fi
  if [ -n "$COPY_TO" ]; then copy_to "$COPY_TO" "$dest"; return; fi
  make_backup "$dest"
}

if [ "$SET_PASS" = "1" ]; then main; fi   # asks on the terminal: not through the log
main 2>&1 | tee -i -a "$LOG"
exit "${PIPESTATUS[0]}"

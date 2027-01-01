#!/usr/bin/env bash
# The Linux side of Install-NeevCMS.ps1. Each step is a sub-command; every one can be run again safely.
# Secrets (tokens, passwords, passphrases) arrive on standard input, never as arguments, so they are not in any log
# or process list.
#
#   setup-linux.sh base <user>                         (root) user, wsl.conf, Docker Engine, gpg, jq
#   setup-linux.sh wslconf <user>                      (root) only /etc/wsl.conf (systemd on, default user)
#   setup-linux.sh ready                               (root) wait until systemd and Docker are up
#   setup-linux.sh app <appdir> <assets> [scripts]     (user) copy the stack files into the app folder
#                                                      ("scripts": only the .sh files, the compose file is left alone)
#   setup-linux.sh configure <appdir> <kitdir> [tag]   (user) .env from the kit and fresh secrets, tunnel, license
#   setup-linux.sh login <appdir> <kitdir>             (user) registry login with the kit's token
#   setup-linux.sh start <appdir>                      (user) pull, start, create tables, wait until healthy
#   setup-linux.sh admin <appdir>                      (user) first App Developer; stdin: name, e-mail, password
#   setup-linux.sh demo <appdir>                       (user) load the demo projects (only while there are none)
#   setup-linux.sh passphrase <appdir>                 (user) backup passphrase; stdin: it, twice
#   setup-linux.sh backup <appdir> <dest>              (user) a first backup into <dest>
#   setup-linux.sh restore <appdir> <file>             (user) restore.sh; stdin: the backup passphrase
#   setup-linux.sh health <appdir>                     (user) wait until the app answers
set -u
set -o pipefail

die() { printf '  [FAILED] %s\n' "$*" >&2; exit 1; }
ok()  { printf '  [ok] %s\n' "$*"; }

env_set() {   # env_set KEY VALUE: replace (or add) one line of .env without sed, so any character in VALUE is safe
  local key="$1" value="$2" tmp
  tmp="$(mktemp .env.XXXXXX)"
  NEEV_V="$value" awk -v k="$key" '
    BEGIN { done = 0; v = ENVIRON["NEEV_V"]; gsub(/\\/, "\\\\", v); gsub(/"/, "\\\"", v) }
    $0 ~ "^" k "=" { if (!done) { print k "=\"" v "\""; done = 1 }; next }
    { print }
    END { if (!done) print k "=\"" v "\"" }' .env > "$tmp" && chmod 600 "$tmp" && mv "$tmp" .env
}

wait_healthy() {
  local deadline=$((SECONDS + ${1:-300})) cid status
  while [ "$SECONDS" -lt "$deadline" ]; do
    cid="$(docker compose ps -q web 2>/dev/null | head -1)"
    if [ -n "$cid" ]; then
      status="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$cid" 2>/dev/null)"
      [ "$status" = healthy ] && return 0
      if [ "$status" = none ] && docker compose exec -T web wget -qO- http://localhost:8080/api/health </dev/null >/dev/null 2>&1; then return 0; fi
    fi
    sleep 4
  done
  return 1
}

cmd="${1:-}"; shift || true
case "$cmd" in
  wslconf|base)
    user="${1:?user}"
    [ "$(id -u)" = 0 ] || die "run as root"
    cat > /etc/wsl.conf <<EOF
[boot]
systemd=true

[user]
default=$user
EOF
    ok "/etc/wsl.conf: systemd on, default user $user"
    [ "$cmd" = base ] || exit 0
    if ! id "$user" >/dev/null 2>&1; then
      useradd -m -s /bin/bash "$user" || die "could not create the user $user"
      passwd -l "$user" >/dev/null   # no password: nobody signs in as this user; Windows opens it with wsl -u
      ok "Linux user $user created"
    fi
    export DEBIAN_FRONTEND=noninteractive
    if ! command -v docker >/dev/null 2>&1 || ! docker compose version >/dev/null 2>&1; then
      apt-get update -q || die "apt-get update failed (internet?)"
      apt-get install -y -q ca-certificates curl gnupg jq || die "could not install the base tools"
      install -m 0755 -d /etc/apt/keyrings
      curl -fsSL https://download.docker.com/linux/ubuntu/gpg | gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg || die "could not get Docker's signing key"
      chmod a+r /etc/apt/keyrings/docker.gpg
      . /etc/os-release
      echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $VERSION_CODENAME stable" > /etc/apt/sources.list.d/docker.list
      apt-get update -q || die "apt-get update failed"
      apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-compose-plugin || die "could not install Docker Engine"
    else
      apt-get install -y -q gnupg jq >/dev/null 2>&1 || true
    fi
    systemctl enable docker >/dev/null 2>&1 || true
    usermod -aG docker "$user"
    ok "Docker Engine installed ($(docker --version | cut -d, -f1))"
    ;;

  ready)
    for _ in $(seq 1 60); do
      state="$(systemctl is-system-running 2>/dev/null)"
      case "$state" in running|degraded) break ;; esac
      sleep 2
    done
    systemctl start docker >/dev/null 2>&1
    for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && { ok "systemd and Docker are running"; exit 0; }; sleep 2; done
    die "Docker did not start inside Linux (systemd: ${state:-unknown})"
    ;;

  app)
    appdir="${1:?appdir}"; assets="${2:?assets}"; what="${3:-all}"
    mkdir -p "$appdir/cloudflared" "$appdir/backups" "$appdir/update-logs" && cd "$appdir" || die "cannot make $appdir"
    files="update.sh backup.sh restore.sh switch-to-local-storage.sh"
    [ "$what" = scripts ] || files="docker-compose.yml .env.onprem.example $files"
    for f in $files; do
      [ -f "$assets/$f" ] || continue
      tr -d '\r' < "$assets/$f" > "$f.new" && mv -f "$f.new" "$f"
    done
    chmod 700 ./*.sh backups 2>/dev/null
    ok "Stack files are in $appdir"
    ;;

  configure)
    appdir="${1:?appdir}"; kit="${2:?kitdir}"
    cd "$appdir" || die "cannot open $appdir"
    [ -f "$kit/bundle.json" ] || die "the kit has no bundle.json"
    command -v jq >/dev/null 2>&1 || die "jq is missing"
    host="$(jq -r .hostname "$kit/bundle.json")"; tunnel="$(jq -r .tunnelId "$kit/bundle.json")"
    # the release the installer was built from; a kit's own release only without one
    tag="${3:-$(jq -r '.imageTag // ""' "$kit/bundle.json")}"
    [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "no release to install was given"
    [ -f "$kit/cloudflared/config.yml" ] && [ -f "$kit/cloudflared/$tunnel.json" ] || die "the kit has no tunnel files"
    cp "$kit/cloudflared/config.yml" "$kit/cloudflared/$tunnel.json" cloudflared/
    chmod 755 cloudflared && chmod 644 cloudflared/*
    if [ -f .env ] && ! grep -q CHANGE_ME .env; then
      ok ".env already exists; only the version, address and license are refreshed"
    else
      tr -d '\r' < .env.onprem.example > .env && chmod 600 .env
      db_pass="$(openssl rand -hex 24)"
      env_set POSTGRES_PASSWORD "$db_pass"
      env_set DATABASE_URL "postgresql://neev_cms:$db_pass@db:5432/neev_cms?schema=public"
      env_set NEXTAUTH_SECRET "$(openssl rand -base64 32)"
      env_set CRON_SECRET "$(openssl rand -hex 32)"
      env_set PII_ENCRYPTION_KEY "$(openssl rand -base64 32)"
      name="$(jq -r '.companyName // ""' "$kit/bundle.json")"; addr="$(jq -r '.companyAddress // ""' "$kit/bundle.json")"
      [ -z "$name" ] || env_set COMPANY_NAME "$name"
      [ -z "$addr" ] || env_set COMPANY_ADDRESS "$addr"
      # Remote updates (README.md, "Remote updates"): who may approve one in Settings, and where the result is e-mailed
      approver="$(jq -r '.updateApproverEmail // ""' "$kit/bundle.json")"; notify="$(jq -r '.updateNotificationEmail // ""' "$kit/bundle.json")"
      [ -z "$approver" ] || env_set UPDATE_APPROVER_EMAIL "$approver"
      [ -z "$notify" ] || env_set UPDATE_NOTIFICATION_EMAIL "$notify"
      ok "New .env with fresh secrets"
    fi
    env_set IMAGE_TAG "$tag"
    env_set NEXTAUTH_URL "https://$host"
    env_set APP_URL "https://$host"
    env_set LICENSE_TOKEN "$(tr -d '\r\n' < "$kit/license.jwt")"
    [ "$(grep -c CHANGE_ME .env)" = 0 ] || die ".env still has CHANGE_ME values"
    ok "Configured for https://$host, version $tag"
    ;;

  login)
    appdir="${1:?appdir}"; kit="${2:?kitdir}"
    user="$(jq -r .ghcrUser "$kit/bundle.json")"
    jq -r .ghcrToken "$kit/bundle.json" | docker login ghcr.io -u "$user" --password-stdin >/dev/null 2>&1 \
      || die "the registry login was refused: check the token in the kit (read:packages)"
    ok "Logged in to the registry as $user"
    ;;

  start)
    appdir="${1:?appdir}"; cd "$appdir" || die "cannot open $appdir"
    docker compose pull </dev/null 2>&1 | tail -n 3 || die "the download failed (internet, token or release)"
    docker compose up -d </dev/null 2>&1 | tail -n 5
    docker compose run --rm --no-deps -T -e CHECKPOINT_DISABLE=1 web npx prisma migrate deploy </dev/null 2>&1 | tail -n 2 \
      || die "the database tables could not be created"
    wait_healthy 300 || { docker compose logs --tail=30 web; die "the app did not become healthy"; }
    ok "The app is running"
    ;;

  admin)
    appdir="${1:?appdir}"; cd "$appdir" || die "cannot open $appdir"
    IFS= read -r ADMIN_NAME; IFS= read -r ADMIN_EMAIL; IFS= read -r ADMIN_PASSWORD
    ADMIN_NAME="${ADMIN_NAME#$'\xef\xbb\xbf'}"; ADMIN_NAME="${ADMIN_NAME%$'\r'}"; ADMIN_EMAIL="${ADMIN_EMAIL%$'\r'}"; ADMIN_PASSWORD="${ADMIN_PASSWORD%$'\r'}"
    export ADMIN_NAME ADMIN_EMAIL ADMIN_PASSWORD
    # the same script as DEPLOYMENT-GUIDE.md, D7
    docker compose exec -T -e ADMIN_NAME -e ADMIN_EMAIL -e ADMIN_PASSWORD web node - <<'JS'
const { PrismaClient } = require('@prisma/client')
const bcrypt = require('bcryptjs')
const name = (process.env.ADMIN_NAME || '').trim()
const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase()
const pw = process.env.ADMIN_PASSWORD || ''
if (!name || !email || !pw) { console.error('The name, e-mail and password are all needed'); process.exit(1) }
if (pw.length < 10 || Buffer.byteLength(pw) > 72 || !/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) {
  console.error('The password must be 10 to 72 characters with at least one letter and one number'); process.exit(1)
}
const prisma = new PrismaClient()
;(async () => {
  const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: 'insensitive' } } })
  if (existing) { console.log('That user already exists, nothing was changed:', existing.email); return }
  const user = await prisma.user.create({
    data: { name, email, password: await bcrypt.hash(pw, 12), role: 'SUPER_ADMIN', passwordChangedAt: new Date() },
  })
  console.log('Created', user.role, user.email)
})().catch((e) => { console.error(e.message); process.exitCode = 1 }).finally(() => prisma.$disconnect())
JS
    ;;

  demo)
    appdir="${1:?appdir}"; cd "$appdir" || die "cannot open $appdir"
    # Like the daily job: from inside the app's container, with the CRON_SECRET it already has (src/lib/demo-data.ts)
    docker compose exec -T web node - <<'JS'
fetch('http://127.0.0.1:8080/api/cron/demo-data', { method: 'POST', headers: { authorization: 'Bearer ' + process.env.CRON_SECRET } })
  .then(async (r) => {
    const body = await r.json().catch(() => ({}))
    if (!r.ok) { console.error('  [FAILED] ' + (body.error || 'HTTP ' + r.status)); process.exit(1) }
    const d = body.data
    console.log(`  [ok] Demo data loaded: ${d.projects} projects, ${d.units} units, ${d.sales} sales, ${d.payments} payments, ${d.inquiries} inquiries`)
  })
  .catch((e) => { console.error('  [FAILED] ' + e.message); process.exit(1) })
JS
    ;;

  passphrase)
    appdir="${1:?appdir}"; cd "$appdir" || die "cannot open $appdir"
    bash backup.sh --set-passphrase
    ;;

  backup)
    appdir="${1:?appdir}"; dest="${2:?dest}"; cd "$appdir" || die "cannot open $appdir"
    bash backup.sh --to "$dest" </dev/null
    ;;

  restore)
    appdir="${1:?appdir}"; file="${2:?file}"; cd "$appdir" || die "cannot open $appdir"
    pass="$(mktemp)"; trap 'rm -f "$pass"' EXIT
    IFS= read -r p; p="${p#$'\xef\xbb\xbf'}"; printf '%s\n' "${p%$'\r'}" > "$pass"; unset p
    bash restore.sh "$file" --passphrase-file "$pass" -y </dev/null
    ;;

  health)
    appdir="${1:?appdir}"; cd "$appdir" || die "cannot open $appdir"
    docker compose up -d </dev/null >/dev/null 2>&1
    wait_healthy 420 && ok "The app is running" || die "the app did not become healthy (docker compose ps, docker compose logs web)"
    ;;

  *) sed -n '2,19p' "$0"; exit 2 ;;
esac

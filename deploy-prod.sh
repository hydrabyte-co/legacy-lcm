#!/bin/bash
# LCM deploy - ONE host per run (CR-0015). Built locally, rsynced to the host's dist/.
#
#   ./deploy-prod.sh --host 10.10.0.71 --branch cr/0013-lcm-customer-cron-fix            # DRY-RUN: prints the plan, touches nothing
#   ./deploy-prod.sh --host 10.10.0.71 --branch cr/0013-lcm-customer-cron-fix --yes      # really deploy
#   ./deploy-prod.sh --host 10.10.0.70 --branch <b> --quiet --yes                        # also restart lcm-ms-sync, lcm-wrk (quiet hours)
#   ./deploy-prod.sh --host 10.10.0.71 --list-backups
#   ./deploy-prod.sh --host 10.10.0.71 --rollback dist.bak-YYYYMMDDHHMMSS --yes
#
# Rules: --host is mandatory (never all hosts); --branch must be the checked-out branch, clean, and equal to origin/<branch>;
# dist/DEPLOY_INFO is written; current dist is backed up to dist.bak-<ts> first; lcm-wrk:payment-migration (VM 72) is never touched
# (restart it by hand if a CR says so); package.json must match the host's (else run `npm ci` by hand first).
# Config: DEPLOY_* from the environment or .env.deploy (see .env.deploy.example). The app never reads .env.deploy.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

# ---- config (env > .env.deploy > default) ----
if [[ -f .env.deploy ]]; then
  while IFS= read -r line; do
    key="${line%%=*}"; val="${line#*=}"; val="${val%\"}"; val="${val#\"}"; val="${val%\'}"; val="${val#\'}"
    [[ "$key" =~ ^DEPLOY_[A-Z0-9_]+$ && -z "${!key+x}" ]] && export "$key=$val"
  done < <(grep -E '^DEPLOY_[A-Z0-9_]+=' .env.deploy || true)
fi
ALLOWED_HOSTS=(${DEPLOY_HOSTS:-10.10.0.70 10.10.0.71 10.10.0.72})
SSH_USER="${DEPLOY_SSH_USER:-root}"
APP_DIR="${DEPLOY_APP_DIR:-/root/apps/lcm-service}"
PROCESSES="${DEPLOY_PM2_PROCESSES:-lcm-ms-file lcm-api lcm-api1 lcm-api2}"
QUIET_PROCESSES="${DEPLOY_PM2_QUIET_PROCESSES:-lcm-ms-sync lcm-wrk}"
API_PORTS=(${DEPLOY_API_PORTS:-3005 3105 3205})
BACKUP_KEEP="${DEPLOY_BACKUP_KEEP:-5}"
SSH_OPTS=(-p "${DEPLOY_SSH_PORT:-22}" -o ConnectTimeout=10 -o BatchMode=yes)

need_val() { [[ -n "${2:-}" && "${2:-}" != --* ]] || { echo "ERROR: $1 needs a value" >&2; exit 1; }; }
HOST=''; BRANCH=''; MODE=deploy; YES=0; QUIET=0; ROLLBACK_NAME=''
while [[ $# -gt 0 ]]; do
  case $1 in
    --host) need_val "$1" "${2:-}"; HOST="$2"; shift 2 ;;
    --branch) need_val "$1" "${2:-}"; BRANCH="$2"; shift 2 ;;
    --quiet) QUIET=1; shift ;;
    --yes) YES=1; shift ;;
    --list-backups) MODE=list; shift ;;
    --rollback) need_val "$1" "${2:-}"; MODE=rollback; ROLLBACK_NAME="$2"; shift 2 ;;
    -h|--help) sed -n 2,14p "$0"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
done

die() { echo "ERROR: $*" >&2; exit 1; }
remote() { ssh "${SSH_OPTS[@]}" "$SSH_USER@$HOST" "$@"; }

[[ -n "$HOST" ]] || die "--host <ip> is mandatory (one host per run). Allowed: ${ALLOWED_HOSTS[*]}"
ok=0; for h in "${ALLOWED_HOSTS[@]}"; do [[ "$h" == "$HOST" ]] && ok=1; done
(( ok )) || die "host '$HOST' is not in the allowed list: ${ALLOWED_HOSTS[*]}"
# Restart ONLY the exact process names in $PROCESSES (by pm_id from `pm2 jlist`, each name must match exactly one process),
# then check that no *payment* worker changed restart_time (S1). Prints a line; exits non-zero on any problem.
RESTART_PY='
import json,subprocess,sys
want=sys.argv[1].split()
def apps():
    raw=subprocess.run(["pm2","jlist"],capture_output=True,text=True).stdout
    return json.loads(raw[raw.index("["):])
a=apps(); ids=[]
for w in want:
    m=[x for x in a if x["name"]==w]
    if len(m)!=1:
        print("ERROR: process %s matched %d times" % (w,len(m))); sys.exit(2)
    ids.append(str(m[0]["pm_id"]))
guard={x["name"]:x["pm2_env"]["restart_time"] for x in a if "payment" in x["name"]}
subprocess.run(["pm2","restart"]+ids,check=True,stdout=subprocess.DEVNULL)
after={x["name"]:x["pm2_env"]["restart_time"] for x in apps() if "payment" in x["name"]}
if guard!=after:
    print("ERROR: payment worker restart_time changed",guard,after); sys.exit(3)
print("restarted ids",ids,"| payment worker untouched:",guard)
'
restart_exact() { remote "python3 -c '$RESTART_PY' $(printf '%q' "$PROCESSES")"; }

(( QUIET )) && PROCESSES="$PROCESSES $QUIET_PROCESSES"
# Guard (S1): this script must never restart the VM 72 payment worker; only exact names from the list below are restarted.
for p in $PROCESSES; do
  case "$p" in *payment*|*migration*) die "refusing to restart '$p' (payment-migration is restarted by hand, only on VM 72)";; esac
done

case $MODE in
  list)
    remote "cd $APP_DIR && ls -1d dist.bak-* 2>/dev/null; echo '-- current:'; cat dist/DEPLOY_INFO 2>/dev/null || echo '(no DEPLOY_INFO)'"
    exit 0 ;;
  rollback)
    [[ "$ROLLBACK_NAME" =~ ^dist\.bak-[0-9]{12,14}$ ]] || die "--rollback needs an explicit backup name (dist.bak-YYYYMMDDHHMMSS); see --list-backups"
    echo "PLAN rollback on $HOST: restore $ROLLBACK_NAME to dist/, then pm2 restart: $PROCESSES"
    (( YES )) || { echo "(dry-run: add --yes to execute; nothing was changed)"; exit 0; }
    # atomic swap: copy backup to dist.new, then rename (no moment without dist/); keep the newest 2 dist.failed-*
    remote "cd $APP_DIR && test -d $ROLLBACK_NAME && rm -rf dist.new && cp -a $ROLLBACK_NAME dist.new && mv dist dist.failed-\$(date +%Y%m%d%H%M%S) && mv dist.new dist && ls -1d dist.failed-* | head -n -2 | xargs -r rm -rf"
    restart_exact
    verify_after=1 ;;
esac

if [[ "$MODE" == deploy ]]; then
  [[ -n "$BRANCH" ]] || die "--branch <name> is mandatory (the branch to deploy; it must be the checked-out branch)"
  cur=$(git rev-parse --abbrev-ref HEAD)
  [[ "$cur" == "$BRANCH" ]] || die "checked-out branch is '$cur', not '$BRANCH'"
  [[ -z "$(git status --porcelain)" ]] || die "working tree has uncommitted or untracked files (commit or remove them)"
  git fetch -q origin "$BRANCH" || die "cannot fetch origin/$BRANCH (push the branch first)"
  [[ "$(git rev-parse HEAD)" == "$(git rev-parse "origin/$BRANCH")" ]] || die "HEAD differs from origin/$BRANCH (push/pull first)"
  COMMIT=$(git rev-parse HEAD); SHORT=$(git rev-parse --short HEAD)
  BACKUP="dist.bak-$(date +%Y%m%d%H%M%S)"
  echo "PLAN deploy: host=$HOST branch=$BRANCH commit=$SHORT"
  echo "  1. local: npm run build (node $(node -v)); write dist/DEPLOY_INFO (commit, branch, time, user, dist hash)"
  echo "  2. $HOST: compare package.json with local (abort if different); backup: cp -a $APP_DIR/dist $APP_DIR/$BACKUP (keep last $BACKUP_KEEP timestamped backups)"
  echo "  3. rsync -a --delete dist/ -> $HOST:$APP_DIR/dist/"
  echo "  4. $HOST: pm2 restart $PROCESSES   (NOT lcm-wrk:payment-migration; NOT other hosts)"
  echo "  5. verify: pm2 online + restart counts; GET / on ports ${API_PORTS[*]}"
  echo "  Rollback: ./deploy-prod.sh --host $HOST --rollback $BACKUP --yes"
  (( YES )) || { echo "(dry-run: add --yes to execute; nothing was changed, no ssh was made)"; exit 0; }

  [[ -d node_modules ]] || die "node_modules missing: run npm ci in this checkout first"
  rlocal=$(md5sum package.json | cut -d' ' -f1)
  rrem=$(remote "md5sum $APP_DIR/package.json | cut -d' ' -f1")
  [[ "$rlocal" == "$rrem" ]] || die "package.json differs from $HOST (deps changed): run npm ci there by hand first (see CR), then re-run"
  npm run build
  HASH=$(find dist -name '*.js' -type f | sort | xargs cat | md5sum | cut -c1-12)
  printf 'commit=%s\nbranch=%s\nbuilt_at=%s\nbuilt_by=%s\ndist_hash=%s\n' "$COMMIT" "$BRANCH" "$(date '+%Y-%m-%d %H:%M:%S %z')" "$(git config user.name)" "$HASH" > dist/DEPLOY_INFO
  before=$(remote "pm2 jlist 2>/dev/null" | python3 -c "import json,sys;raw=sys.stdin.read();print(json.dumps({p['name']:p['pm2_env']['restart_time'] for p in json.loads(raw[raw.index('['):])}))")
  remote "cd $APP_DIR && cp -a dist $BACKUP && ls -1d dist.bak-* 2>/dev/null | grep -E '^dist\.bak-[0-9]{14}$' | head -n -$BACKUP_KEEP | xargs -r rm -rf"
  rsync -a --delete -e "ssh ${SSH_OPTS[*]}" ./dist/ "$SSH_USER@$HOST:$APP_DIR/dist/"
  restart_exact
  verify_after=1
fi

if [[ "${verify_after:-0}" == 1 ]]; then
  # Retry (S: VM 70 false failure at a fixed 5 s): every VERIFY_INTERVAL s (default 3), up to VERIFY_TRIES times (default 20 = ~60 s) per check.
  tries="${VERIFY_TRIES:-20}"; interval="${VERIFY_INTERVAL:-3}"; bad=0
  retry() { local i; for ((i = 1; i <= tries; i++)); do "$@" && return 0; sleep "$interval"; done; return 1; }
  pm2_online() {
    remote "pm2 jlist 2>/dev/null" | python3 -c "
import json,sys
raw=sys.stdin.read(); want=set(sys.argv[1].split())
bad=[p['name']+':'+p['pm2_env']['status'] for p in json.loads(raw[raw.index('['):]) if p['name'] in want and p['pm2_env']['status']!='online']
sys.exit(1 if bad else 0)" "$PROCESSES"
  }
  if retry pm2_online; then echo "  pm2: all online"; else echo "  pm2 NOT all online after $((tries * interval)) s"; bad=1; fi
  for port in "${API_PORTS[@]}"; do
    if retry remote "curl -fsS -m 5 http://localhost:$port/ >/dev/null"; then echo "  :$port OK"; else echo "  :$port FAILED (after $((tries * interval)) s)"; bad=1; fi
  done
  if (( bad )); then
    echo "VERIFY FAILED on $HOST - stop; other hosts untouched." >&2
    [[ "$MODE" == deploy ]] && echo "Rollback: ./deploy-prod.sh --host $HOST --rollback $BACKUP --yes" >&2
    exit 1
  fi
  [[ "$MODE" == deploy ]] && echo "Done: $SHORT on $HOST. Previous dist: $BACKUP. Restart counts before: $before"
fi

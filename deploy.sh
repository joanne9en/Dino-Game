#!/usr/bin/env bash
# Run on the Pi. Keep the previous release and image for recovery.
set -Eeuo pipefail
die() { echo "ERROR: $*" >&2; exit 1; }
[[ $# == 0 || ( $# == 1 && $1 == --check ) ]] || die "Usage: $0 [--check]"
root="$HOME/pi-motion-arcade"
cd "$root"
exec 9<"$root"
flock -n 9 || die "Another deployment is running"
base=http://127.0.0.1:8000
api=compose-live-api-1
web=compose-live-nginx-1
image=compose-live-api
compose() {
    local dir=$1
    shift
    docker compose -p compose-live -f "$dir/docker-compose.yml" "$@"
}
get() { curl -fsS --max-time 4 "$base$1"; }
idle() {
    get /api/health | python3 -c '
import json, sys
h = json.load(sys.stdin)
print("Rooms:", h["rooms_open"], "players:", h["room_players"], "motion clients:", h["active_ws_clients"])
sys.exit(0 if h["status"] == "ok" and not (h["room_players"] or h["active_ws_clients"]) else 1)'
}
verify() {
    local dir=$1 path
    docker exec "$web" nginx -t || return 1
    get /api/health | python3 -c 'import json,sys; sys.exit(json.load(sys.stdin)["status"] != "ok")' || return 1
    for path in index.html boxing.html js/dino/index.html js/dino/js/game.js; do
        get "/$path" | cmp -s - "$dir/frontend/$path" || return 1
    done
}
wait_for_site() {
    for attempt in {1..15}; do
        if verify "$1" 2>/dev/null; then return 0; fi
        sleep 2
    done
    verify "$1"
}

# The API container can predate a frontend-only release. Follow Nginx's mounts.
old=$(docker inspect -f '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' "$web")
[[ $old == "$root"/release-* && ${old##*/} =~ ^release-([0-9a-f]{7,40})(-[a-zA-Z0-9]+)?$ ]] || die "Unknown live directory: $old"
short=${BASH_REMATCH[1]}
old_image=$(docker inspect -f '{{.Image}}' "$api")
scratch=$(mktemp -d "$root/.deploy.XXXXXXXX")
restore=0
cleanup() {
    local rc=$?
    trap - EXIT
    trap '' INT TERM HUP
    if (( restore )); then
        echo "Restoring $old" >&2
        if docker tag "$old_image" "$image:latest" &&
           compose "$old" up -d --no-build --pull never --force-recreate api nginx &&
           wait_for_site "$old"; then
            echo "Previous release restored" >&2
        else
            echo "RESTORE FAILED. Check $old and image $backup" >&2
        fi
        rc=1
    fi
    rm -rf -- "$scratch"
    exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
export GIT_TERMINAL_PROMPT=0
git clone -q --single-branch -b main --no-checkout https://github.com/joanne9en/Dino-Game.git "$scratch/repo"
repo() { git -C "$scratch/repo" "$@"; }
target=$(repo rev-parse HEAD)
previous=$(repo rev-parse --verify "$short^{commit}") || die "Live commit is missing from main"
repo merge-base --is-ancestor "$previous" "$target" || die "Refusing to downgrade or replace divergent code"
echo "Live: $old  main: $target"
stage=$scratch/site
mkdir "$stage"
repo archive "$target" | tar -x -C "$stage"
compose "$stage" config --quiet
compose "$old" config --quiet
changed() {
    local rc
    repo diff --quiet "$previous" "$target" -- "$@" && return 1
    rc=$?
    (( rc == 1 )) || die "Cannot compare releases"
}
backend=(backend Dockerfile .dockerignore docker-compose.yml)
if changed "${backend[@]}"; then
    mode=full
elif changed frontend deploy/nginx.conf; then
    mode=nginx
else
    mode=none
fi
echo "Plan: $mode"
verify "$old" || die "Current site failed its health check"
idle || die "Site busy or health unavailable. Retry when players disconnect."
if [[ ${1:-} == --check || $mode == none ]]; then exit 0; fi

next="$root/release-${target:0:12}-${scratch##*.}"
backup="$image:before-${next##*/}"
docker tag "$old_image" "$backup"
if [[ $mode == full ]]; then
    docker build -t "$image:${next##*/}" "$stage"
fi
idle || die "Players connected during preparation. No switch made."
[[ $(docker inspect -f '{{.Image}}' "$api") == "$old_image" ]] || die "Live image changed"
mv -T "$stage" "$next"
restore=1
if [[ $mode == full ]]; then
    docker tag "$image:${next##*/}" "$image:latest"
    compose "$next" up -d --no-build --pull never --force-recreate api nginx
else
    compose "$next" up -d --no-build --pull never --no-deps --force-recreate nginx
fi
wait_for_site "$next"
restore=0
echo "Deployed $next. Backup: $old and $backup"

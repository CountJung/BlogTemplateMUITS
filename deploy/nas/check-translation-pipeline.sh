#!/bin/sh
# Full NAS verification using the public guide and disposable isolated containers.
set -eu
[ "$(id -u)" = 0 ] || { echo 'Run with sudo on the NAS.' >&2; exit 1; }
# Accept only an HTTPS post URL, then address the existing local reverse proxy.
url=${1:-}
[ "$#" -eq 1 ] || { echo 'Usage: check-translation-pipeline.sh HTTPS_GUIDE_URL' >&2; exit 1; }
host=$(/usr/bin/python3 -c 'import re,sys,urllib.parse as u; p=u.urlsplit(sys.argv[1]); assert p.scheme=="https" and re.fullmatch(r"[A-Za-z0-9.-]+",p.netloc) and p.path.startswith("/blog/") and not (p.query or p.fragment); print(p.netloc)' "$url")
encoded_url=$(/usr/bin/python3 -c 'import sys,urllib.parse as u; p=u.urlsplit(sys.argv[1]); print(u.urlunsplit(p._replace(path=u.quote(p.path,safe="/%"))))' "$url")
here=$(CDPATH='' cd "$(dirname "$0")" && pwd -P)
base=$(CDPATH='' cd "$here/../.." && pwd -P)
d=/usr/local/bin/docker
g() { git -c safe.directory="$base" -C "$base" "$@"; }
[ -z "$(g status --porcelain)" ] || { echo 'Canonical tree is dirty.' >&2; exit 1; }
head=$(g rev-parse HEAD)
[ "$(g rev-parse refs/remotes/origin/main)" = "$head" ]
image=blog-dsm:git-$(g rev-parse --short=12 HEAD)
engine=blog-argos:1.11.0-ko-en-offline1
"$d" image inspect "$engine" >/dev/null
if "$d" image inspect "$image" >/dev/null 2>&1; then
  [ "$("$d" image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$image")" = "$head" ]
else
  echo 'Building the blog image from the canonical Git tree. Production stays online.'
  g archive --format=tar "$head" | "$d" build -f deploy/nas/Dockerfile --label "org.opencontainers.image.revision=$head" -t "$image" -
fi
network=blog-argos-check-$$
app="$network-app"
translator="$network-translator"
umask 077
temp=$(mktemp -d /tmp/blog-argos-check.XXXXXX)
created_network=0
created_app=0
created_translator=0
cleanup() {
  [ "$created_translator" = 0 ] || "$d" rm -f "$translator" >/dev/null 2>&1 || true
  [ "$created_app" = 0 ] || "$d" rm -f "$app" >/dev/null 2>&1 || true
  [ "$created_network" = 0 ] || "$d" network rm "$network" >/dev/null 2>&1 || true
  rm -f "$temp/guide.html"
  rmdir "$temp" || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
curl --fail --silent --show-error --max-time 20 --resolve "$host:443:127.0.0.1" "$encoded_url" > "$temp/guide.html"
"$d" network create --internal "$network" >/dev/null
created_network=1
"$d" run -d --rm --name "$app" --network "$network" --memory=2g \
  -e BLOG_LOCAL_TRANSLATION=1 -e NEXTAUTH_URL=http://127.0.0.1:65002 \
  -e NEXTAUTH_SECRET=isolated-only-synthetic-argos-test-secret -e ADMIN_EMAILS=isolated-translator@example.test \
  -e GOOGLE_CLIENT_ID=synthetic -e GOOGLE_CLIENT_SECRET=synthetic \
  --entrypoint node "$image" /app/node_modules/next/dist/bin/next start -p 65002 >/dev/null
created_app=1
"$d" cp "$here/verify-translation-guide.cjs" "$app:/tmp/verify-translation-guide.cjs"
"$d" exec -i "$app" node /tmp/verify-translation-guide.cjs seed < "$temp/guide.html"
# Allow at least three 15-second worker polls before bringing the translator online.
sleep 47
"$d" exec "$app" node /tmp/verify-translation-guide.cjs offline
"$d" run -d --rm --name "$translator" --network "$network" --network-alias translator \
  --cpuset-cpus="${BLOG_ARGOS_CPUSET:-1}" --memory=2g --read-only --tmpfs /tmp:size=128m,mode=1777 \
  --cap-drop=ALL --security-opt no-new-privileges "$engine" >/dev/null
created_translator=1
"$d" exec "$app" node /tmp/verify-translation-guide.cjs probe

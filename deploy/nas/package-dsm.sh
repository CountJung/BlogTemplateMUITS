#!/bin/sh
# Export an installer that transports only files from a reviewed Git commit.
set -eu
[ "$#" -eq 2 ] || { echo 'Usage: sh deploy/nas/package-dsm.sh COMMIT ABSOLUTE_OUTPUT_FILE' >&2; exit 1; }
case "$2" in /*) ;; *) echo 'Give an absolute output path.' >&2; exit 1;; esac
[ ! -e "$2" ] && [ ! -L "$2" ] || { echo 'Output already exists; not overwritten.' >&2; exit 1; }
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd -P)
cd "$root"
revision=$(git rev-parse --verify "$1^{commit}")
tmp=$(mktemp -d "${TMPDIR:-/tmp}/blog-dsm-package.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
git archive --format=tar.gz "$revision" -- \
  .dockerignore LICENSE README.md package.json package-lock.json next.config.ts tsconfig.json next-env.d.ts \
  deploy/nas scripts/build.cjs components contexts instrumentation.ts lib locales pages types > "$tmp/source.tar.gz"
checksum=$(openssl dgst -sha256 -r "$tmp/source.tar.gz")
checksum=${checksum%% *}
{
  printf '#!/bin/sh\n# Blog DSM source commit %s\n' "$revision"
  cat <<'INSTALL'
set -eu
[ "$#" -le 1 ] || { echo 'Usage: sh blog-dsm-install.sh [ABSOLUTE_NEW_PROJECT_DIRECTORY]' >&2; exit 1; }
if [ "$(uname -m)" != x86_64 ]; then
  echo 'Run this installer on the x86_64 Synology NAS; it is not a Mac launcher.' >&2
  exit 1
fi
destination=${1:-/volume1/docker/DockerMount/Blog-DSM}
case "$destination" in /*) ;; *) echo 'Choose an absolute NAS project path.' >&2; exit 1;; esac
if [ -e "$destination" ] || [ -L "$destination" ]; then
  echo 'The destination already exists. Nothing was overwritten.' >&2
  exit 1
fi
work=$(mktemp -d "${TMPDIR:-/tmp}/blog-dsm-install.XXXXXX")
trap 'rm -rf "$work"' EXIT
if command -v base64 >/dev/null 2>&1 && command -v sha256sum >/dev/null 2>&1; then
  awk '/^__BLOG_DSM_PAYLOAD__$/ {payload=1; next} payload' "$0" |
    base64 -d > "$work/source.tar.gz"
  actual=$(sha256sum "$work/source.tar.gz")
elif command -v openssl >/dev/null 2>&1; then
  awk '/^__BLOG_DSM_PAYLOAD__$/ {payload=1; next} payload' "$0" |
    openssl base64 -d > "$work/source.tar.gz"
  actual=$(openssl dgst -sha256 -r "$work/source.tar.gz")
else
  echo 'Archive verification requires base64 + sha256sum or openssl.' >&2
  exit 1
fi
actual=${actual%% *}
INSTALL
  printf '[ "$actual" = "%s" ] || { echo "Archive checksum mismatch." >&2; exit 1; }\n' "$checksum"
  cat <<'INSTALL'
mkdir -- "$destination"
tar -xzf "$work/source.tar.gz" -C "$destination"
sh "$destination/deploy/nas/prepare-dsm.sh"
exit 0
__BLOG_DSM_PAYLOAD__
INSTALL
  openssl base64 -in "$tmp/source.tar.gz"
} > "$tmp/installer"
# No clobber even if another process creates the path while the archive is being made.
(umask 077; set -C; cat "$tmp/installer" > "$2")

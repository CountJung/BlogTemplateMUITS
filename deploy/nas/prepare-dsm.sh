#!/bin/sh
# Run on the NAS from a clean export or repository. Never touches an existing project.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd -P)
cd "$root"
die() { printf 'Blog DSM: %s\n' "$*" >&2; exit 1; }
[ "$#" -eq 0 ] || die 'Usage: sh deploy/nas/prepare-dsm.sh'
[ -f package-lock.json ] && [ -f .dockerignore ] || die 'Run from the complete source package.'
[ "$(uname -m)" = x86_64 ] || die 'This NAS launcher expects x86_64 (DS218+).'
if ! docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
  die 'Docker is unavailable. Check Container Manager or run this script with authorized sudo.'
fi
if docker compose version >/dev/null 2>&1; then
  compose() { docker compose "$@"; }
elif docker-compose version >/dev/null 2>&1; then
  compose() { docker-compose "$@"; }
else
  die 'Docker Compose is unavailable; check Container Manager installation.'
fi
[ ! -L .env ] || die 'Refusing a symlink .env.'
if [ ! -e .env ]; then
  [ ! -e blog.runtime.env ] && [ ! -L blog.runtime.env ] ||
    die 'A legacy blog.runtime.env exists. Migrate explicitly; no credential file was changed.'
  (umask 077; set -C; printf '%s\n' '# Isolated verification only; no production credentials.' 'BLOG_DSM_PREVIEW=1' > .env)
fi
[ -f .env ] || die 'Expected a regular .env.'
if [ -L docker-compose.yml ]; then die 'Refusing a symlink docker-compose.yml.'; fi
if [ -e docker-compose.yml ]; then
  cmp -s deploy/nas/docker-compose.yml docker-compose.yml || die 'Existing YAML differs. It was not overwritten.'
else
  (set -C; cat deploy/nas/docker-compose.yml > docker-compose.yml)
fi
# Quiet config validation never prints environment values.
compose -p blog-dsm -f docker-compose.yml config --quiet
printf '%s\n' 'Blog DSM: building Linux image. Existing containers and volumes are not changed.'
compose -p blog-dsm -f docker-compose.yml build
printf '\n%s\n' 'Blog DSM: image ready. Open Container Manager > Project > Create.'
printf '  Project name: blog-dsm\n  Directory: %s\n  Use existing docker-compose.yml; skip Web Station.\n' "$root"
printf '%s\n' '  Start the project from DSM. No host port or reverse proxy was configured.'

#!/bin/sh
set -eu
die() { printf 'Blog DSM: %s\n' "$*" >&2; exit 1; }
case "${BLOG_DSM_PREVIEW:-0}" in
  1)
    [ -z "${GOOGLE_CLIENT_ID:-}${GOOGLE_CLIENT_SECRET:-}${ADMIN_EMAILS:-}${NEXTAUTH_SECRET:-}" ] ||
      die 'Preview refuses authentication settings. Do not place production values in preview.'
    # Preview has no login and no published port. Keep the ephemeral signing value out of tool output
    # and the Compose environment, and never accept it as an operating credential.
    NEXTAUTH_SECRET=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')
    NEXTAUTH_URL=http://localhost:65002
    export NEXTAUTH_SECRET NEXTAUTH_URL
    ;;
  0)
    case "${NEXTAUTH_URL:-}" in https://*) ;; *) die 'Production requires the HTTPS NEXTAUTH_URL.' ;; esac
    [ -n "${NEXTAUTH_SECRET:-}" ] && [ -n "${GOOGLE_CLIENT_ID:-}" ] &&
      [ -n "${GOOGLE_CLIENT_SECRET:-}" ] && [ -n "${ADMIN_EMAILS:-}" ] ||
      die 'Production authentication settings are incomplete.'
    ;;
  *) die 'BLOG_DSM_PREVIEW must be 0 or 1.' ;;
esac
exec npm start

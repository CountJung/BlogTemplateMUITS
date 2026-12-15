#!/bin/sh
# DSM: disposable offline smoke test only. It does not alter the blog project.
set -eu
[ "$(uname -m)" = x86_64 ] || { echo 'The NAS worker image is intended for x86_64.' >&2; exit 1; }
[ "$(id -u)" = 0 ] || { echo 'Run with sudo in the NAS terminal.' >&2; exit 1; }
here=$(CDPATH='' cd "$(dirname "$0")" && pwd -P)
docker=/usr/local/bin/docker
image=blog-argos:1.11.0-ko-en-offline1
cpu=${BLOG_ARGOS_CPUSET:-1}
case "$cpu" in ''|*[!0-9]*) echo 'BLOG_ARGOS_CPUSET must be one CPU index.' >&2; exit 1;; esac
case "${1:-}" in
  --reuse-image)
    [ "$#" -eq 1 ]
    "$docker" image inspect --format '{{.Id}}' "$image" >/dev/null
    ;;
  '')
    [ "$#" -eq 0 ]
    for pair in ko_en en_ko; do
      model="$here/translator/models/$pair.argosmodel"
      [ -f "$model" ] && [ ! -L "$model" ] || { echo "Missing local Argos model: $pair.argosmodel" >&2; exit 1; }
    done
    "$docker" build -t "$image" "$here/translator"
    ;;
  *) echo 'Usage: check-translation.sh [--reuse-image]' >&2; exit 1;;
esac
"$docker" run --rm -i --network none --cpuset-cpus="$cpu" --memory=2g \
  --read-only --tmpfs /tmp:size=128m,mode=1777 --cap-drop=ALL --security-opt no-new-privileges \
  --entrypoint python "$image" - "$cpu" <<'PY'
import os
import resource
import sys
from time import monotonic
if os.sched_getaffinity(0) != {int(sys.argv[1])}:
    raise SystemExit("CPU affinity mismatch; translation test stopped")
print(f"CPU_AFFINITY={sys.argv[1]}")
from server import translate_item, translate
tests = (
    ("ko", "en", "게시글을 올리고 저장 경로를 확인하세요."),
    ("en", "ko", "Publish a blog post and check the storage path."),
)
for source, target, sample in tests:
    start = monotonic()
    output = translate_item(translate.get_translation_from_codes(source, target), sample)
    letters = [ch for ch in output if (("가" <= ch <= "힣") if target == "ko" else ("a" <= ch.lower() <= "z"))]
    if len(letters) < 3 or output == sample:
        raise SystemExit("Unexpected translation output")
    print(f"{source.upper()}_TO_{target.upper()}=OK ELAPSED_S={monotonic()-start:.2f}")
print(f"PEAK_RSS_KIB={resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}")
print("BLOG_ARGOS_OFFLINE=OK")
PY

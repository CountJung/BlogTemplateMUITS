"""Install only the two pinned local model artifacts; never contacts a model host."""
import hashlib
from pathlib import Path
import sys

from argostranslate import package

MODELS = {
    "ko_en": "6da8f3db6ca40f42b1875570a1c06856f6e17c7ef62845d85de217ba548c1471",
    "en_ko": "e03d8e65e6d44525ec5808c3409fcf8728c76c2c76925372b6d3dc3278de17fc",
}
directory = Path(sys.argv[1])
verified = []
for pair, checksum in MODELS.items():
    path = directory / (pair + ".argosmodel")
    if not path.is_file() or path.is_symlink():
        raise SystemExit(f"Missing local Argos model: {path.name}")
    with path.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    if digest != checksum:
        raise SystemExit(f"Argos model checksum mismatch: {path.name}")
    verified.append(path)
for path in verified:
    package.install_from_path(path)

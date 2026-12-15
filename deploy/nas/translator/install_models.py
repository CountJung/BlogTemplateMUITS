import hashlib
import tempfile
from pathlib import Path
from urllib.request import urlopen
from argostranslate import package
models = {
  "ko_en": "6da8f3db6ca40f42b1875570a1c06856f6e17c7ef62845d85de217ba548c1471",
  "en_ko": "e03d8e65e6d44525ec5808c3409fcf8728c76c2c76925372b6d3dc3278de17fc",
}
with tempfile.TemporaryDirectory() as work:
    for pair, checksum in models.items():
        path = Path(work) / (pair + ".argosmodel")
        digest = hashlib.sha256()
        with urlopen(f"https://argos-net.com/v1/translate-{pair}-1_1.argosmodel", timeout=90) as source, path.open("wb") as target:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(chunk)
                target.write(chunk)
        if digest.hexdigest() != checksum:
            raise SystemExit("Argos model checksum mismatch")
        package.install_from_path(path)

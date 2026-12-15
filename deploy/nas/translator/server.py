"""Private single-worker Argos service. Never logs content or opens a public port."""
import json
import re
from http.server import BaseHTTPRequestHandler, HTTPServer

from argostranslate import translate

TO = {"ko": "en", "en": "ko"}
SENTENCE_BREAK = re.compile(r"(?<=[.!?。！？])\s+")


class OfflineSentenceSplitter:
    def __init__(self, _package):
        pass

    def split_sentences(self, text):
        return [sentence for sentence in SENTENCE_BREAK.split(text.strip()) if sentence]


# Argos 1.11.0 uses this hook for sentence boundaries. Its default Stanza
# backend refreshes resources and ships with legacy, incompatible model data.
# Split bounded snippets locally; decoding is still Argos/CTranslate2.
translate.StanzaSentencizer = OfflineSentenceSplitter


def translate_item(engine, text):
    if not text.strip():
        return ""
    # Bound an individual decoding context. Prefer whitespace boundaries.
    chunks = re.findall(r".{1,520}(?:\s+|$)|.{1,520}", text.replace("\n", " "))
    return " ".join(engine.translate(chunk.strip()) for chunk in chunks if chunk.strip())


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def send_json(self, status, value):
        body = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        if self.path != "/translate":
            return self.send_json(404, {"error": "not_found"})
        self.connection.settimeout(10)
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 160_000:
                raise ValueError
            payload = json.loads(self.rfile.read(size))
            source, texts = payload["source"], payload["text"]
            if source not in TO or not isinstance(texts, list) or not 1 <= len(texts) <= 12:
                raise ValueError
            if any(not isinstance(t, str) or len(t) > 40_000 for t in texts):
                raise ValueError
        except (TypeError, KeyError, ValueError, OSError):
            return self.send_json(400, {"error": "invalid_request"})
        try:
            engine = translate.get_translation_from_codes(source, TO[source])
            result = [translate_item(engine, item) for item in texts]
        except Exception:
            return self.send_json(503, {"error": "translation_failed"})
        return self.send_json(200, result)


if __name__ == "__main__":
    HTTPServer(("0.0.0.0", 5000), Handler).serve_forever()

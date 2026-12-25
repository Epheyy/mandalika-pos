#!/usr/bin/env python3
"""A small stand-in for the two Google addresses that upload.py uses, on 127.0.0.1, for backup.test.sh.

Usage: fake_gcs.py <port> <folder>. Objects are stored as <folder>/objects/<bucket>/<name>. The file <folder>/mode
changes how an upload ends: "503", "503-monthly" (only the monthly bucket),
"cut" (the line drops), "other-md5" or anything else for a normal answer.
"""
import base64
import hashlib
import http.server
import os
import sys

TOKEN = "test-token-not-a-secret"


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def answer(self, status, body=b"", headers=()):
        self.send_response(status)
        for name, value in headers:
            self.send_header(name, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.endswith("/token") and self.headers.get("Metadata-Flavor") == "Google":
            return self.answer(200, b'{"access_token":"%s"}' % TOKEN.encode())
        self.answer(404)

    def do_PUT(self):
        try:
            with open(os.path.join(FOLDER, "mode")) as handle:
                mode = handle.read().strip()
        except OSError:
            mode = ""
        length = int(self.headers["Content-Length"])
        if mode == "cut":
            self.rfile.read(length // 2)
            self.close_connection = True
            return
        data = self.rfile.read(length)
        if self.headers.get("Authorization") != "Bearer " + TOKEN:
            return self.answer(401, b"<Error><Code>AuthenticationRequired</Code></Error>")
        if mode == "503" or (mode == "503-monthly" and self.path.startswith("/monthly/")):
            return self.answer(503, b"<Error><Code>SlowDown</Code></Error>")
        md5 = base64.b64encode(hashlib.md5(data).digest()).decode()
        if self.headers.get("Content-MD5") != md5:
            return self.answer(400, b"<Error><Code>BadDigest</Code></Error>")
        path = os.path.join(FOLDER, "objects", *self.path.lstrip("/").split("/"))
        if self.headers.get("x-goog-if-generation-match") == "0" and os.path.exists(path):
            return self.answer(412, b"<Error><Code>PreconditionFailed</Code></Error>")
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as handle:
            handle.write(data)
        if mode == "other-md5":
            md5 = base64.b64encode(hashlib.md5(data + b"x").digest()).decode()
        self.answer(200, headers=[("x-goog-hash", "crc32c=AAAAAA==,md5=" + md5)])


if __name__ == "__main__":
    FOLDER = sys.argv[2]
    server = http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), Handler)
    with open(os.path.join(FOLDER, "ready"), "w") as handle:
        handle.write("ready")
    server.serve_forever()

#!/usr/bin/env python3
"""Store one file in a Google Cloud Storage bucket, under its own name, without ever replacing an object.

Usage: upload.py <file> <bucket>
The job's service account needs only the right to create objects. Exit 0 only when Google confirmed the whole file.
"""
import base64
import hashlib
import http.client
import json
import os
import re
import sys
import urllib.parse
import urllib.request

# The two addresses can be replaced for the tests, which have their own small server.
METADATA = os.environ.get("METADATA_ENDPOINT", "http://metadata.google.internal")
STORAGE = os.environ.get("GCS_ENDPOINT", "https://storage.googleapis.com")
TIMEOUT = 300


def token():
    request = urllib.request.Request(
        METADATA + "/computeMetadata/v1/instance/service-accounts/default/token", headers={"Metadata-Flavor": "Google"}
    )
    with urllib.request.urlopen(request, timeout=30) as answer:
        return json.load(answer)["access_token"]


def md5_of(path):
    digest = hashlib.md5(usedforsecurity=False)
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return base64.b64encode(digest.digest()).decode()


def upload(path, bucket):
    name = os.path.basename(path)
    md5 = md5_of(path)
    target = urllib.parse.urlsplit(STORAGE)
    kind = http.client.HTTPSConnection if target.scheme == "https" else http.client.HTTPConnection
    headers = {
        "Authorization": "Bearer " + token(),
        "Content-Length": str(os.path.getsize(path)),
        "Content-Type": "application/octet-stream",
        "Content-MD5": md5,
        "x-goog-if-generation-match": "0",  # only when no object has this name yet
    }
    connection = kind(target.netloc, timeout=TIMEOUT)
    try:
        with open(path, "rb") as body:
            connection.request("PUT", "/%s/%s" % (bucket, urllib.parse.quote(name)), body=body, headers=headers)
        answer = connection.getresponse()
        text = answer.read().decode("utf-8", "replace")
        if answer.status != 200:
            code = re.search(r"<Code>([A-Za-z]+)</Code>", text)
            raise RuntimeError("status %d %s" % (answer.status, code.group(1) if code else ""))
        stored = re.findall(r"md5=([A-Za-z0-9+/=]+)", ",".join(answer.headers.get_all("x-goog-hash") or []))
        if any(value != md5 for value in stored):
            raise RuntimeError("Google stored other content than the file")
    finally:
        connection.close()


def main(argv):
    if len(argv) != 3:
        print("usage: upload.py <file> <bucket>", file=sys.stderr)
        return 2
    path, bucket = argv[1], argv[2]
    try:
        upload(path, bucket)
    except Exception as error:  # every failure ends the run; the message never holds the token
        reason = str(error) if isinstance(error, RuntimeError) else type(error).__name__
        print("UPLOAD FAILED to bucket %s: %s" % (bucket, reason.strip()), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))

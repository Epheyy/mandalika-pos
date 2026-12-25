"""What setup.py and check.py share: the names of everything the backup uses in Google Cloud, and how gcloud is asked."""
import json
import os
import re
import shutil
import subprocess
from pathlib import Path

PROJECT = "mandalika-pos"
REGION = "asia-southeast2"
JOB = "mandalika-backup"
SCHEDULE = "mandalika-backup-daily"
SECRET = "DATABASE_URL_SUPABASE"
# Retention is a rule of a whole bucket, so the two kinds of copy have a bucket each. A copy is deleted the day after its
# retention ends. 731 days, so that 24 months with a leap year fit.
DAILY = "mandalika-pos-backup-daily"
MONTHLY = "mandalika-pos-backup-monthly"
BUCKETS = {DAILY: {"class": "NEARLINE", "days": 35}, MONTHLY: {"class": "ARCHIVE", "days": 731}}
# The job's own account may only create objects and read one secret. The schedule has another one that only starts it.
RUN_ACCOUNT = f"mandalika-backup-run@{PROJECT}.iam.gserviceaccount.com"
START_ACCOUNT = f"mandalika-backup-start@{PROJECT}.iam.gserviceaccount.com"
CREATE_ONLY = "roles/storage.objectCreator"
RECIPIENTS = Path(__file__).with_name("recipients.txt")
DAY = 86400


class CloudError(Exception):
    """gcloud could not do or answer what it was asked."""


def gcloud(*args):
    """Run one gcloud command and return its answer as parsed JSON (None when it says nothing)."""
    program = shutil.which("gcloud")
    if not program:
        raise CloudError("gcloud is not installed or not on PATH")
    done = subprocess.run([program, *args, "--project", PROJECT, "--format=json", "--quiet"], capture_output=True,
                          text=True, encoding="utf-8", errors="replace", stdin=subprocess.DEVNULL,
                          env={**os.environ, "CLOUDSDK_CORE_DISABLE_FILE_LOGGING": "1"})
    if done.returncode != 0:
        raise CloudError(f"gcloud {' '.join(args[:4])}: {done.stderr.strip()[-600:]}")
    try:
        return json.loads(done.stdout or "null")
    except ValueError:
        return None


def public_keys(path=RECIPIENTS):
    """The two public keys, or None when the file does not hold exactly two different ones (the rule of run.sh)."""
    lines = [line.rstrip("\r") for line in Path(path).read_text(encoding="utf-8").split("\n")]
    keys = [line for line in lines if line.strip() and not line.lstrip().startswith("#")]
    good = len(keys) == 2 and keys[0] != keys[1] and all(re.fullmatch(r"age1pq1[0-9a-z]+", key) for key in keys)
    return keys if good else None

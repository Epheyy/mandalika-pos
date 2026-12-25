#!/usr/bin/env python3
"""Is the daily backup in Google Cloud fresh, complete and in the right place? Read-only.

    python ops/backup/check.py

It looks at the names, sizes and times of the copies, never at their content. That a copy can be opened and restored
is a separate test: ops/backup/restore.sh.

Exit code: 0 = right, 1 = something is wrong, 2 = Google could not be asked.
"""
import argparse
import re
import sys
from datetime import datetime, timedelta, timezone

import cloud
from cloud import (BUCKETS, CREATE_ONLY, DAILY, DAY, JOB, MONTHLY, REGION, RUN_ACCOUNT, SCHEDULE, CloudError)

JAKARTA = timezone(timedelta(hours=7))
MAX_AGE = timedelta(hours=26)
SMALLEST = 10 * 1024
NAME = re.compile(r"mandalika_([A-Za-z0-9-]+)_\d{8}T\d{6}Z_[0-9a-f]{16}\.dump\.age")
EVERYBODY = {"allUsers", "allAuthenticatedUsers"}


def created(copy):
    return datetime.fromisoformat(copy["timeCreated"].replace("Z", "+00:00"))


def read_facts():
    buckets = {b["name"]: b for b in cloud.gcloud("storage", "buckets", "list", "--raw")}
    present = [name for name in BUCKETS if name in buckets]
    return {
        "buckets": buckets,
        "policies": {name: cloud.gcloud("storage", "buckets", "get-iam-policy", f"gs://{name}") for name in present},
        "copies": {name: sorted(cloud.gcloud("storage", "objects", "list", f"gs://{name}/**", "--raw") or [],
                                key=created) for name in present},
        "schedules": cloud.gcloud("scheduler", "jobs", "list", f"--location={REGION}") or [],
        "jobs": cloud.gcloud("run", "jobs", "list", f"--region={REGION}") or [],
    }


def bucket_problems(name, facts):
    bucket = facts["buckets"].get(name)
    if bucket is None:
        return [f"the bucket {name} does not exist"]
    problems = []
    if bucket.get("location", "").lower() != REGION:
        problems.append(f"{name} is in {bucket.get('location')}, not in {REGION}")
    access = bucket.get("iamConfiguration", {})
    if access.get("publicAccessPrevention") != "enforced":
        problems.append(f"public access is not blocked on {name}")
    if not access.get("uniformBucketLevelAccess", {}).get("enabled"):
        problems.append(f"uniform access is off on {name}")
    days = BUCKETS[name]["days"]
    if int(bucket.get("retentionPolicy", {}).get("retentionPeriod", 0)) < days * DAY:
        problems.append(f"the retention of {name} is shorter than {days} days")
    for binding in facts["policies"][name].get("bindings", []):
        for member in binding["members"]:
            ours = member == "serviceAccount:" + RUN_ACCOUNT and binding["role"] == CREATE_ONLY
            if member in EVERYBODY:
                problems.append(f"everybody on the internet has {binding['role']} on {name}")
            elif not ours and not member.startswith("projectOwner:"):
                problems.append(f"{member} has {binding['role']} on {name}")
    return problems


def copy_problems(facts, now):
    problems = []
    daily = facts["copies"].get(DAILY, [])
    if not daily:
        problems.append("there is no daily copy")
    else:
        newest = daily[-1]
        size = int(newest["size"])
        if now - created(newest) > MAX_AGE:
            problems.append(f"the newest daily copy is older than 26 hours ({newest['name']})")
        if not NAME.fullmatch(newest["name"]):
            problems.append(f"the newest file in {DAILY} is not named like a copy: {newest['name']}")
        if size < SMALLEST:
            problems.append(f"the newest daily copy has only {size} bytes")
        if len(daily) > 1 and size * 2 < int(daily[-2]["size"]):
            problems.append(f"the newest daily copy ({size} bytes) is less than half of the one before "
                            f"({daily[-2]['size']} bytes): was data lost?")
    today = now.astimezone(JAKARTA)
    if today.day >= 4 and MONTHLY in facts["copies"]:
        this_month = [c for c in facts["copies"][MONTHLY] if NAME.fullmatch(c["name"]) and int(c["size"]) >= SMALLEST
                      and created(c).astimezone(JAKARTA).strftime("%Y-%m") == today.strftime("%Y-%m")]
        if not this_month:
            problems.append(f"there is no monthly copy of {today:%Y-%m}")
    return problems


def job_problems(facts):
    problems = []
    schedule = next((s for s in facts["schedules"] if s["name"].split("/")[-1] == SCHEDULE), None)
    if schedule is None:
        problems.append(f"the schedule {SCHEDULE} does not exist")
    elif schedule.get("state") != "ENABLED":
        problems.append(f"the schedule {SCHEDULE} is {schedule.get('state')}")
    job = next((j for j in facts["jobs"] if j["metadata"]["name"] == JOB), None)
    if job is None:
        problems.append(f"the job {JOB} does not exist")
    else:
        account = job["spec"]["template"]["spec"]["template"]["spec"].get("serviceAccountName", "")
        if account != RUN_ACCOUNT:
            problems.append(f"the job runs as {account or 'the default account'}, not as {RUN_ACCOUNT}")
    return problems


def find_problems(facts, now):
    """Everything that is wrong, one sentence each."""
    return ([p for name in BUCKETS for p in bucket_problems(name, facts)] + copy_problems(facts, now)
            + job_problems(facts))


def summary(facts, now):
    lines = []
    for name in BUCKETS:
        copies = facts["copies"].get(name, [])
        if not copies:
            lines.append(f"{name}: no copy")
            continue
        newest = copies[-1]
        hours = (now - created(newest)).total_seconds() / 3600
        match = NAME.fullmatch(newest["name"])
        lines.append(f"{name}: {len(copies)} copies, the oldest {(now - created(copies[0])).days} days old, the newest "
                     f"{hours:.1f} hours old, {newest['size']} bytes, from database {match.group(1) if match else '?'}")
    monthly = facts["buckets"].get(MONTHLY, {}).get("retentionPolicy", {})
    lines.append("the monthly retention is " + ("locked" if monthly.get("isLocked") else "NOT locked yet"))
    return lines


def main(argv=None, now=None):
    argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter).parse_args(argv)
    now = now or datetime.now(timezone.utc)
    try:
        facts = read_facts()
        lines, problems = summary(facts, now), find_problems(facts, now)
    except (CloudError, OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as error:
        print(f"could not ask Google: {error!r}", file=sys.stderr)
        return 2
    print("\n".join(lines))
    print("\n".join("NOT RIGHT: " + p for p in problems) or "OK: fresh, complete and in the right place")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

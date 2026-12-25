#!/usr/bin/env python3
"""Create what the daily backup needs in Google Cloud. Run it through setup.sh, which also prepares the image folder.

    setup.py --alert-email <address> [--apply --source <folder> --commit <sha>]
    setup.py --lock-monthly [--apply]

Without --apply it only reads and prints what it would run. It can be run again at any time: what already fits is left
alone, a retention is never made shorter, and the retention lock is never part of --apply. Steps for the owner:
docs/runbooks/backup.md

Exit code: 0 = done, 1 = something to put right first, 2 = Google could not be asked or could not do it.
"""
import argparse
import json
import shlex
import sys
import tempfile
from pathlib import Path

import cloud
from cloud import (BUCKETS, CREATE_ONLY, DAILY, DAY, JOB, MONTHLY, REGION, RUN_ACCOUNT, SCHEDULE, SECRET,
                   START_ACCOUNT, CloudError)

SERVICES = ["run", "cloudscheduler", "secretmanager", "monitoring", "storage", "artifactregistry", "cloudbuild"]
READ_SECRET = "roles/secretmanager.secretAccessor"
ENV = {"DAILY_BUCKET": DAILY, "MONTHLY_BUCKET": MONTHLY}
CRON, ZONE = "30 2 * * *", "Asia/Jakarta"
RUN_URI = f"https://run.googleapis.com/v2/projects/{cloud.PROJECT}/locations/{REGION}/jobs/{JOB}:run"
RUNS = "run.googleapis.com/job/completed_execution_count"
# No successful run for 26 hours. Only a PromQL alert can look back that far; beyond 25 hours Google calls it Preview.
MISSING_QUERY = ('(sum(increase(run_googleapis_com:job_completed_execution_count{monitored_resource="cloud_run_job",'
                 f'job_name="{JOB}",result="succeeded"}}[26h])) or vector(0)) < 1')


class Stop(Exception):
    """Something a person has to put right before the set-up can go on."""


def policies(channel):
    """The two alerts, by the value of their label "mandalika"."""
    failed = {"filter": f'metric.type="{RUNS}" AND resource.type="cloud_run_job" AND resource.labels.job_name="{JOB}"'
                        ' AND metric.labels.result="failed"',
              "comparison": "COMPARISON_GT", "thresholdValue": 0, "duration": "0s",
              "aggregations": [{"alignmentPeriod": "300s", "perSeriesAligner": "ALIGN_SUM"}]}
    missing = {"query": MISSING_QUERY, "duration": "0s", "evaluationInterval": "300s", "disableMetricValidation": True}
    wanted = {
        "backup-failed": ("Backup database: a run failed", "conditionThreshold", failed),
        "backup-missing": ("Backup database: no good run for 26 hours", "conditionPrometheusQueryLanguage", missing),
    }
    return {key: {"displayName": title, "combiner": "OR", "userLabels": {"mandalika": key},
                  "conditions": [{"displayName": title, kind: condition}], "notificationChannels": [channel],
                  "documentation": {"mimeType": "text/markdown",
                                    "content": "What to do: docs/runbooks/backup.md, \"When an alert comes\"."}}
            for key, (title, kind, condition) in wanted.items()}


def alert_fits(found, wanted):
    """Whether an alert has the wanted conditions. Google adds fields of its own and may leave out a zero value."""
    conditions = found.get("conditions", [])
    if len(conditions) != len(wanted["conditions"]):
        return False
    for condition, want in zip(conditions, wanted["conditions"]):
        for kind, fields in want.items():
            if kind == "displayName":
                continue
            there = condition.get(kind)
            if there is None:
                return False
            for name, value in fields.items():
                if name == "disableMetricValidation":  # an instruction to Google, not a part of the condition
                    continue
                if there.get(name, value if value in (0, "0s") else None) != value:
                    return False
    return True


class Setup:
    def __init__(self, apply, folder):
        self.apply = apply
        self.folder = Path(folder)  # for the small files that some commands read
        self.wrong = []
        self.off = []  # services that are not enabled yet

    def ok(self, text):
        print("ok " + text)

    def change(self, *args):
        print(("RUN " if self.apply else "WOULD RUN ") + "gcloud " + shlex.join(args), flush=True)
        return cloud.gcloud(*args) if self.apply else None

    def listing(self, service, *args):
        """A list from a service. In a dry run a service that is still off holds nothing, and cannot be asked."""
        if not self.apply and service in self.off:
            return []
        return cloud.gcloud(*args) or []

    def not_right(self, text):
        self.wrong.append(text)
        print("NOT RIGHT: " + text)

    def file(self, name, content):
        path = self.folder / name
        path.write_text(json.dumps(content), encoding="utf-8")
        return str(path)

    def checks(self, keys):
        account = cloud.gcloud("auth", "list", "--filter=status:ACTIVE")[0]["account"]
        policy = cloud.gcloud("projects", "get-iam-policy", cloud.PROJECT)
        if not any(b["role"] == "roles/owner" and "user:" + account in b["members"] for b in policy["bindings"]):
            raise Stop("the signed-in account is not an owner of the project")
        self.ok("the signed-in account is an owner of the project")
        if keys:
            self.ok("two public keys, ending in " + " and ".join(key[-12:] for key in keys)
                    + " (compare with your two files)")
        elif self.apply:
            raise Stop("ops/backup/recipients.txt does not hold two different public keys that start with age1pq1")
        else:
            self.not_right("ops/backup/recipients.txt does not hold the two public keys yet; --apply will refuse")
        enabled = {s["config"]["name"] for s in cloud.gcloud("services", "list", "--enabled")}
        self.off = [name for name in SERVICES if f"{name}.googleapis.com" not in enabled]
        if self.off:
            self.change("services", "enable", *[f"{name}.googleapis.com" for name in self.off])
        else:
            self.ok("the needed services are enabled")

    def accounts(self):
        have = {a["email"] for a in cloud.gcloud("iam", "service-accounts", "list")}
        for email, title in ((RUN_ACCOUNT, "Backup job: create copies, read one secret"),
                             (START_ACCOUNT, "Backup schedule: start the backup job")):
            if email in have:
                self.ok("account " + email)
            else:
                self.change("iam", "service-accounts", "create", email.split("@")[0], f"--display-name={title}")

    def buckets(self):
        have = {b["name"]: b for b in self.listing("storage", "storage", "buckets", "list", "--raw")}
        for name, want in BUCKETS.items():
            self.bucket(name, want, have.get(name))
            self.bucket_rights(name, exists=name in have or self.apply)

    def bucket(self, name, want, found):
        rule = {"rule": [{"action": {"type": "Delete"}, "condition": {"age": want["days"] + 1}}]}
        flags = {
            "class": f"--default-storage-class={want['class']}",
            "uniform": "--uniform-bucket-level-access",
            "public": "--public-access-prevention",
            "retention": f"--retention-period=P{want['days']}D",
            "soft": "--soft-delete-duration=7d",
            "lifecycle": "--lifecycle-file=" + self.file(f"lifecycle-{name}.json", rule),
        }
        if found is None:
            self.change("storage", "buckets", "create", f"gs://{name}", f"--location={REGION}", *flags.values())
            return
        if found.get("location", "").lower() != REGION:
            raise Stop(f"the bucket {name} is in {found.get('location')}, not in {REGION}; a bucket cannot be moved")
        access = found.get("iamConfiguration", {})
        retention = found.get("retentionPolicy", {})
        seconds = int(retention.get("retentionPeriod", 0))
        differs = {
            "class": found.get("storageClass") != want["class"],
            "uniform": not access.get("uniformBucketLevelAccess", {}).get("enabled"),
            "public": access.get("publicAccessPrevention") != "enforced",
            "retention": seconds < want["days"] * DAY and not retention.get("isLocked"),
            "soft": int(found.get("softDeletePolicy", {}).get("retentionDurationSeconds", 0)) != 7 * DAY,
            "lifecycle": found.get("lifecycle", {}).get("rule") != rule["rule"],
        }
        if seconds > want["days"] * DAY:
            print(f"note: {name} keeps copies for {seconds // DAY} days, longer than {want['days']}; left as it is")
        elif seconds < want["days"] * DAY and retention.get("isLocked"):
            self.not_right(f"{name} is locked at {seconds // DAY} days, shorter than {want['days']}")
        changed = [flags[key] for key, is_different in differs.items() if is_different]
        if changed:
            self.change("storage", "buckets", "update", f"gs://{name}", *changed)
        else:
            self.ok("bucket " + name)

    def bucket_rights(self, name, exists):
        member = "serviceAccount:" + RUN_ACCOUNT
        bindings = cloud.gcloud("storage", "buckets", "get-iam-policy", f"gs://{name}").get("bindings", []) if exists else []
        if not exists:
            print(f"note: after {name} is created, the automatic rights of project editors and viewers are removed")
        has = False
        for binding in bindings:
            role = binding["role"]
            for other in binding["members"]:
                if other == member and role == CREATE_ONLY:
                    has = True
                elif other.startswith(("projectEditor:", "projectViewer:")):
                    self.change("storage", "buckets", "remove-iam-policy-binding", f"gs://{name}",
                                f"--member={other}", f"--role={role}")
                elif not other.startswith("projectOwner:"):
                    self.not_right(f"{other} has {role} on {name}; remove it by hand if it should not be there")
        if has:
            self.ok(f"the job may create objects in {name}")
        else:
            self.change("storage", "buckets", "add-iam-policy-binding", f"gs://{name}", f"--member={member}",
                        f"--role={CREATE_ONLY}")

    def secret_right(self):
        member = "serviceAccount:" + RUN_ACCOUNT
        bindings = []
        if self.apply or "secretmanager" not in self.off:
            if SECRET not in {s["name"].split("/")[-1] for s in cloud.gcloud("secrets", "list")}:
                raise Stop(f"the secret {SECRET} does not exist")
            bindings = cloud.gcloud("secrets", "get-iam-policy", SECRET).get("bindings", [])
        if any(b["role"] == READ_SECRET and member in b["members"] for b in bindings):
            self.ok("the job may read " + SECRET)
        else:
            self.change("secrets", "add-iam-policy-binding", SECRET, f"--member={member}", f"--role={READ_SECRET}")

    def alerts(self, address):
        channels = self.listing("monitoring", "beta", "monitoring", "channels", "list")
        channel = next((c["name"] for c in channels
                        if c.get("type") == "email" and c.get("labels", {}).get("email_address") == address), None)
        if channel:
            self.ok("the e-mail channel for alerts")
        else:
            made = self.change("beta", "monitoring", "channels", "create", "--display-name=Backup alerts",
                               "--type=email", f"--channel-labels=email_address={address}")
            channel = made["name"] if made else "<the new channel>"
        have = {p.get("userLabels", {}).get("mandalika"): p
                for p in self.listing("monitoring", "monitoring", "policies", "list")}
        for key, policy in policies(channel).items():
            found = have.get(key)
            if found is None:
                self.change("monitoring", "policies", "create",
                            "--policy-from-file=" + self.file(key + ".json", policy))
            elif channel not in found.get("notificationChannels", []) or not found.get("enabled", True):
                self.not_right(f"the alert {key} is switched off or writes to another address; correct it in the "
                               "console, or delete it and run this again")
            elif alert_fits(found, policy):
                self.ok("alert " + key)
            else:
                # The file replaces the whole alert, so the addresses it already writes to go into it.
                kept = {**policy, "enabled": True, "notificationChannels": found["notificationChannels"]}
                self.change("monitoring", "policies", "update", found["name"],
                            "--policy-from-file=" + self.file(key + ".json", kept))

    def job(self, source, commit):
        found = next((j for j in self.listing("run", "run", "jobs", "list", f"--region={REGION}")
                      if j["metadata"]["name"] == JOB), None)
        if found and job_fits(found, commit):
            self.ok(f"job {JOB} at {commit[:7]}")
        else:
            if self.apply:
                print("building the image and creating the job takes some minutes", flush=True)
            self.change("run", "jobs", "deploy", JOB, f"--source={source}", f"--region={REGION}",
                        f"--service-account={RUN_ACCOUNT}", f"--set-secrets=DATABASE_URL={SECRET}:latest",
                        "--set-env-vars=" + ",".join(f"{k}={v}" for k, v in ENV.items()), "--tasks=1",
                        "--max-retries=1", "--task-timeout=20m", "--cpu=1", "--memory=2Gi",
                        f"--labels=commit-sha={commit}")
        member = "serviceAccount:" + START_ACCOUNT
        exists = found is not None or self.apply
        bindings = (cloud.gcloud("run", "jobs", "get-iam-policy", JOB, f"--region={REGION}").get("bindings", [])
                    if exists else [])
        if any(b["role"] == "roles/run.invoker" and member in b["members"] for b in bindings):
            self.ok("the schedule's account may start the job")
        else:
            self.change("run", "jobs", "add-iam-policy-binding", JOB, f"--region={REGION}", f"--member={member}",
                        "--role=roles/run.invoker")

    def schedule(self):
        listed = self.listing("cloudscheduler", "scheduler", "jobs", "list", f"--location={REGION}")
        found = next((s for s in listed if s["name"].split("/")[-1] == SCHEDULE), None)
        flags = [f"--location={REGION}", f"--schedule={CRON}", f"--time-zone={ZONE}", f"--uri={RUN_URI}",
                 "--http-method=POST", f"--oauth-service-account-email={START_ACCOUNT}", "--attempt-deadline=60s",
                 "--max-retry-attempts=3"]
        if found is None:
            self.change("scheduler", "jobs", "create", "http", SCHEDULE, *flags)
            return
        if schedule_fits(found):
            self.ok(f"schedule {SCHEDULE}, every day at 02:30 in Jakarta")
        else:
            self.change("scheduler", "jobs", "update", "http", SCHEDULE, *flags)
        if found.get("state") != "ENABLED":
            self.not_right(f"the schedule is {found.get('state')}; resume it: gcloud scheduler jobs resume {SCHEDULE} "
                           f"--location={REGION} --project={cloud.PROJECT}")


def job_fits(job, commit):
    task = job["spec"]["template"]["spec"]
    spec = task["template"]["spec"]
    container = spec["containers"][0]
    values = {e["name"]: e.get("value") for e in container.get("env", [])}
    secrets = {e["name"]: (e["valueFrom"]["secretKeyRef"]["name"], e["valueFrom"]["secretKeyRef"]["key"])
               for e in container.get("env", []) if "valueFrom" in e}
    limits = container.get("resources", {}).get("limits", {})
    return (job["metadata"].get("labels", {}).get("commit-sha") == commit
            and spec.get("serviceAccountName") == RUN_ACCOUNT
            and secrets == {"DATABASE_URL": (SECRET, "latest")}
            and {k: values.get(k) for k in ENV} == ENV
            and task.get("taskCount", 1) == 1 and int(spec.get("maxRetries", -1)) == 1
            and int(spec.get("timeoutSeconds", 0)) == 1200
            and limits.get("cpu") in ("1", "1000m") and limits.get("memory") == "2Gi")


def schedule_fits(found):
    target = found.get("httpTarget", {})
    return (found.get("schedule") == CRON and found.get("timeZone") == ZONE and target.get("uri") == RUN_URI
            and target.get("httpMethod") == "POST"
            and target.get("oauthToken", {}).get("serviceAccountEmail") == START_ACCOUNT
            and found.get("attemptDeadline") == "60s" and found.get("retryConfig", {}).get("retryCount") == 3)


def lock_monthly(apply):
    bucket = next((b for b in cloud.gcloud("storage", "buckets", "list", "--raw") if b["name"] == MONTHLY), None)
    if bucket is None:
        raise Stop(f"the bucket {MONTHLY} does not exist")
    retention = bucket.get("retentionPolicy", {})
    if retention.get("isLocked"):
        print(f"ok {MONTHLY} is already locked")
        return
    days = BUCKETS[MONTHLY]["days"]
    if int(retention.get("retentionPeriod", 0)) != days * DAY:
        raise Stop(f"the retention of {MONTHLY} is not exactly {days} days; run --apply first")
    if not cloud.gcloud("storage", "objects", "list", f"gs://{MONTHLY}/**", "--raw"):
        raise Stop(f"{MONTHLY} holds no copy yet; make and check one first")
    print(f"""This locks the retention of {MONTHLY} at {days} days. It can never be undone:
- no copy in it can be deleted or changed before it is {days} days old, by anybody, Google included;
- the retention can be made longer but never shorter;
- the Google project {cloud.PROJECT} cannot be deleted while such a copy exists.""")
    if not apply:
        print(f"WOULD RUN gcloud storage buckets update gs://{MONTHLY} --lock-retention-period")
        print("\nNothing was changed. To lock it, run it again with --lock-monthly --apply.")
        return
    if input("Type the bucket name to lock it: ").strip() != MONTHLY:
        raise Stop("the name does not match; nothing was changed")
    cloud.gcloud("storage", "buckets", "update", f"gs://{MONTHLY}", "--lock-retention-period")
    print(f"ok {MONTHLY} is locked")


def next_steps():
    where = f"--region={REGION} --project={cloud.PROJECT}"
    print(f"""
Next, in this order (a new right can need some minutes; if a step fails, wait and run this script again):
  gcloud run jobs execute {JOB} {where} --update-env-vars=BACKUP_MONTHLY=always --wait
  python ops/backup/check.py
The alert "no good run for 26 hours" must send an e-mail before the first run and close after it.""")


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--alert-email")
    parser.add_argument("--source", default="<image folder>")
    parser.add_argument("--commit", default="")
    parser.add_argument("--lock-monthly", action="store_true")
    args = parser.parse_args(argv)
    if args.lock_monthly == bool(args.alert_email):
        parser.error("give either --alert-email <address> or --lock-monthly; --apply to change something")
    if args.apply and not args.lock_monthly and not (args.commit and Path(args.source, "Dockerfile").is_file()):
        parser.error("--apply needs --source and --commit; run setup.sh, which makes them")
    try:
        if args.lock_monthly:
            lock_monthly(args.apply)
            return 0
        with tempfile.TemporaryDirectory() as folder:
            setup = Setup(args.apply, folder)
            setup.checks(cloud.public_keys())
            setup.accounts()
            setup.buckets()
            setup.secret_right()
            setup.alerts(args.alert_email)
            setup.job(args.source, args.commit)
            setup.schedule()
    except Stop as stop:
        print(f"STOPPED: {stop}", file=sys.stderr)
        return 1
    except (CloudError, OSError, ValueError, KeyError, IndexError, TypeError) as error:
        print(f"STOPPED, Google could not be asked or could not do it: {error!r}", file=sys.stderr)
        return 2
    if setup.wrong:
        print(f"\n{len(setup.wrong)} point(s) marked NOT RIGHT above need a person.")
    if args.apply:
        next_steps()
    else:
        print("\nNothing was changed. To do the steps marked WOULD RUN, run it again with --apply.")
    return 1 if setup.wrong else 0


if __name__ == "__main__":
    sys.exit(main())

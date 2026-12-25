"""Unit tests for setup.py: a made-up Google Cloud that remembers what was made. Nothing is asked of the real one.

Run: python -m unittest discover -s ops/backup -p "test_*.py"
"""
import contextlib
import io
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import cloud

# A fuse: a test that reaches the real gcloud function cannot start a program.
cloud.subprocess = mock.Mock(**{"run.side_effect": AssertionError("a test tried to start gcloud")})
import setup

KEYS = ["age1pq1" + "q" * 20, "age1pq1" + "p" * 20]
COMMIT = "a" * 40
ADDRESS = "alerts@example.com"
CHANGING = {"create", "update", "deploy", "enable", "add-iam-policy-binding", "remove-iam-policy-binding"}


def flags_of(args):
    return dict(arg[2:].split("=", 1) if "=" in arg else (arg[2:], True) for arg in args if arg.startswith("--"))


class FakeCloud:
    def __init__(self):
        self.changes, self.fail, self.owner = [], None, True
        self.services, self.accounts, self.channels, self.policies = ["run.googleapis.com"], [], [], []
        self.buckets, self.bucket_policies, self.jobs, self.schedules, self.objects = {}, {}, [], [], []
        self.secret_bindings, self.job_bindings = [], []

    def __call__(self, *args):
        args = [a for a in args]
        words = [a for a in args if not a.startswith("--")]
        flags = flags_of(args)
        if self.fail and " ".join(words).startswith(self.fail):
            raise cloud.CloudError("no permission")
        if CHANGING & set(words) or "--lock-retention-period" in args:
            self.changes.append(args)
        match words:
            case ["auth", "list"]:
                return [{"account": "owner@example.com"}]
            case ["projects", "get-iam-policy", _]:
                role = "roles/owner" if self.owner else "roles/viewer"
                return {"bindings": [{"role": role, "members": ["user:owner@example.com"]}]}
            case ["services", "list"]:
                return [{"config": {"name": name}} for name in self.services]
            case ["services", "enable", *names]:
                self.services += names
            case ["iam", "service-accounts", "list"]:
                return [{"email": email} for email in self.accounts]
            case ["iam", "service-accounts", "create", name]:
                self.accounts.append(f"{name}@{cloud.PROJECT}.iam.gserviceaccount.com")
            case ["storage", "buckets", "list"]:
                return json.loads(json.dumps(list(self.buckets.values())))
            case ["storage", "buckets", "create" | "update" as verb, url]:
                self.set_bucket(url[len("gs://"):], flags, verb)
            case ["storage", "buckets", "get-iam-policy", url]:
                return {"bindings": json.loads(json.dumps(self.bucket_policies[url[len("gs://"):]]))}
            case ["storage", "buckets", "add-iam-policy-binding", url]:
                self.bucket_policies[url[len("gs://"):]].append({"role": flags["role"], "members": [flags["member"]]})
            case ["storage", "buckets", "remove-iam-policy-binding", url]:
                for binding in self.bucket_policies[url[len("gs://"):]]:
                    if binding["role"] == flags["role"]:
                        binding["members"].remove(flags["member"])
            case ["storage", "objects", "list", _]:
                return self.objects
            case ["secrets", "list"]:
                return [{"name": "projects/1/secrets/" + cloud.SECRET}]
            case ["secrets", "get-iam-policy", _]:
                return {"bindings": self.secret_bindings}
            case ["secrets", "add-iam-policy-binding", name]:
                self.secret_bindings.append({"role": flags["role"], "members": [flags["member"]], "secret": name})
            case ["beta", "monitoring", "channels", "list"]:
                return self.channels
            case ["beta", "monitoring", "channels", "create"]:
                address = flags["channel-labels"].split("=", 1)[1]
                self.channels.append({"name": "channels/1", "type": flags["type"],
                                      "labels": {"email_address": address}})
                return self.channels[-1]
            case ["monitoring", "policies", "list"]:
                return self.policies
            case ["monitoring", "policies", "create"]:
                name = f"projects/p/alertPolicies/{len(self.policies) + 1}"
                self.policies.append(stored_policy(name, flags["policy-from-file"]))
            case ["monitoring", "policies", "update", name]:
                at = [policy["name"] for policy in self.policies].index(name)
                self.policies[at] = stored_policy(name, flags["policy-from-file"])
            case ["run", "jobs", "list"]:
                return self.jobs
            case ["run", "jobs", "deploy", name]:
                self.jobs = [job_from(name, flags)]
            case ["run", "jobs", "get-iam-policy", _]:
                return {"bindings": self.job_bindings}
            case ["run", "jobs", "add-iam-policy-binding", _]:
                self.job_bindings.append({"role": flags["role"], "members": [flags["member"]]})
            case ["scheduler", "jobs", "list"]:
                return self.schedules
            case ["scheduler", "jobs", "create" | "update", "http", name]:
                self.schedules = [{
                    "name": f"projects/p/locations/r/jobs/{name}", "state": "ENABLED", "schedule": flags["schedule"],
                    "timeZone": flags["time-zone"], "attemptDeadline": flags["attempt-deadline"],
                    "retryConfig": {"retryCount": int(flags["max-retry-attempts"])},
                    "httpTarget": {"uri": flags["uri"], "httpMethod": flags["http-method"],
                                   "oauthToken": {"serviceAccountEmail": flags["oauth-service-account-email"]}}}]
            case _:
                raise AssertionError(f"unexpected gcloud call: {args}")
        return None

    def set_bucket(self, name, flags, verb):
        if verb == "create":
            self.buckets[name] = {"name": name, "location": flags["location"].upper(), "iamConfiguration": {}}
            self.bucket_policies[name] = [
                {"role": "roles/storage.legacyBucketOwner",
                 "members": ["projectEditor:mandalika-pos", "projectOwner:mandalika-pos"]},
                {"role": "roles/storage.legacyBucketReader", "members": ["projectViewer:mandalika-pos"]}]
        found = self.buckets[name]
        access = found["iamConfiguration"]
        if "default-storage-class" in flags:
            found["storageClass"] = flags["default-storage-class"]
        if "uniform-bucket-level-access" in flags:
            access["uniformBucketLevelAccess"] = {"enabled": True}
        if "public-access-prevention" in flags:
            access["publicAccessPrevention"] = "enforced"
        if "retention-period" in flags:
            found["retentionPolicy"] = {"retentionPeriod": str(int(flags["retention-period"][1:-1]) * 86400)}
        if "soft-delete-duration" in flags:
            found["softDeletePolicy"] = {"retentionDurationSeconds": "604800"}
        if "lifecycle-file" in flags:
            found["lifecycle"] = json.loads(Path(flags["lifecycle-file"]).read_text(encoding="utf-8"))
        if "lock-retention-period" in flags:
            found["retentionPolicy"]["isLocked"] = True


def stored_policy(name, path):
    """A policy as Google gives it back: with names of its own, and without the values that are zero."""
    policy = json.loads(Path(path).read_text(encoding="utf-8"))
    for number, condition in enumerate(policy["conditions"]):
        condition["name"] = f"{name}/conditions/{number}"
        for part in condition.values():
            if isinstance(part, dict):
                for key in [k for k, v in part.items() if v in (0, "0s")]:
                    del part[key]
    return {"name": name, "enabled": True, **policy}


def job_from(name, flags):
    env = [{"name": k, "value": v} for k, v in (pair.split("=") for pair in flags["set-env-vars"].split(","))]
    variable, secret = flags["set-secrets"].split("=")
    env.append({"name": variable, "valueFrom": {"secretKeyRef": dict(zip(("name", "key"), secret.split(":")))}})
    container = {"env": env, "resources": {"limits": {"cpu": flags["cpu"], "memory": flags["memory"]}}}
    spec = {"serviceAccountName": flags["service-account"], "maxRetries": int(flags["max-retries"]),
            "timeoutSeconds": str(int(flags["task-timeout"].removesuffix("m")) * 60), "containers": [container]}
    return {"metadata": {"name": name, "labels": dict([flags["labels"].split("=")])},
            "spec": {"template": {"spec": {"taskCount": int(flags["tasks"]), "template": {"spec": spec}}}}}


class Base(unittest.TestCase):
    def setUp(self):
        self.google = FakeCloud()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        Path(folder.name, "Dockerfile").write_text("FROM x\n", encoding="utf-8")
        self.apply = ["--alert-email", ADDRESS, "--apply", "--source", folder.name, "--commit", COMMIT]
        self.keys = KEYS
        for patch in (mock.patch.object(cloud, "gcloud", self.google),
                      mock.patch.object(cloud, "public_keys", lambda: self.keys)):
            patch.start()
            self.addCleanup(patch.stop)

    def run_setup(self, argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = setup.main(argv)
        return code, out.getvalue()


class Apply(Base):
    def test_without_apply_nothing_changes(self):
        code, out = self.run_setup(["--alert-email", ADDRESS])
        self.assertEqual(code, 0, out)
        self.assertEqual(self.google.changes, [])
        for step in ("services enable", "service-accounts create", "buckets create", "secrets add-iam-policy-binding",
                     "channels create", "policies create", "run jobs deploy", "scheduler jobs create"):
            self.assertIn(step, out)

    def test_apply_from_nothing_then_a_second_run_changes_nothing(self):
        code, out = self.run_setup(self.apply)
        self.assertEqual(code, 0, out)
        google = self.google
        self.assertEqual(sorted(google.accounts), sorted([cloud.RUN_ACCOUNT, cloud.START_ACCOUNT]))
        self.assertEqual({name: b["retentionPolicy"] for name, b in google.buckets.items()},
                         {cloud.DAILY: {"retentionPeriod": str(35 * 86400)},
                          cloud.MONTHLY: {"retentionPeriod": str(731 * 86400)}})
        self.assertEqual([b["lifecycle"]["rule"][0]["condition"]["age"] for b in google.buckets.values()], [36, 732])
        self.assertEqual([p["userLabels"]["mandalika"] for p in google.policies], ["backup-failed", "backup-missing"])
        self.assertEqual([p["notificationChannels"] for p in google.policies], [["channels/1"]] * 2)
        self.assertEqual(len(google.jobs), 1)
        self.assertEqual(google.job_bindings, [{"role": "roles/run.invoker",
                                                "members": ["serviceAccount:" + cloud.START_ACCOUNT]}])
        self.assertEqual(google.schedules[0]["schedule"], "30 2 * * *")

        google.changes.clear()
        code, out = self.run_setup(self.apply)
        self.assertEqual(code, 0, out)
        self.assertEqual(google.changes, [])
        self.assertNotIn("RUN gcloud", out)

    def test_what_is_set_up(self):
        self.run_setup(self.apply)
        google = self.google
        self.assertEqual({name: b["storageClass"] for name, b in google.buckets.items()},
                         {cloud.DAILY: "NEARLINE", cloud.MONTHLY: "ARCHIVE"})
        self.assertEqual((google.schedules[0]["timeZone"], google.schedules[0]["schedule"]),
                         ("Asia/Jakarta", "30 2 * * *"))
        self.assertEqual(google.jobs[0]["spec"]["template"]["spec"]["template"]["spec"]["timeoutSeconds"], "1200")
        failed = google.policies[0]["conditions"][0]["conditionThreshold"]
        self.assertIn('metric.labels.result="failed"', failed["filter"])
        self.assertEqual(failed["comparison"], "COMPARISON_GT")
        query = google.policies[1]["conditions"][0]["conditionPrometheusQueryLanguage"]["query"]
        self.assertIn('result="succeeded"}[26h]', query)
        self.assertTrue(query.endswith(" < 1"), query)

    def test_a_changed_alert_is_updated_once(self):
        self.run_setup(self.apply)
        self.google.policies[1]["notificationChannels"].append("channels/added-by-hand")
        with mock.patch.object(setup, "MISSING_QUERY", setup.MISSING_QUERY.replace("[26h]", "[25h]")):
            self.google.changes.clear()
            code, out = self.run_setup(["--alert-email", ADDRESS])
            self.assertEqual((code, self.google.changes), (0, []), out)
            self.assertIn("WOULD RUN gcloud monitoring policies update projects/p/alertPolicies/2", out)
            code, out = self.run_setup(self.apply)
            self.assertEqual(code, 0, out)
            self.assertEqual([c[:4] for c in self.google.changes],
                             [["monitoring", "policies", "update", "projects/p/alertPolicies/2"]])
            found = self.google.policies[1]
            self.assertIn("[25h]", found["conditions"][0]["conditionPrometheusQueryLanguage"]["query"])
            self.assertEqual(found["notificationChannels"], ["channels/1", "channels/added-by-hand"])
            self.google.changes.clear()
            self.run_setup(self.apply)
            self.assertEqual(self.google.changes, [])

    def test_a_switched_off_alert_is_reported_and_left(self):
        self.run_setup(self.apply)
        self.google.policies[0]["enabled"] = False
        self.google.changes.clear()
        code, out = self.run_setup(self.apply)
        self.assertEqual((code, self.google.changes), (1, []), out)
        self.assertIn("NOT RIGHT: the alert backup-failed is switched off", out)

    def test_the_job_account_gets_two_kinds_of_rights_and_none_on_the_project(self):
        self.run_setup(self.apply)
        member = "serviceAccount:" + cloud.RUN_ACCOUNT
        rights = sorted((name, b["role"]) for name, bindings in self.google.bucket_policies.items()
                        for b in bindings if member in b["members"])
        self.assertEqual(rights, [(cloud.DAILY, cloud.CREATE_ONLY), (cloud.MONTHLY, cloud.CREATE_ONLY)])
        self.assertEqual([(b["secret"], b["role"]) for b in self.google.secret_bindings],
                         [(cloud.SECRET, "roles/secretmanager.secretAccessor")])
        self.assertFalse([c for c in self.google.changes if c[0] == "projects"])
        for bindings in self.google.bucket_policies.values():
            members = [m for b in bindings for m in b["members"]]
            self.assertFalse([m for m in members if m.startswith(("projectEditor:", "projectViewer:"))])

    def test_apply_never_locks(self):
        self.run_setup(self.apply)
        self.run_setup(self.apply)
        self.assertFalse([c for c in self.google.changes if "--lock-retention-period" in c])

    def test_a_longer_retention_is_never_made_shorter(self):
        self.run_setup(self.apply)
        self.google.buckets[cloud.DAILY]["retentionPolicy"] = {"retentionPeriod": str(100 * 86400)}
        self.google.changes.clear()
        code, out = self.run_setup(self.apply)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.google.changes, [])
        self.assertIn("longer than 35", out)

    def test_only_what_differs_is_updated(self):
        self.run_setup(self.apply)
        self.google.buckets[cloud.DAILY]["iamConfiguration"].pop("publicAccessPrevention")
        self.google.changes.clear()
        self.run_setup(self.apply)
        self.assertEqual(self.google.changes, [["storage", "buckets", "update", "gs://" + cloud.DAILY,
                                                "--public-access-prevention"]])

    def test_a_new_commit_deploys_the_job_again(self):
        self.run_setup(self.apply)
        self.google.changes.clear()
        self.run_setup(self.apply[:-1] + ["b" * 40])
        self.assertEqual([c[:3] for c in self.google.changes], [["run", "jobs", "deploy"]])

    def test_an_unknown_member_is_reported_and_left(self):
        self.run_setup(self.apply)
        self.google.bucket_policies[cloud.DAILY].append(
            {"role": "roles/storage.objectViewer", "members": ["user:someone@example.com"]})
        self.google.changes.clear()
        code, out = self.run_setup(self.apply)
        self.assertEqual(code, 1)
        self.assertEqual(self.google.changes, [])
        self.assertIn("NOT RIGHT: user:someone@example.com", out)


class Refusals(Base):
    def test_a_list_that_fails_stops_the_run(self):
        for command in ("iam service-accounts list", "storage buckets list", "run jobs list"):
            with self.subTest(command):
                google = self.google
                google.__init__()
                google.fail = command
                code, out = self.run_setup(self.apply)
                self.assertEqual(code, 2, out)
                what = command.rsplit(" ", 1)[0]
                self.assertFalse([c for c in google.changes if " ".join(c).startswith(what)], google.changes)

    def test_a_bucket_elsewhere_stops_the_run(self):
        self.google.buckets[cloud.DAILY] = {"name": cloud.DAILY, "location": "US", "iamConfiguration": {}}
        code, out = self.run_setup(self.apply)
        self.assertEqual(code, 1)
        self.assertIn("is in US", out)
        self.assertFalse([c for c in self.google.changes if c[:2] == ["storage", "buckets"]])

    def test_missing_keys_are_refused_before_the_first_change(self):
        self.keys = None
        code, out = self.run_setup(self.apply)
        self.assertEqual(code, 1, out)
        self.assertEqual(self.google.changes, [])

    def test_only_an_owner(self):
        self.google.owner = False
        code, out = self.run_setup(self.apply)
        self.assertEqual(code, 1, out)
        self.assertEqual(self.google.changes, [])


class Lock(Base):
    def lock(self, answer):
        with mock.patch("builtins.input", lambda _: answer):
            return self.run_setup(["--lock-monthly", "--apply"])

    def ready(self):
        self.run_setup(self.apply)
        self.google.objects = [{"name": "a copy"}]
        self.google.changes.clear()

    def test_without_apply_it_only_shows_the_lock(self):
        self.ready()
        with mock.patch("builtins.input", side_effect=AssertionError("a dry run asked for the name")):
            code, out = self.run_setup(["--lock-monthly"])
        self.assertEqual(code, 0, out)
        self.assertIn("can never be undone", out)
        self.assertIn("WOULD RUN gcloud storage buckets update", out)
        self.assertEqual(self.google.changes, [])

    def test_the_wrong_name_changes_nothing(self):
        self.ready()
        code, out = self.lock("yes")
        self.assertEqual(code, 1, out)
        self.assertIn("can never be undone", out)
        self.assertEqual(self.google.changes, [])

    def test_the_bucket_name_locks(self):
        self.ready()
        code, out = self.lock(cloud.MONTHLY)
        self.assertEqual(code, 0, out)
        self.assertEqual(self.google.changes,
                         [["storage", "buckets", "update", "gs://" + cloud.MONTHLY, "--lock-retention-period"]])

    def test_no_lock_without_a_copy_or_with_another_retention(self):
        self.ready()
        self.google.objects = []
        self.assertEqual(self.lock(cloud.MONTHLY)[0], 1)
        self.google.objects = [{"name": "a copy"}]
        self.google.buckets[cloud.MONTHLY]["retentionPolicy"] = {"retentionPeriod": str(800 * 86400)}
        self.assertEqual(self.lock(cloud.MONTHLY)[0], 1)
        self.assertEqual(self.google.changes, [])


class Keys(unittest.TestCase):
    def test_exactly_two_different_new_keys(self):
        cases = {
            ("# keys", *KEYS): KEYS,
            ("# keys",): None,
            (KEYS[0],): None,
            (KEYS[0], KEYS[0]): None,
            (*KEYS, "age1pq1" + "z" * 20): None,
            (KEYS[0], "age1" + "q" * 20): None,
        }
        with tempfile.TemporaryDirectory() as folder:
            for lines, want in cases.items():
                path = Path(folder, "recipients.txt")
                path.write_text("\r\n".join(lines) + "\r\n", encoding="utf-8", newline="")
                self.assertEqual(cloud.public_keys(path), want, lines)


if __name__ == "__main__":
    unittest.main()

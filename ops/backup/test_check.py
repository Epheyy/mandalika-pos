"""Unit tests for check.py: made-up answers from Google, no network.

Run: python -m unittest discover -s ops/backup -p "test_*.py"
"""
import contextlib
import copy
import io
import unittest
from datetime import datetime, timedelta, timezone
from unittest import mock

import check
import cloud

# A fuse: a test that reaches the real gcloud function cannot start a program.
cloud.subprocess = mock.Mock(**{"run.side_effect": AssertionError("a test tried to start gcloud")})

NOW = datetime(2026, 5, 20, 3, 0, tzinfo=timezone.utc)
ME = "serviceAccount:" + cloud.RUN_ACCOUNT


def stamp(moment):
    return moment.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def copy_of(hours=1, size=2_000_000, name="mandalika_abcdefgh_20260519T193000Z_0123456789abcdef.dump.age", now=NOW):
    return {"name": name, "size": str(size), "timeCreated": stamp(now - timedelta(hours=hours))}


def bucket(days):
    return {"location": "ASIA-SOUTHEAST2", "retentionPolicy": {"retentionPeriod": str(days * 86400)},
            "iamConfiguration": {"publicAccessPrevention": "enforced", "uniformBucketLevelAccess": {"enabled": True}}}


def policy():
    return {"bindings": [{"role": "roles/storage.legacyBucketOwner", "members": ["projectOwner:mandalika-pos"]},
                         {"role": cloud.CREATE_ONLY, "members": [ME]}]}


def good_facts():
    return {
        "buckets": {cloud.DAILY: bucket(35), cloud.MONTHLY: bucket(731)},
        "policies": {cloud.DAILY: policy(), cloud.MONTHLY: policy()},
        "copies": {cloud.DAILY: [copy_of(25), copy_of(1)], cloud.MONTHLY: [copy_of(24 * 18)]},
        "schedules": [{"name": "projects/p/locations/r/jobs/" + cloud.SCHEDULE, "state": "ENABLED"}],
        "jobs": [{"metadata": {"name": cloud.JOB},
                  "spec": {"template": {"spec": {"template": {"spec": {"serviceAccountName": cloud.RUN_ACCOUNT}}}}}}],
    }


class Problems(unittest.TestCase):
    def one(self, change, expected, now=NOW):
        facts = good_facts()
        change(facts)
        problems = check.find_problems(facts, now)
        self.assertEqual(len(problems), 1, problems)
        self.assertIn(expected, problems[0])

    def test_a_good_set_up_has_no_problem(self):
        self.assertEqual(check.find_problems(good_facts(), NOW), [])

    def test_age_of_the_newest_daily_copy(self):
        facts = good_facts()
        facts["copies"][cloud.DAILY] = [copy_of(25 + 59 / 60)]
        self.assertEqual(check.find_problems(facts, NOW), [])
        self.one(lambda f: f["copies"].update({cloud.DAILY: [copy_of(26 + 1 / 60)]}), "older than 26 hours")
        self.one(lambda f: f["copies"].update({cloud.DAILY: []}), "there is no daily copy")

    def test_name_and_size_of_the_newest_daily_copy(self):
        self.one(lambda f: f["copies"].update({cloud.DAILY: [copy_of(name="notes.txt")]}), "not named like a copy")
        self.one(lambda f: f["copies"].update({cloud.DAILY: [copy_of(size=10239)]}), "has only 10239 bytes")
        self.one(lambda f: f["copies"].update({cloud.DAILY: [copy_of(25, size=4_000_001), copy_of(size=2_000_000)]}),
                 "less than half")

    def test_bucket_rules(self):
        for name, days in ((cloud.DAILY, 35), (cloud.MONTHLY, 731)):
            self.one(lambda f: f["buckets"][name].update(location="US"), "is in US")
            self.one(lambda f: f["buckets"][name]["iamConfiguration"].update(publicAccessPrevention="inherited"),
                     "public access is not blocked")
            self.one(lambda f: f["buckets"][name]["iamConfiguration"].pop("uniformBucketLevelAccess"),
                     "uniform access is off")
            self.one(lambda f: f["buckets"][name]["retentionPolicy"].update(retentionPeriod=str(days * 86400 - 1)),
                     f"shorter than {days} days")

    def test_rights_on_a_bucket(self):
        def add(member, role="roles/storage.objectViewer"):
            return lambda f: f["policies"][cloud.DAILY]["bindings"].append({"role": role, "members": [member]})

        self.one(add("allUsers"), "everybody on the internet")
        self.one(add("user:someone@example.com"), "user:someone@example.com has")
        self.one(add(ME, "roles/storage.objectAdmin"), "objectAdmin")

    def test_a_missing_bucket(self):
        def gone(facts):
            del facts["buckets"][cloud.MONTHLY], facts["policies"][cloud.MONTHLY], facts["copies"][cloud.MONTHLY]

        self.one(gone, "does not exist")

    def test_monthly_copy_from_day_4_in_jakarta(self):
        day_3 = datetime(2026, 6, 3, 16, 59, tzinfo=timezone.utc)  # 23:59 on 3 June in Jakarta
        day_4 = day_3 + timedelta(minutes=2)
        facts = good_facts()
        facts["copies"] = {cloud.DAILY: [copy_of(now=day_3)], cloud.MONTHLY: [copy_of(24 * 20, now=day_3)]}
        self.assertEqual(check.find_problems(facts, day_3), [])
        facts["copies"][cloud.DAILY] = [copy_of(now=day_4)]
        self.assertEqual(check.find_problems(facts, day_4), ["there is no monthly copy of 2026-06"])
        # Made on 31 May in UTC, which is already 1 June in Jakarta.
        facts["copies"][cloud.MONTHLY] = [{**copy_of(), "timeCreated": "2026-05-31T19:30:00.000Z"}]
        self.assertEqual(check.find_problems(facts, day_4), [])

    def test_schedule_and_job(self):
        self.one(lambda f: f["schedules"].clear(), "does not exist")
        self.one(lambda f: f["schedules"][0].update(state="PAUSED"), "is PAUSED")
        self.one(lambda f: f["jobs"].clear(), "does not exist")
        self.one(lambda f: f["jobs"][0]["spec"]["template"]["spec"]["template"]["spec"].pop("serviceAccountName"),
                 "the default account")


def answers(facts):
    def gcloud(*args):
        if args[:3] == ("storage", "buckets", "list"):
            return [{**value, "name": name} for name, value in facts["buckets"].items()]
        if args[:3] == ("storage", "buckets", "get-iam-policy"):
            return copy.deepcopy(facts["policies"][args[3][len("gs://"):]])
        if args[:3] == ("storage", "objects", "list"):
            return facts["copies"][args[3][len("gs://"):-len("/**")]]
        if args[:3] == ("scheduler", "jobs", "list"):
            return facts["schedules"]
        if args[:3] == ("run", "jobs", "list"):
            return facts["jobs"]
        raise AssertionError(f"check.py must only read; it asked for {args}")

    return gcloud


class Command(unittest.TestCase):
    def run_check(self, gcloud):
        out = io.StringIO()
        with mock.patch.object(cloud, "gcloud", gcloud), contextlib.redirect_stdout(out), \
                contextlib.redirect_stderr(out):
            code = check.main([], now=NOW)
        return code, out.getvalue()

    def test_right(self):
        code, out = self.run_check(answers(good_facts()))
        self.assertEqual(code, 0, out)
        self.assertIn("from database abcdefgh", out)
        self.assertIn("NOT locked yet", out)
        self.assertTrue(out.strip().endswith("OK: fresh, complete and in the right place"))

    def test_wrong(self):
        facts = good_facts()
        facts["copies"][cloud.DAILY] = []
        code, out = self.run_check(answers(facts))
        self.assertEqual(code, 1)
        self.assertIn("NOT RIGHT: there is no daily copy", out)

    def test_google_cannot_be_asked(self):
        def gcloud(*args):
            raise cloud.CloudError("not signed in")

        code, out = self.run_check(gcloud)
        self.assertEqual(code, 2)
        self.assertNotIn("OK", out)

    def test_an_answer_that_cannot_be_read_is_not_ok(self):
        facts = good_facts()
        del facts["copies"][cloud.DAILY][1]["timeCreated"]
        code, out = self.run_check(answers(facts))
        self.assertEqual(code, 2)
        self.assertNotIn("OK", out)


if __name__ == "__main__":
    unittest.main()

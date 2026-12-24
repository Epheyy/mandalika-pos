"""Unit tests for check_runtime_account.py: made-up answers from Google, no network.

Run: python -m unittest discover -s scripts -p "test_check_runtime_account.py"
"""
import contextlib
import copy
import io
import json
import subprocess
import unittest
from unittest import mock

import check_runtime_account as cra

ACCESSOR = "roles/secretmanager.secretAccessor"
EMAIL = "shop-run@shop.iam.gserviceaccount.com"
ME = "serviceAccount:" + EMAIL
OTHER = "serviceAccount:1-compute@developer.gserviceaccount.com"


def binding(role, *members, **extra):
    return {"role": role, "members": list(members), **extra}


def good_facts():
    """A server that uses secrets A and B (B as a file), and an account with exactly those rights."""
    return {
        "email": EMAIL,
        "version": {"metadata": {"name": "shop-00007-abc"}, "spec": {
            "serviceAccountName": EMAIL,
            "containers": [{"env": [
                {"name": "PLAIN", "value": "x"},
                {"name": "TOKEN", "valueFrom": {"secretKeyRef": {"name": "A", "key": "latest"}}},
            ]}],
            "volumes": [{"name": "v", "secret": {"secretName": "B"}}],
        }},
        "account": {"email": EMAIL},
        "keys": [],
        "account_policy": {},
        "project_policy": {"bindings": [binding("roles/owner", "user:owner@example.com"), binding("roles/viewer", OTHER)]},
        "secret_policies": {
            "A": {"bindings": [binding(ACCESSOR, ME, OTHER)]},
            "B": {"bindings": [binding(ACCESSOR, ME)]},
            "NOT_USED": {"bindings": [binding(ACCESSOR, OTHER)]},
        },
    }


class CheckTests(unittest.TestCase):
    def setUp(self):
        self.facts = good_facts()

    def problems(self):
        before = copy.deepcopy(self.facts)
        found = cra.find_problems(self.facts)
        self.assertEqual(self.facts, before, "the check must not change what it was given")
        return found

    def assertOneProblem(self, *words):
        found = self.problems()
        self.assertEqual(len(found), 1, found)
        for word in words:
            self.assertIn(word, found[0])

    def test_exactly_the_right_rights_have_no_problem(self):
        self.assertEqual(self.problems(), [])

    def test_missing_account(self):
        self.facts["account"] = None
        self.assertOneProblem("does not exist")

    def test_disabled_account(self):
        self.facts["account"]["disabled"] = True
        self.assertOneProblem("disabled")

    def test_needed_secret_without_the_right(self):
        self.facts["secret_policies"]["A"] = {}
        self.assertOneProblem("missing", "read A")

    def test_needed_secret_mounted_as_a_file_without_the_right(self):
        self.facts["secret_policies"]["B"] = {"bindings": [binding(ACCESSOR, OTHER)]}
        self.assertOneProblem("missing", "read B")

    def test_needed_secret_that_does_not_exist(self):
        del self.facts["secret_policies"]["A"]
        self.assertOneProblem("missing", "read A")

    def test_right_on_a_secret_the_server_does_not_use(self):
        self.facts["secret_policies"]["NOT_USED"]["bindings"][0]["members"].append(ME)
        self.assertOneProblem("does not use", "NOT_USED")

    def test_more_than_reading_a_needed_secret(self):
        self.facts["secret_policies"]["A"]["bindings"].append(binding("roles/secretmanager.admin", ME))
        self.assertOneProblem("A", "roles/secretmanager.admin")

    def test_right_with_a_condition_does_not_count(self):
        self.facts["secret_policies"]["A"] = {"bindings": [binding(ACCESSOR, ME, condition={"title": "until June"})]}
        self.assertOneProblem("missing", "read A", "condition")

    def test_right_for_the_whole_project(self):
        self.facts["project_policy"]["bindings"].append(binding("roles/editor", ME))
        self.assertOneProblem("whole project", "roles/editor")

    def test_right_for_the_whole_project_with_a_condition(self):
        self.facts["project_policy"]["bindings"].append(binding("roles/editor", ME, condition={"title": "nights"}))
        self.assertOneProblem("whole project", "roles/editor")

    def test_right_with_a_condition_on_a_secret_the_server_does_not_use(self):
        self.facts["secret_policies"]["NOT_USED"]["bindings"].append(binding(ACCESSOR, ME, condition={"title": "nights"}))
        self.assertOneProblem("does not use", "NOT_USED")

    def test_key_made_by_a_person(self):
        self.facts["keys"] = [{"name": "projects/x/keys/1"}]
        self.assertOneProblem("key")

    def test_a_secret_that_is_open_to_everybody(self):
        for everybody in ("allUsers", "allAuthenticatedUsers"):
            with self.subTest(everybody):
                self.facts = good_facts()
                self.facts["secret_policies"]["NOT_USED"]["bindings"][0]["members"].append(everybody)
                self.assertOneProblem("everybody", "NOT_USED")

    def test_a_project_that_is_open_to_everybody(self):
        self.facts["project_policy"]["bindings"].append(binding("roles/viewer", "allAuthenticatedUsers"))
        self.assertOneProblem("everybody", "whole project")

    def test_all_problems_are_reported_together(self):
        self.facts["secret_policies"]["A"] = {}
        self.facts["project_policy"]["bindings"].append(binding("roles/editor", ME))
        self.assertEqual(len(self.problems()), 2)


class WhoElseTests(unittest.TestCase):
    def test_lists_everyone_who_can_act_as_the_account(self):
        facts = good_facts()
        facts["project_policy"]["bindings"] += [
            binding("roles/iam.serviceAccountTokenCreator", "serviceAccount:old@shop.iam.gserviceaccount.com"),
            binding("roles/editor", OTHER),
            binding("roles/run.viewer", "user:reader@example.com"),
            binding("roles/iam.workloadIdentityUser", "principal://github"),
        ]
        facts["account_policy"] = {"bindings": [binding("roles/iam.serviceAccountUser", "user:dev@example.com")]}
        self.assertEqual(cra.who_can_act_as_it(facts), [
            "roles/editor (whole project): " + OTHER,
            "roles/iam.serviceAccountTokenCreator (whole project): serviceAccount:old@shop.iam.gserviceaccount.com",
            "roles/iam.serviceAccountUser (this account): user:dev@example.com",
            "roles/iam.workloadIdentityUser (whole project): principal://github",
            "roles/owner (whole project): user:owner@example.com",
        ])
        self.assertEqual(cra.find_problems(facts), [], "others' rights are shown, they are not this account's fault")


    def test_names_the_groups_it_cannot_look_into(self):
        facts = good_facts()
        facts["project_policy"]["bindings"].append(binding("roles/viewer", "group:devs@example.com"))
        facts["secret_policies"]["A"]["bindings"][0]["members"].append("group:devs@example.com")
        self.assertEqual(cra.groups_with_rights(facts), ["group:devs@example.com"])


class ServingVersionTests(unittest.TestCase):
    def test_the_version_with_the_traffic_counts_not_the_newest(self):
        service = {"status": {"latestCreatedRevisionName": "shop-00009-new", "traffic": [
            {"revisionName": "shop-00009-new", "tag": "account1"},
            {"revisionName": "shop-00007-abc", "percent": 100},
        ]}}
        self.assertEqual(cra.serving_version(service), "shop-00007-abc")

    def test_the_account_a_version_runs_as(self):
        self.assertEqual(cra.running_as(good_facts()["version"]), EMAIL)

    def test_secrets_in_use(self):
        self.assertEqual(cra.secrets_in_use(good_facts()["version"]), {"A", "B"})


class WholeRunTests(unittest.TestCase):
    """main() with a made-up gcloud: what it asks, what it prints and how it ends."""

    def setUp(self):
        self.service = "mandalika-pos"
        self.email = "mandalika-pos-run@mandalika-pos.iam.gserviceaccount.com"
        self.keys = []
        self.refuse = None
        self.project = {"bindings": []}

    def answer(self, args):
        """The made-up answer to one gcloud question. An unknown question is an error, so a changed question shows."""
        reader = {"bindings": [binding(ACCESSOR, "serviceAccount:" + self.email)]}
        version = copy.deepcopy(good_facts()["version"])
        version["spec"]["serviceAccountName"] = self.email
        version["metadata"]["name"] = "v7"
        questions = {
            ("run", "services", "describe", self.service, "--region", "asia-southeast2"): {
                "spec": {"template": {"spec": {"serviceAccountName": "the-next@example.com"}}},
                "status": {"traffic": [{"revisionName": "v7", "percent": 100}, {"revisionName": "v9", "tag": "new"}]}},
            ("run", "revisions", "describe", "v7", "--region", "asia-southeast2"): version,
            ("projects", "get-iam-policy", "mandalika-pos"): self.project,
            ("iam", "service-accounts", "list"): [{"email": self.email}],
            ("iam", "service-accounts", "keys", "list", "--iam-account", self.email, "--managed-by=user"): self.keys,
            ("iam", "service-accounts", "get-iam-policy", self.email): {},
            ("secrets", "list"): [{"name": "projects/1/secrets/A"}, {"name": "projects/1/secrets/B"}],
            ("secrets", "get-iam-policy", "A"): reader,
            ("secrets", "get-iam-policy", "B"): reader,
        }
        return questions[args]

    def run_main(self, *argv):
        def fake_run(command, **_):
            self.assertEqual(command[-3:], ["--project", "mandalika-pos", "--format=json"])
            args = tuple(command[1:-3])
            refused = self.refuse is not None and args[:len(self.refuse)] == self.refuse
            return subprocess.CompletedProcess(command, int(refused), json.dumps(self.answer(args)), "denied" * refused)

        printed = io.StringIO()
        with mock.patch.object(cra.shutil, "which", return_value="gcloud"), \
                mock.patch.object(cra.subprocess, "run", side_effect=fake_run), \
                contextlib.redirect_stdout(printed), contextlib.redirect_stderr(printed):
            code = cra.main(list(argv))
        return code, printed.getvalue()

    def test_exactly_right(self):
        code, printed = self.run_main()
        self.assertEqual(code, 0, printed)
        self.assertIn("OK", printed)
        self.assertIn("v7", printed)
        self.assertIn("secrets it needs: A B", printed)
        self.assertIn("the next deploy will run as the-next@example.com", printed)

    def test_a_right_too_many(self):
        self.project["bindings"].append(binding("roles/editor", "serviceAccount:" + self.email))
        code, printed = self.run_main()
        self.assertEqual(code, 1)
        self.assertIn("NOT RIGHT", printed)

    def test_a_key_made_by_a_person(self):
        self.keys = [{"name": "k1"}]
        self.assertEqual(self.run_main()[0], 1)

    def test_google_does_not_answer_one_question(self):
        for question in (("projects", "get-iam-policy"), ("secrets", "get-iam-policy", "B"), ("run", "revisions"),
                         ("iam", "service-accounts", "keys")):
            with self.subTest(question):
                self.refuse = question
                code, printed = self.run_main()
                self.assertEqual(code, 2, printed)
                self.assertNotIn("OK", printed)

    def test_staging_is_another_server_with_its_own_account(self):
        self.service = "mandalika-pos-staging"
        self.email = "mandalika-pos-staging-run@mandalika-pos.iam.gserviceaccount.com"
        self.assertEqual(self.run_main("--target", "staging")[0], 0)


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""Does a Cloud Run server's own Google account have exactly the rights it needs? Read-only.

    python scripts/check_runtime_account.py [--target production|staging]

The server only needs to read its own secrets. This script takes the list of secrets from the version that serves
and compares it with the rights the account really has. Steps to create and use the account:
docs/runbooks/runtime-account.md.

Exit code: 0 = exactly right, 1 = something to put right, 2 = Google could not be asked.

It looks at the project's rights, the rights on every secret, the account and its keys. It does not see rights from
a parent folder or organisation, rights on single buckets and services, or who is in a group.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

PROJECT = "mandalika-pos"
REGION = "asia-southeast2"
# Cloud Run services, as in scripts/lib/cloudrun.sh. A server's own account has the server's name plus "-run".
TARGETS = {"production": "mandalika-pos", "staging": "mandalika-pos-staging"}
READ_SECRET = "roles/secretmanager.secretAccessor"
# Project-wide roles that let their holder act as any account of the project (Google's own service agents aside).
ACT_AS_ROLES = ("roles/owner", "roles/editor", "roles/iam.serviceAccount", "roles/iam.workloadIdentityUser")
EVERYBODY = {"allUsers", "allAuthenticatedUsers"}


def serving_version(service):
    """Name of the version that gets the traffic. The newest version can be another one."""
    with_traffic = [t for t in service["status"]["traffic"] if t.get("percent")]
    return max(with_traffic, key=lambda t: t["percent"])["revisionName"]


def running_as(version):
    return version["spec"].get("serviceAccountName", "")


def secrets_in_use(version):
    """Names of the secrets this version reads, as variables or as mounted files."""
    spec = version["spec"]
    variables = [e["valueFrom"]["secretKeyRef"]["name"] for c in spec.get("containers", []) for e in c.get("env", [])
                 if "secretKeyRef" in e.get("valueFrom", {})]
    files = [v["secret"]["secretName"] for v in spec.get("volumes", []) if "secret" in v]
    return set(variables) | set(files)


def roles_of(member, policy, *, conditional=False):
    """Roles the member has in this policy; with conditional=True only those tied to a condition."""
    return sorted({b["role"] for b in policy.get("bindings", [])
                   if member in b.get("members", []) and bool(b.get("condition")) == conditional})


def places(facts):
    """(name, policy) of every place this script looks at."""
    return [("the whole project", facts["project_policy"])] + sorted(facts["secret_policies"].items())


def groups_with_rights(facts):
    return sorted({m for _, policy in places(facts) for b in policy.get("bindings", []) for m in b.get("members", [])
                   if m.startswith(("group:", "domain:"))})


def find_problems(facts):
    """Everything that is not exactly right, one sentence each."""
    problems = [f"everybody on the internet has {b['role']} on {place}" for place, policy in places(facts)
                for b in policy.get("bindings", []) if EVERYBODY & set(b.get("members", []))]
    if facts["account"] is None:
        return problems + [f"the account {facts['email']} does not exist"]
    member = "serviceAccount:" + facts["email"]
    needed = secrets_in_use(facts["version"])
    if facts["account"].get("disabled"):
        problems.append("the account is disabled")
    if facts["keys"]:
        problems.append(f"it has {len(facts['keys'])} key(s) made by a person; the server needs none")
    for tied in (False, True):
        problems += [f"it has {role} for the whole project; it needs no such right"
                     for role in roles_of(member, facts["project_policy"], conditional=tied)]
    for secret in sorted(needed | set(facts["secret_policies"])):
        policy = facts["secret_policies"].get(secret, {})
        has, tied = roles_of(member, policy), roles_of(member, policy, conditional=True)
        if secret not in needed:
            problems += [f"it has {role} on {secret}, a secret the server does not use" for role in has + tied]
            continue
        if READ_SECRET not in has:
            problems.append(f"the right to read {secret} is missing on that secret"
                            + (" (it has one with a condition)" if tied else ""))
        problems += [f"it has {role} on {secret}; reading is enough" for role in has if role != READ_SECRET]
    return problems


def who_can_act_as_it(facts):
    """Others who can use this account's rights. Shown for information: it is not the account's own fault."""
    found = [f"{b['role']} (whole project): {m}" for b in facts["project_policy"].get("bindings", [])
             if b["role"].startswith(ACT_AS_ROLES) for m in b["members"]]
    found += [f"{b['role']} (this account): {m}" for b in facts["account_policy"].get("bindings", []) for m in b["members"]]
    return sorted(found)


def gcloud(*args):
    program = shutil.which("gcloud")
    if not program:
        raise RuntimeError("gcloud is not installed or not on PATH")
    done = subprocess.run([program, *args, "--project", PROJECT, "--format=json"], capture_output=True, text=True,
                          stdin=subprocess.DEVNULL, env={**os.environ, "CLOUDSDK_CORE_DISABLE_FILE_LOGGING": "1"})
    if done.returncode != 0:
        raise RuntimeError(f"gcloud {' '.join(args[:3])}: {done.stderr.strip()[-300:]}")
    return json.loads(done.stdout or "null") or {}


def read_facts(service_name):
    email = f"{service_name}-run@{PROJECT}.iam.gserviceaccount.com"
    service = gcloud("run", "services", "describe", service_name, "--region", REGION)
    with ThreadPoolExecutor(10) as pool:
        version = pool.submit(gcloud, "run", "revisions", "describe", serving_version(service), "--region", REGION)
        project_policy = pool.submit(gcloud, "projects", "get-iam-policy", PROJECT)
        accounts = pool.submit(gcloud, "iam", "service-accounts", "list")
        names = [s["name"].split("/")[-1] for s in gcloud("secrets", "list")]
        policies = pool.map(lambda name: gcloud("secrets", "get-iam-policy", name), names)
        account = next((a for a in accounts.result() or [] if a["email"] == email), None)
        facts = {"email": email, "account": account, "keys": [], "account_policy": {}, "version": version.result(),
                 "next_account": service["spec"]["template"]["spec"].get("serviceAccountName", ""),
                 "project_policy": project_policy.result(), "secret_policies": dict(zip(names, policies))}
    if account is None:
        return facts
    keys = gcloud("iam", "service-accounts", "keys", "list", "--iam-account", email, "--managed-by=user")
    return {**facts, "keys": keys or [], "account_policy": gcloud("iam", "service-accounts", "get-iam-policy", email)}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--target", choices=TARGETS, default="production")
    target = parser.parse_args(argv).target
    try:
        facts = read_facts(TARGETS[target])
    except (RuntimeError, OSError, ValueError, KeyError) as error:
        print(f"could not ask Google: {error}", file=sys.stderr)
        return 2
    current = running_as(facts["version"])
    print(f"{target}: version {facts['version']['metadata']['name']} serves, as {current or 'the default account'}")
    print(f"its own account: {facts['email']}" + ("" if current == facts["email"] else "  (NOT IN USE YET)"))
    if facts["next_account"] != current:
        print(f"ATTENTION: the next deploy will run as {facts['next_account'] or 'the default account'}")
    print("secrets it needs: " + " ".join(sorted(secrets_in_use(facts["version"]))))
    if facts["account"] is not None:
        print("can also act as this account:")
        print("\n".join("  " + line for line in who_can_act_as_it(facts)) or "  nobody")
    if groups_with_rights(facts):
        print("groups with rights here (who is in them cannot be seen): " + " ".join(groups_with_rights(facts)))
    problems = find_problems(facts)
    print("\n".join("NOT RIGHT: " + p for p in problems)
          or "OK: exactly the rights it needs, in the places this script looks at")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())

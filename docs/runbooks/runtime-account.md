# The server's own Google account

A Cloud Run server should run as its own Google account (its "runtime account") that can read the secrets of that server
and nothing else. The Go server calls no Google service itself: reading its secrets is all it needs. The account has the
name of the server plus `-run`, for example `mandalika-pos-staging-run`.

Check it (reads only, changes nothing; takes about a minute):

```sh
python scripts/check_runtime_account.py                    # production
python scripts/check_runtime_account.py --target staging
```

It takes the list of secrets from the version that serves and compares it with the real rights. It ends with `OK` or
with one `NOT RIGHT` line per problem. The first lines say which account the server runs as and who else can act as its
own account.

Every step below that changes something in Google Cloud needs the owner's OK first.

## A release that adds a secret

A server with its own account must be allowed to read the new secret **before** the deploy. Otherwise the new version does
not start (the old one keeps serving). First staging with its own secret, later production:

```sh
gcloud secrets add-iam-policy-binding <new secret> --project mandalika-pos --condition=None \
  --member "serviceAccount:<server name>-run@mandalika-pos.iam.gserviceaccount.com" --role roles/secretmanager.secretAccessor
```

Wait ten minutes, then deploy. Until then the check calls it "a secret the server does not use". That is expected: do not
take the right away.

## Give a server its own account

Run for production on 2026-12-25, as written below (version `00276-yup` to `00279-xef`); the undo has not been needed.
Git Bash, from the repo root:

```sh
P=mandalika-pos; R=asia-southeast2; S=mandalika-pos; SA="$S-run@$P.iam.gserviceaccount.com"
```

1. **Look.** `python scripts/check_runtime_account.py` prints the account the server runs as today and the secrets it
   needs. Write the account down: the undo needs it.
2. **Create the account and give it its secrets.** This does not touch the running server. Use the secrets that step 1
   printed. If the first one answers that the account does not exist, wait a minute and run the loop again; running it
   twice does no harm.

   ```sh
   gcloud iam service-accounts create "$S-run" --project "$P" --display-name "Runtime account of $S"
   for s in <the secrets from step 1>; do
     gcloud secrets add-iam-policy-binding "$s" --project "$P" --condition=None \
       --member "serviceAccount:$SA" --role roles/secretmanager.secretAccessor >/dev/null && echo "$s ok"
   done
   ```

3. **Wait at least ten minutes** (new rights take some minutes to work everywhere), then run the check again. Go on
   only when it says `OK`.
4. **Check that the newest version is the one that serves.** The next step copies the newest version. Both names must
   be the same; if not, stop. **From here until step 7 nobody deploys this server.**

   ```sh
   . scripts/lib/cloudrun.sh
   echo "serving: $(cr_field revisionName)"
   echo "newest:  $(gcloud run services describe "$S" --region "$R" --project "$P" --format='value(status.latestCreatedRevisionName)')"
   ```

5. **Make the same version with the new account, without traffic.** `T` is a new tag, as for a deploy.

   ```sh
   T=account1
   gcloud run services update "$S" --region "$R" --project "$P" --service-account "$SA" \
     --update-labels "deploy-tag=$T" --no-traffic --tag "$T"
   ```

   If it stops with "Permission denied on secret", a right does not work yet: wait and run it again. The old version
   keeps serving all the time.
6. **Smoke the tag address** it prints: `/livez` must show the database and Redis as ok, `/readyz` must be 200, and a
   sign-in must work. (A `POST` with curl needs `-d ''`, or Google answers 411.) **If you stop here or at step 5 for any reason, do the undo from its second command on.** Otherwise the
   next normal deploy uses the new account.
7. **Give it the traffic.** First run the lines of step 4 again: `serving` must still be the version you saw there. Then
   `scripts/promote-backend.sh "$T"`, and the check once more. Record the version in `HANDOFF.md`.

## Undo

A deploy keeps the account of the newest version, so moving the traffic back is only the first half:

```sh
gcloud run services update-traffic "$S" --region "$R" --project "$P" --to-revisions <version from step 4>=100
gcloud run services update "$S" --region "$R" --project "$P" --service-account <account from step 1> \
  --update-labels "deploy-tag=$T-undo" --no-traffic --tag "$T-undo"
scripts/promote-backend.sh "$T-undo"     # after a smoke; now the newest version is the one that serves again
```

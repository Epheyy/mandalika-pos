# 7. Reporting a bug

**In short:** ordinary bugs go to the public GitHub repository as issues, with no customer data, credentials
or security detail. Anything with a security angle goes only to the SA, privately. If you are unsure which
it is, treat it as private. Every report needs steps a developer can repeat in minutes.

## 7.1 Where to report: the split

The repository `mandalikaitdeveloper/mandalika-pos` is **public**. Everything you write there is visible to
the world, forever, including edits and deleted text.

| Kind of finding | Where it goes | Who sees it |
|---|---|---|
| Ordinary functional bug (wrong total, wrong label, broken screen, crash, slow page) | A GitHub issue on the public repo | Anyone |
| Cosmetic or copy issue | A GitHub issue | Anyone |
| Missing test, flaky test, documentation error | A GitHub issue | Anyone |
| Anything with a security angle (see 7.2) | A private message directly to the SA | The SA, then the developers the SA chooses |
| A suspected leak of a secret, a customer record or an account | A private message to the SA **at once**, marked urgent | The SA |

Never put a security finding in a public issue, a pull request comment, a commit message, a code comment, a
Backoffice note or a screenshot caption. Do not "hint" at it in a public title ("fix auth bug" is a hint).
After the fix is released and the SA agrees, the SA may publish a short note. Not before.

Where the owner wants your findings tracked privately beyond the SA message (a sheet, a private tracker), the
SA tells you. Until then the SA message is the record, and you keep your own dated log.

## 7.2 What counts as a security angle

Treat it as private if any of these is true:

- It lets someone see or change data they should not (another outlet, another role, a customer's phone).
- It lets someone skip a check (permission, rate limit, tender rule, stock guard, offline cap, approval).
- It involves a credential, token, key, connection string, signing key or secret, even a partial one.
- It involves the ERP link, the scheduler secret, the OTA path, signing or release gates.
- It lets a user lose, double or forge money or stock.
- It shows an internal address, an internal id list, a stack trace or an error that leaks structure.
- It came from an attack, load or fuzz test.
- You are not sure.

Ordinary bugs that merely touch money (for example, a wrong refund total with no way to abuse it) can be public
if they contain no data and no exploit path. When in doubt, ask the SA before you post.

## 7.3 Report template (public issue)

Copy this into a new GitHub issue. Keep every field short.

```
Title: <screen or flow>: <what is wrong>      (no security words, no customer data)

Environment: staging | local
App: Backoffice | browser POS | Android app <version shown under Tablet POS>
Build: <staging server revision or app version, if you know it>
Account/role: <Sales | Manager Area (SPV) | Data Analyst | Admin>, outlet <code>
Test case: <QA id, for example QA-SALE-04, or "exploratory">
Severity: S1 | S2 | S3 | S4        Frequency: always | often | once

Steps to reproduce:
1.
2.
3.

Expected:
Actual:

Evidence: <screenshot or short screen recording; customer names and phone numbers blurred>
Order or document numbers: <numbers only, for example the receipt number>
Time of the event: <date, time, time zone>
Workaround: <if any>
Regression? <worked in version X | unknown>
Notes: <retried once? offline or online? one tablet or several?>
```

Add the label for the area (`pos`, `backoffice`, `backend`, `erp`, `stock`, `sync`, `report`, `docs`) if
the repository has such labels. The repository has no issue template yet. Proposal for the SA: add one
that copies the block above, so reporters see the "no secrets, no customer data" warning first.

## 7.4 Report template (private, to the SA)

Same fields as above, plus:

```
Impact: <what an attacker or a mistake could do, in one sentence>
Preconditions: <role, outlet, tools needed>
Exact request or action: <the request, with tokens and personal data removed>
Evidence kept: <where the raw logs and recordings are stored; do not attach secrets>
Seen on: staging only | also on production (do not test production to find out; say "unknown")
Proposed fix or mitigation: <optional>
Disclosure: private until the SA says otherwise
```

Send it through the private channel the SA names. Do not email a report that holds a real secret. If you
found a secret, say what it is called and where it is, not what it is.

## 7.5 Severity scale

Pick the severity from the impact on money, stock, data and users, not from how hard it was to find.

| Level | Meaning | Examples | Response |
|---|---|---|---|
| **S1 Critical** | Money or stock lost, doubled or forged; data of other outlets or customers exposed; a way to bypass a permission, a tender rule or the offline cap; queued events lost; a production-impacting security hole | A queued sale disappears after an update; a cashier can refund without `process_refund`; two refunds for one sale both pay out | Tell the SA at once. Stop related tests. Blocks the release |
| **S2 High** | A critical flow broken with no workaround, or a wrong total that is not abusable | Sale cannot complete on one payment method; reports disagree beyond the documented rules; the ERP rejects every sale | Fix before release |
| **S3 Medium** | A flow works but is wrong, slow or confusing; a workaround exists; a limited-scope security weakness | A report total is wrong for one filter; an unclear error; a formula-injection cell in an export | Fix soon; may ship with a note |
| **S4 Low** | Cosmetic, copy, tiny inconsistency | A typo; wrong alignment; an English message in the Indonesian UI | Backlog |

When unsure between two levels, choose the higher and say why. The SA sets the final level and the release
decision.

## 7.6 Evidence rules

- **No customer data.** Blur customer names and phone numbers in every screenshot and recording. Staging holds
  copied customers with real-looking names and numbers. Use made-up customers for new data.
- **No credentials.** No passwords, tokens, keys, connection strings, signing details or full headers with an
  `Authorization` value. If a request must be shown, replace the token with `<token>`.
- **No exports.** Do not attach a customer list or an export with personal data. Attach the first rows of a
  made-up export, or describe the format.
- **Use order and document numbers**, not names. The receipt number is enough to find a sale.
- **Give times with the time zone.** Backoffice shows outlet time; the server logs use UTC. Say which one.
- **Short recordings.** Under a minute, with the steps visible. A screenshot of an error should include the
  whole message.
- **App logs.** On the tablet, "Bagikan log" shares the app log (it is redacted on the tablet), and the
  Backoffice "Log Kesalahan" (admin only) shows errors reported by tablets and the server (redacted, kept 60
  days). Give the SA the time and the outlet and the SA can find the row. Do not paste raw rows into a
  public issue.
- **Tinjauan Sinkron items.** Quote the item's type and reason text, not the customer.
- **Retry once** for a failure right after a long idle period, and say so.
- **Keep the raw evidence** privately until the issue is closed.

## 7.7 Triage and follow-up

1. You file the report (public issue or private message).
2. The SA reads it, sets the severity and owner, and links the fix.
3. The developer fixes it on a short branch; it goes through staging first (server, database, POS) or straight
   to `main` (Backoffice-only, docs) with the SA's OK.
4. You verify the fix on staging with the same steps, and add the regression to the checklist if it is new.
5. For a private report, the SA decides when and how to disclose, after the release is live.

Keep a log of everything you found, with date, severity, issue link or "private", and the release that fixed
it. It feeds the posture review in the private supplement.

## 7.8 Common mistakes

| Mistake | Do this instead |
|---|---|
| A security finding in a public issue "because it is minor" | Send it to the SA. They decide whether it is minor |
| A screenshot with a customer's phone number | Blur it before you save the file |
| "It does not work" | Steps, expected, actual, order number |
| Testing on production "just to confirm" | Do not. Say "not verified on production" |
| Pasting a token to show a request | Replace it with `<token>` |
| A fix suggestion with the exploit step by step, in public | Keep the details private; public text says only what is needed |

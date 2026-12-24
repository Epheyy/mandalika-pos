# Mandalika POS team handbook

This is the working handbook for the IT Dev team: System Analyst (SA), QA & Security, Backend & Architect dev,
and Frontend & UI/UX dev. It describes the system as the code is today (checked against `main` `517044e9`).

Everyone reads all four parts. Each role touches the others' work, so no part is only for one person.

| Part | Title | Mainly serves | One line |
|---|---|---|---|
| [0](0-start-here/README.md) | Start here | Everyone | What the system is, who does what, environments, access and house rules. Read it first |
| [1](1-qa-security/README.md) | QA & Security | QA & Security | Test the critical flows on staging, report bugs, keep security detail private |
| [2](2-backend-architecture/README.md) | Backend & Architecture | Backend & Architect dev | The Go service, data model, sync, ERP and OTA integrations, environments, release flow, CI and rollback |
| [3](3-frontend-ui-ux/README.md) | Frontend & UI/UX | Frontend & UI/UX dev | The POS app and the Backoffice: structure, offline behaviour, build and release, design direction, checking UI |

## How it is kept current

- The handbook lives in this repository. Update the part you touch in the same pull request as the code change it
  describes.
- Every change raises the part's "Rev." by one and adds a row to that part's `99-change-log.md`.
- The "Sumber kode" field in each part names the commit the part was checked against. Re-check facts against the
  code before you raise a revision.
- Where the handbook and an older repo document disagree, the code wins, then the newest dated entry in
  `HANDOFF.md`.

## What is not in this folder

The repository is public. A small private supplement holds security detail (security test rules, security posture,
rate-limit, CORS and client-IP test cases, known weaknesses, dependency exceptions) and the Backoffice design rules.
It lives in the team Drive folder: ask the SA. Never put secrets, customer data or details of a security weakness in
this folder, in issues, in pull requests or in commit messages.

# CampusNotify — Cloud Computing & DevOps, Project 03

Scheduled announcements, event interest + countdown reminders (5h / 1h / 30m / 10m), role dashboards, and reliable
event-driven delivery with **idempotency keys, bounded retries (3 attempts, 0/1/5 min backoff) and traceable logs**.
Zero npm dependencies (Node ≥ 18). **All data is synthetic; all notifications are simulated — nothing is ever sent.**

## Run locally
```
npm start          # http://localhost:8080   (PORT env supported; SEED=0 for empty store)
npm test           # validation, idempotency, retries, status transitions, reminders, log hygiene
```
Demo logins (OTP `123456`, lab mode): `admin@`, `teacher1@`, `club1@`, `student1@`, `student2@`, `newstudent@` + `bmsce.ac.in`.
A new `@bmsce.ac.in` ID plus a synthetic 10-digit mobile creates a student and triggers profile onboarding.

## Native cloud vs local/emulated (labelled in Admin → bottom card too)
| Concern | Native GCP target | What runs here |
|---|---|---|
| API/app | Cloud Run | Node HTTP server (container-friendly, honours `PORT`) — *emulated* |
| Triggering | Cloud Scheduler | 5s `setInterval` + `POST /api/admin/tick` — *emulated* |
| Queue / retries | Pub/Sub + Cloud Tasks | In-memory task list, backoff, terminal `failed` — *emulated* |
| Database | Firestore | In-memory store in `server/core.js` (swap behind `createCore`) — *emulated* |
| Logs | Cloud Logging | JSON on stdout + admin log table — *emulated* |
| Channels | Email/WhatsApp/SMS | `*-sim` previews only — *simulated* |
| Time | wall clock | Admin test clock (+10m/+30m/+1h/+5h) — *emulated* |

This repo does **not** call real GCP APIs. To move to the cloud lab: replace the store with Firestore, make Cloud Scheduler call
the tick endpoint, enqueue each task via Pub/Sub/Cloud Tasks (task `idemKey` becomes the dedupe key), and ship `server/` as a Cloud Run container.
Floci/emulators can stand in for these during the lab.

## Structure
`server/core.js` domain logic (validation, scheduler, worker) · `server/index.js` REST API + static hosting ·
`public/index.html` SPA (hash routes: login, events, papers, classes, teacher, club, admin, `edit/<type>/<id>`, howto) · `test/core.test.js`.

## Reliability model
- Item status: `draft → scheduled → queued → sent | failed`; timed publication via `publishAt` (stored UTC, shown IST).
- Idempotency key per delivery: `publish:<item>:v<version>` and `reminder:<event>:<user>:<minutes>:<startAt>`; replays are logged `duplicate_suppressed`.
- Edits bump `version`, cancel pending tasks and re-schedule (event start change → reminders recomputed).
- Logs carry IDs, timestamps, channel, attempt, idempotency status, outcome. Keys containing email/mobile/token/password/otp are dropped; mobiles are masked in API output.

# CampusNotify — Cloud Computing & DevOps, Project 03

Scheduled announcements, event interest + countdown reminders (5h / 1h / 30m / 10m), role dashboards, and reliable
event-driven delivery with **idempotency keys, bounded retries (3 attempts, 0/1/5 min backoff) and traceable logs**.
Zero npm dependencies (Node ≥ 18). **All data is synthetic; all notifications are simulated — nothing is ever sent.**

## Run locally
```
npm start          # http://localhost:8080   (PORT env supported; SEED=0 for empty store)
npm test           # validation, idempotency, retries, status transitions, reminders, log hygiene
```
Sign in by choosing Student, Teacher, Admin, or Club Head. On first student sign-in, provide a name, semester, year of joining, branch, section, and college email; later sign-ins require only the saved name and email. Student emails are checked against the entered name, branch code, and year of joining on first sign-in (for example `studentname.cs25@bmsce.ac.in`). Teachers choose a branch on first sign-in and select a section when publishing each class notice. Branch email codes are Electrical `ee`, CSE `cs`, Biotechnology `bt`, AIML `aiml`, EC `ec`, Data Science `ds`, Cybersecurity `cy`, Mechanical `me`, Aerospace `ar`, Chemical `ch`, CSBS `csbs`, Civil `ce`, and IEEE `ie`. Teacher accounts must first be provisioned by an admin using the Teachers section, and teacher emails must match the entered name (for example, `teachername@bmsce.ac.in`). Teachers confirm their password on first sign-in and use their saved branch and password thereafter. Club accounts must first be provisioned by an admin using the Clubs section; club emails must match the club name (for example, `clubname@bmsce.ac.in`). Club heads confirm their password on first sign-in and use it thereafter. Admin access is limited to provisioned admin accounts. On first admin sign-in, create and confirm a password; later admin sign-ins require that password. Admins can block individual accounts and inspect student, teacher, and club login/logout history from the dashboard.

Teachers and clubs need only a title to publish a research-paper entry; authors, summary, PDF upload (maximum 5 MB), external link, tags, and scheduled publish time are optional. Teachers can also optionally add branch, year of study, semester, and section details to a paper. Published PDFs and links are available to students from **Research Papers**. Uploaded PDFs are kept in the local in-memory store and are cleared when the server restarts.

The local adapter stores data in memory: admin password hashes, access settings, login history, and uploaded PDFs are cleared when the server restarts. A logout time is recorded when a user selects **Sign out**; closing the browser does not send a logout event. Lab mode uses demo OTP `123456` on first sign-in only; returning accounts sign in without an OTP. Seeded demo accounts remain available.

## Native cloud vs local/emulated (labelled in Admin → bottom card too)
| Concern | Native GCP target | What runs here |
|---|---|---|
| API/app | Cloud Run | Node HTTP server (container-friendly, honours `PORT`) — *emulated* |
| Triggering | Cloud Scheduler | 5s `setInterval` + `POST /api/admin/tick` — *emulated* |
| Queue / retries | Pub/Sub + Cloud Tasks | In-memory task list, backoff, terminal `failed` — *emulated* |
| Database | Firestore | In-memory store in `server/core.js` (swap behind `createCore`) — *emulated* |
| Logs | Cloud Logging | JSON on stdout + admin log table — *emulated* |
| Channels | Email/WhatsApp/SMS | `*-sim` previews only — *simulated* |
| Time | wall clock | Activity Center test clock (+10m/+30m/+1h/+5h) — *emulated* |

This repo does **not** call real GCP APIs. To move to the cloud lab: replace the store with Firestore, make Cloud Scheduler call
the tick endpoint, enqueue each task via Pub/Sub/Cloud Tasks (task `idemKey` becomes the dedupe key), and ship `server/` as a Cloud Run container.
Floci/emulators can stand in for these during the lab.

## Structure
`server/core.js` domain logic (validation, scheduler, worker) · `server/index.js` REST API + static hosting ·
`public/index.html` SPA (hash routes: home, `login/<role>`, student dashboard, events, papers, classes, teacher, club, `club/<action>`, admin, `admins/admin/<id>`, activity center, `activity-center/tasks`, `activity-center/delivery-records`, `activity-center/login/<role>/<id>`, `activity-center/structured-logs`, `teachers/teacher/<id>`, `students/student/<id>`, `clubs/club/<id>`, `edit/<type>/<id>`, howto) · `test/core.test.js`.

## Reliability model
- Item status: `draft → scheduled → queued → sent | failed`; timed publication via `publishAt` (stored UTC, shown IST).
- Idempotency key per delivery: `publish:<item>:v<version>` and `reminder:<event>:<user>:<minutes>:<startAt>`; replays are logged `duplicate_suppressed`.
- Edits bump `version`, cancel pending tasks and re-schedule (event start change → reminders recomputed).
- Logs carry IDs, timestamps, channel, attempt, idempotency status, outcome. Keys containing email/mobile/token/password/otp are dropped; mobiles are masked in API output.

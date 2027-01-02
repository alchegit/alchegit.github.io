# Webtoon Oracle API

This server replaces the `/webtoon` Supabase data path with an Oracle-backed API on `EENTA_REPO3`.

The browser never connects to Oracle directly. GitHub Pages talks to this API, and this API talks to Oracle with server-only credentials.
The application listens on `127.0.0.1` by default so the public entry point remains the HTTPS tunnel or reverse proxy.

## Responsibilities

- Store public webtoon projects.
- Verify Supabase Google sessions and store per-user profile/acorn state.
- Give only `ADMIN_GOOGLE_EMAIL` administrator privileges.
- Let the administrator adjust balances, ban accounts, and inspect privacy-minimized security events.
- Create and update generation jobs.
- Register manually downloaded/generated images as managed assets.
- Serve uploaded image files from the API server.

## Boundaries

- Do not put Oracle passwords in static frontend files.
- Do not automate ChatGPT web, paste prompts, click buttons, or extract outputs.
- The download watcher only uploads files that the admin manually downloaded from the remote browser.

## Setup

Choice percentages use `oracle/20270102-choice-stats.sql`. Mirror the public catalog and its static `story.json` and `episode-N.json` files (including standalones) under `play/` before restarting the API. The API reads the IDs at startup. A published DB chapter is resolved from the publication service. GET returns only aggregate percentages after five participants. POST requires an authenticated member and explicit consent; the first choice per member and fork is immutable, including across changes in the number of options. Changing the security hash secret changes the deduplication tags.

The admin-only `/api/storyheaven/operator/interactive/:id/:base/choices/:version` report groups first choices up to the released episode. It omits groups smaller than five, never returns reader tags, and is separate from the opt-in reading metrics. No new migration is needed. Run `node tests/storyheaven-reader-response.mjs` at the project root with the local static reader on port 4173.

For interactive releases, apply `oracle/20270101-interactive-demand.sql` after the serial runtime schema. Standalone deployments need a copy of `storyheaven/play/catalog.json` at `play/catalog.json` under this package before restarting the API. The worker uses the same base catalog and static episodes. Subsequent five-episode batches are served from approved database rows; never copy unapproved drafts into either static directory.

The current serial dispatcher requires `20260920-storyheaven-queue-runtime.sql` before deploying the API. It persists the global pause independently of schedule switches, preserves the current work group, and serializes claims with a database row lock. Deploy the API heartbeat endpoint before updating the review worker. Apply `20260920-storyheaven-comment-reports.sql` for comment moderation, and `20260920-storyheaven-pilot-continuation.sql` to default completed pilots without explicit controls to operator-requested continuation. Existing explicit story controls are preserved. Run `npm run check:queue` for queue-state regressions.

1. Before starting Oracle or the API, set `Asia/Seoul`, enable `chronyd`, and confirm that `chronyc tracking` reports a synchronized clock. `scripts/install-rocky8.sh` performs this setup. Run `npm run time:check` after Oracle is available; host and database UTC drift must remain within 120 seconds.
2. For a new database, run `oracle/webtoon-platform-oracle.sql` as the Oracle application user. For an existing database, apply the dated migrations in order. The visual draft release requires `20260720-webtoon-panel-version-audit.sql` followed by `20260721-webtoon-visual-draft-workflow.sql`. StoryHeaven additionally requires the `20260724-storyheaven-*.sql` migrations in their dated order, followed by `20260728-storyheaven-multiple-genres.sql`, `20260728-storyheaven-automated-moderation.sql`, `20260729-storyheaven-codex-review-worker.sql`, the two `20260730-storyheaven-editorial-*.sql` files, the `20260731-storyheaven-*.sql` migrations in operational order, `20260801-storyheaven-initial-target-timing.sql`, `20260801-storyheaven-two-hour-cadence.sql`, `20260804-storyheaven-history-visibility.sql`, the `20260809-storyheaven-*.sql` planning migrations, `20260830-storyheaven-voice-audition.sql`, `20260831-storyheaven-line-polish.sql`, and `20260831-storyheaven-card-repair.sql`. Apply `20260731-storyheaven-multi-primary-genres.sql` before deploying an API that accepts combined primary genres. Regenerate the editorial episode migration with `node scripts/generate-editorial-episodes-sql.mjs` whenever the curated manuscripts change, then run `node scripts/check-editorial-korean.mjs` before syncing it.

   When `sqlplus` is unavailable on the API host, dated PL/SQL migrations can be applied with the same Oracle environment used by the service: `npm run migrate -- /absolute/path/to/migration.sql`. The runner never prints connection secrets and requires SQL*Plus `/` block terminators.
3. Copy `.env.example` to `.env` on `EENTA_REPO3`.
4. Fill in Oracle connection values, Supabase Auth values, the exact administrator Google email, and long random server secrets.
5. Install dependencies and start:

```bash
npm install
npm run check
npm start
```

## Key Endpoints

- `GET /health`
- `GET /api/webtoon/profile`
- `POST /api/webtoon/acorns/claim`
- `GET /api/webtoon/projects/public/latest`
- `POST /api/webtoon/projects`
- `PUT /api/webtoon/projects/:id`
- `POST /api/webtoon/jobs`
- `POST /api/webtoon/assets/reference`
- `GET /api/webtoon/jobs/ready`
- `PATCH /api/webtoon/jobs/:id`
- `POST /api/webtoon/assets/upload`
- `GET /api/admin/users`
- `PATCH /api/admin/users/:id/acorns`
- `PATCH /api/admin/users/:id/status`
- `GET /api/admin/security/events`
- `GET /api/webtoon/admin/plan`
- `GET /api/storyheaven/feed`
- `GET /api/storyheaven/profile`
- `GET /api/storyheaven/rounds/current`
- `GET /api/storyheaven/nicknames/availability`
- `PATCH /api/storyheaven/me/nickname`
- `GET /api/storyheaven/me/stories`
- `GET /api/storyheaven/me/review-statuses`
- `GET /api/storyheaven/stories/:id`
- `POST /api/storyheaven/stories`
- `PATCH /api/storyheaven/stories/:id/draft`
- `POST /api/storyheaven/stories/:id/submit`
- `GET /api/storyheaven/stories/:id/review-status`
- `POST /api/storyheaven/stories/:id/like`
- `DELETE /api/storyheaven/stories/:id/like`
- `POST /api/storyheaven/stories/:id/report`
- `GET /api/storyheaven/me/notifications`
- `POST /api/storyheaven/me/notifications/:id/read`
- `POST /api/storyheaven/reports/:id/appeal`
- `POST /api/storyheaven/operator/stories/:id/endorsement`
- `GET /api/storyheaven/operator/submissions`
- `GET /api/storyheaven/operator/reports`
- `POST /api/storyheaven/operator/reports/:id/resolve`
- `POST /api/storyheaven/operator/appeals/:id/resolve`
- `GET /api/storyheaven/operator/rounds/pending`
- `GET /api/storyheaven/operator/rounds/:id/audit`
- `POST /api/storyheaven/operator/votes/:id/invalidate`
- `POST /api/storyheaven/operator/entries/:id/disqualify`
- `POST /api/storyheaven/operator/rounds/:id/finalize`
- `POST /api/storyheaven/operator/stories/:id/review`
- `GET /api/storyheaven/operator/serial-engine/schedules`
- `POST /api/storyheaven/operator/serial-engine/schedules`
- `PATCH /api/storyheaven/operator/serial-engine/schedules/:id`
- `POST /api/storyheaven/operator/serial-engine/schedules/:id/run`
- `POST /api/storyheaven/operator/serial-engine/queue/:id/retry`
- `POST /api/storyheaven/operator/serial-engine/process`
- `GET /api/storyheaven/operator/serial-engine/stories/:id`
- `POST /api/storyheaven/operator/serial-engine/stories/:id/plan`
- `POST /api/storyheaven/operator/serial-engine/stories/:id/episodes`
- `POST /api/storyheaven/operator/serial-engine/stories/:id/episodes/:episodeNo/rewrite`
- `POST /api/storyheaven/operator/serial-engine/stories/:id/opening-pilot`
- `POST /api/storyheaven/operator/serial-engine/queue/:id/cancel`
- `GET /api/storyheaven/operator/serial-engine/runs/:id`

Browser endpoints require a verified Supabase access token created by Google login. Administrator endpoints additionally require the exact `ADMIN_GOOGLE_EMAIL` identity. Worker endpoints require the server-only `X-Webtoon-Worker-Token`.

`POST /api/webtoon/assets/reference` is the authenticated browser path for an approved visual draft. Final-render jobs are rejected unless every prompt package includes both an approved draft version ID and an HTTPS `approved-draft` reference.

Keep `ADMIN_ONLY_CREATION=true` during private testing. In this mode, project writes and generation jobs reject every non-admin account with `403 development_in_progress`, even if a caller bypasses the browser UI.

`SUPABASE_SERVICE_ROLE_KEY` is optional but recommended. When configured, a ban is synchronized to Supabase Auth as well as being enforced by this API. Never expose that key to the browser.

Raw IP addresses are not stored. The API records an HMAC-derived connection fingerprint, a coarse device/browser category, and selected security events for 30 days by default. Disclose this processing in the public privacy notice and adjust the retention period to the minimum needed for operation.

StoryHeaven reader likes and editorial endorsements are separate records. A like is unique per story and authenticated account; an editorial endorsement never changes the public reader-like total or weekly ranking. Editorial sample serials use `content_origin=admin_seed`, remain ineligible for the reader weekly competition, and keep production provenance in private operational records rather than public discovery labels.

Human StoryHeaven drafts remain private until deterministic preflight and a configured real AI moderation provider approve every immutable revision in the submission batch. One batch may contain 1-10 sequential episodes; omitted episode titles become `N화`. The story and every episode in an initial batch are published atomically, never one at a time. Submission requires an active public nickname, display/originality/adult confirmations, and the server-side story limits. The optional training consent is stored separately and defaults to off. Authors cannot like their own published stories.

The automated moderation adapter supports two modes. `STORYHEAVEN_AI_REVIEW_MODE=http` uses an OpenAI-compatible chat-completions endpoint configured through `STORYHEAVEN_AI_REVIEW_URL`, `STORYHEAVEN_AI_REVIEW_MODEL`, and the optional API key. `external-worker` leases content-hash-bound chunks of up to three immutable revisions to the private worker in `workers/storyheaven-codex-review-worker`. The worker uses a low-cost first pass and escalates only ambiguous or rejected items. Lease expiry, missing credentials, timeouts, malformed output, and exhausted retries fail closed: the batch remains private and its status is visible to the author. Deterministic checks alone never auto-publish and are never presented as AI review. The operator queue remains only for provider recovery, reports, appeals, and exceptional safety handling.

The external worker contract is protected by `WEBTOON_WORKER_TOKEN`:

- `POST /api/storyheaven/worker/reviews/claim`
- `POST /api/storyheaven/worker/reviews/complete`
- `POST /api/storyheaven/worker/reviews/fail`
- `POST /api/storyheaven/worker/serial-engine/claim`
- `POST /api/storyheaven/worker/serial-engine/complete`
- `POST /api/storyheaven/worker/serial-engine/fail`

Worker callbacks are accepted only when worker ID, lease ID, review ID, and immutable input hash all match. Apply `oracle/20260729-storyheaven-codex-review-worker.sql` before enabling this mode.

The private serial engine keeps concept, story bible, narrative DNA, arc, episode card, draft, blind editorial review, targeted rewrite, canon commit, and publication as separate durable stages. An operator selects one to three primary genres and at least one compatible subgenre for each, with ten subgenres total across the blend; the API rejects a fourth primary genre or an eleventh subgenre instead of truncating it. Combined genres receive explicit dramatic jobs so examples such as romantic SF or comic fantasy behave as one causal premise instead of disconnected tags. Primary `random` remains exclusive, while subgenre `random` is exclusive inside its own primary genre and resolves once before persistence. Schedules containing comedy also persist a `light`, `balanced`, or `comedy-first` creative control inside `concept_policy_json`, so humor intent reaches the story bible without another schema column. Only the Oracle API can admit a draft into the publication queue or publish it; no human per-episode approval is required. It rejects out-of-order episodes, malformed scene ranges, unresolved safety failures, weak score evidence, and Korean time or quantity expressions such as `열한 해` where `11년` is the intended fast-reading form. Canon and reveal updates are committed only for a quality-passed draft, and a story publishes strictly one episode after its latest published episode. Both publication modes build an operator-selected initial target of one to ten episodes. New schedules default to the three-installment pilot, while an explicit single-episode schedule keeps the original one-prologue path. Episode one has stricter retention thresholds for opening grip, novelty, genre payoff, scene visibility, and causal curiosity. Reader-triggered continuation starts after the selected initial target when the latest episode reaches 11 recommendations. An administrator may continue any system-owned story from its latest published episode, including a story whose automatic continuation is paused or ended. This explicit request can prepare a draft without re-enabling automatic publication. If the curated story has no serial bible or arc, the same queue first bootstraps those planning records and then writes the successor. The unique continuation record prevents automatic and operator paths from queuing the same episode twice. Apply `oracle/20260731-storyheaven-episode-continuation.sql` and `oracle/20260731-storyheaven-admin-continuation-bootstrap.sql` before enabling this contract.

Editorial policy v20 separates new concept divergence from editor selection and rejects any selection response that mutates the writer's four candidates. New drafts receive six context-isolated critic jobs before the final editorial decision; the API also rejects a final response that rewrites the critic packet. Approved development-v2 episodes update a bounded serial memory containing unresolved reader promises, emotional debts, successful scene assets, and recent rhythm history. New schedules default to `three_episode_incubation`: they build the prologue and first two main installments without publishing them and record a combined readiness assessment. With the default `system_auto` approval mode, all three installments must earn a read-next verdict, average at least 84 for reader reward, and use at least two episode modes before the system records a durable automatic promotion. Otherwise publication remains held for targeted rewrites or an explicit operator override. Existing stored schedules without the approval field retain operator review behavior, and single-episode schedules retain their original release path. Before promotion, an operator can cancel and replace one held installment without deleting the other pilot drafts or their audit history; the assessment is recomputed when the replacement passes review. Run details expose the immutable candidate slate and editor selection rationale to authenticated operators. At every later arc boundary, development-v2 stories now run an editor-model `replan_arc` stage before the next arc is outlined. The API builds evidence from approved installments, preserves every protected planning element and published canon, accepts only target-volume architecture keys, stores the decision in bounded serial memory, and verifies that the following arc applies the named strengths and repairs. Legacy stories continue directly to `build_arc`. Apply `oracle/20260809-storyheaven-development-pipeline.sql` and `oracle/20260809-storyheaven-arc-replanning.sql` before deploying workers that claim these job types.

Serial production uses one FIFO work queue. A new schedule groups concept planning through its selected initial target under one `queue_group_id`; later continuation requests create one group per episode and wait behind existing work. Only one AI job may run at a time, a repeated start for the same active schedule reuses its current group, and an operator may cancel waiting groups but not a running group. The separate system-wide emergency pause is always available to an authenticated administrator: it bypasses shared request-rate buckets, revokes any active worker lease, rejects late worker completion, pauses every schedule, and preserves the interrupted stage for restart. If Oracle persistence is temporarily unavailable, the API process remains closed to claims and completion callbacks while retrying the durable pause in the background. A terminally failed group can be resumed from its failed job with the operator retry endpoint; completed planning artifacts remain intact. Cadence is stored in minutes (15 minutes to 7 days), defaults to 120 minutes, begins after the selected target completes, and the API reports the current stage, percentage, elapsed time, last refresh time, each job's measured duration, recent automatic-run history, and a persisted rolling estimate for episode-one completion. Apply `oracle/20260731-storyheaven-single-work-queue.sql` and `oracle/20260801-storyheaven-initial-target-timing.sql` before deploying this contract. Apply `oracle/20260731-storyheaven-editorial-bibles.sql` to give the six curated editorial serials durable story bibles before requesting further episodes.

Weekly candidate votes are stored separately from all-time story likes. KST schedules are server-generated, one author can enter one story per round, and tied first-place stories create a 24-hour runoff instead of an arbitrary winner. Vote-risk fingerprints are HMAC-derived, never contain raw IP addresses, expire after the configured retention period, and are not an automatic penalty signal.

Vote invalidation and candidate disqualification are administrator-only, require a 10-500 character reason, and are accepted only while the round is in `auditing`. An invalidated vote cannot be restored by another like request. Disqualifying an entry invalidates each active vote with its own audit event; finalization then ranks only the remaining candidates. The operator view exposes a server-pseudonymized voter key, never a Google email or raw IP.

Story reports are structured, authenticated, and unique per account/story/category. Report evidence accepts HTTPS references only and is never fetched by the API. A decision requires a written reason and creates a creator notification without reporter identity. Only an affected story owner can submit one appeal within seven days. Report decisions do not automatically unpublish a story or alter a ranking; those remain separate explicit operator actions.

## Limits

- Projects: title 60 characters, story 3,000 characters, 1-20 key scenes, 512KiB serialized JSON.
- Jobs: allowlisted job types, server-owned acorn costs, 64KiB request and 128KiB result payloads.
- Images: JPG, PNG, or WebP only, maximum 12MiB, with MIME and file-signature validation.
- API: 60 requests per minute per client IP, 10 creation requests per minute per account, and 30 administrator requests per minute per account by default.
- StoryHeaven: 60-character title, 160-character logline, optional auto-generated synopsis, 5,000-character total packet, up to 5 genres, up to 5 tags, up to 10 active story drafts per member, up to 10 episode drafts per series, and up to 10 sequential episodes per review batch. Each episode is 2,500-12,000 non-whitespace characters with 8-240 paragraphs.

# Course progress

The cumulative integration branch is `review/tasks-1-13` on the fork.
It contains tasks 1–13 plus fixes required to run them together. The individual
upstream PRs remain scoped to their respective tasks.

| Task | Upstream PR |
| --- | --- |
| 1 | https://github.com/JonathanZouari/ANagaria/pull/12 |
| 2 | https://github.com/JonathanZouari/ANagaria/pull/13 |
| 3 | https://github.com/JonathanZouari/ANagaria/pull/14 |
| 4 | https://github.com/JonathanZouari/ANagaria/pull/15 |
| 5 | https://github.com/JonathanZouari/ANagaria/pull/16 |
| 6 | https://github.com/JonathanZouari/ANagaria/pull/17 |
| 7 | https://github.com/JonathanZouari/ANagaria/pull/20 |
| 8 | https://github.com/JonathanZouari/ANagaria/pull/21 |
| 9 | https://github.com/JonathanZouari/ANagaria/pull/22 |
| 10 | https://github.com/JonathanZouari/ANagaria/pull/23 |
| 11 | https://github.com/JonathanZouari/ANagaria/pull/24 |

## Continuing with task 14

1. Fetch the fork and upstream dev. Check whether upstream dev has incorporated
   any submitted work before merging it into the integration branch.
2. Start the next task branch from the latest integration commit. Inspect
   TASKS.md and the existing implementation first.
3. Test the task and the integrated application. Merge the verified task into
   the integration branch and push both branches to the fork.
4. For an upstream task PR, check its diff against the requested base. If
   earlier tasks are still unmerged, coordinate the dependency base or prepare
   a scoped branch once the prerequisites are available. Avoid rewriting
   existing submitted branches without coordination.

## Integration validation

Backend and frontend unit tests passed during integration. The designer,
lighting, door comparison and catalog comparison were checked in Chrome.
Task 12 was checked at 375px in Chrome. Physical iPhone AR and live AI credentials still require separate verification.

Task 13 reports the difference between physical panel area and the existing front-area pricing basis. Pricing remains unchanged pending a business decision. Cut lists require carpenter review.

## Tasks 14–18

- Task 14: https://github.com/JonathanZouari/ANagaria/pull/29
- Task 15: order board with status counts and inclusive local-date filtering.
- Tasks 16–18 are submitted together as course infrastructure.
  Alembic manages schema versions, Playwright exercises the order journey in CI,
  and frontend Hebrew strings live in `frontend/js/strings.he.js`.

The cumulative infrastructure branch includes tasks 1–15. Existing production
databases must be backed up and explicitly adopted before the first migration.
See the migration instructions in README.md.

## Integration of tasks 1–18 with accessibility (19.12.2026)

Branch `review/tasks-1-18` (draft PR https://github.com/matanshaul-arch/ANagaria/pull/1, not merged into `dev` or `main`): `feat/course-infrastructure`
(tasks 1–18) plus `feat/accessibility`. It replaces the "continuing with task 14" steps above.

Upstream pull requests for tasks 13, 14, 15 and 16–18 are #28, #29, #30 and #31, as recorded in
`CLAUDE_HANDOFF.md` on `handoff/course-18`. Their current state was not re-checked.

Fixed on this branch: forged `X-Forwarded-For` bypassing rate limits, no limit on login and registration,
and the sandbox payment working outside development.

Verified locally: 53 backend tests, 19 frontend tests, the Playwright order journey, and a Chromium walkthrough
of the signed-in customer and admin screens, including cut list printing and enlarged text.

Still open: screen reader and user testing, a physical phone and AR, live AI credentials, real payments (T06),
cancellation and refunds (T15), notifications (T10), business details for the accessibility statement,
`TRUSTED_PROXY_HOPS` verification on the first deploy, and no production migration was run.
`accessibility.html` and `sitemap.html` hold their text in the page, not in `strings.he.js`.

## Code review and fixes (19.12.2026)

Fixed, with regression tests in `backend/tests/test_review_fixes.py` where the server is involved:

- `APP_ENV` unset now means production; outside development the customer gets no payment link or pay button.
- Wall-photo analysis forced a `tool_choice` that the model rejects, so it could not work with a real key. It now
  uses structured output. **Not verified against the live API.**
- Noa's design comparisons read centimetres and 1-based cell numbers as millimetres and 0-based.
- An emptied price was published as 0, and a material added by the admin could not be priced.
- Two simultaneous submissions could create two orders.
- An expired login showed "design not found"; non-ASCII credentials returned 500.
- A reply cut off during a tool call broke the rest of the conversation.

Added after comparing with other wardrobe configurators: undo / redo (also Cmd/Ctrl+Z) and a short measuring guide.
Lead time, delivery price and payment provider are business decisions and were not invented.

The 3D stage has an original "enchanted hall" backdrop (`frontend/js/backdrop.js`) with an on/off button. It is
scenery only: hidden in the lines view and left out of exports and the share image.

Verified locally: 61 backend tests, 19 frontend tests, the Playwright order journey, a browser check of the new
behaviour, and the accessibility walkthrough.

Security findings left open (low or needing a decision): no rate limit on creating designs and no request size cap;
account enumeration at registration; no CSP; `/docs` is public; `frontend/tests/` is published by the Docker image.

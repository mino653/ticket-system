# Hotel ticketing

Service requests for a hotel, in one place: guests ask, departments do the work, the GRE desk follows up and the GRM sees where TAT is slipping. Needs Node.js 22.13 or later. There are no packages to install.

## Try it

    npm run demo

Open http://localhost:3000 and pick a demo account. Everything in the demo is fictional and is rebuilt on each start.

### Online demo

Live at https://mino653.github.io/ticket-system/. `docs/` is the website for GitHub Pages: a home page, and the same demo in `app.html`. It runs completely in the visitor's browser: nothing is sent anywhere, each visitor has their own copy, and reloading resets it. It is for showing the product only. Pages can't run a server, so real use needs the setup below. After changing `src/` or `public/`, run `npm run build:pages` and commit `docs/`.

## Run it for real

    ADMIN_NAME="Your name" ADMIN_EMAIL=you@hotel.com ADMIN_PASSWORD='a long password' npm start

The three `ADMIN_` values are only needed the first time, to create the first GRM account. Sign in at `/#staff`, add your team, check the TAT targets, then check guests in.

- `PORT` sets the port (default 3000). `DB_PATH` sets the database file (default `data/hotel.db`).
- Run one copy of the server per database. Back the database up with `sqlite3 data/hotel.db ".backup copy.db"`.
- Put it behind HTTPS before real use. The proxy must send `X-Forwarded-Proto: https`, which makes the sign-in cookie HTTPS-only.

## Who can do what

| | Sees | Can do |
|---|---|---|
| Guest | Requests from their own stay | Raise, message, cancel until it is acknowledged, confirm and rate, reopen |
| Staff | Their department's tickets and ones they raised | Acknowledge, start, hold, resolve, escalate, raise internal tickets |
| Head of department | Same, plus their department's report | Also assign, change priority, move to another team |
| GRE | All guest tickets, plus their own internal ones | Everything on guest tickets, check guests in and out |
| GRM | Everything | Everything, plus TAT targets, team and full reports |

Guests never see internal notes, hold reasons or staff names. A department can't confirm its own work: that is up to the person who asked, the GRE or the GRM.

## How TAT works

- Each category has a **response** target (until someone acknowledges) and a **resolution** target.
- Priority changes both: Urgent x0.5, High x0.75, Normal x1, Low x2. Requests from VIP guests start at High.
- The resolution clock stops while a ticket is on hold (a reason is required) or resolved. Time on hold is reported separately.
- Reopening continues the clock from the time already used.
- The clock runs 24 hours a day for every department.

| When | Who is alerted |
|---|---|
| Not acknowledged in time | Head of department, GRE |
| 75% of resolution TAT used | Assignee, GRE |
| 100% (breach) | Assignee, GRE, head of department, GRM |
| 150% | Head of department, GRM |

GREs are alerted about guest tickets only. Resolved tickets close by themselves after 24 hours.

## Changing it

- `src/service.js`: all rules. `ESCALATION`, `PRIORITY_FACTOR`, `HOLD_REASONS` and `AUTO_CLOSE_MS` are at the top. `notify()` is the single place to add SMS, WhatsApp or email.
- `src/db.js`: tables, and the starting departments, categories and TAT targets.
- `src/server.js` and `src/routes.js`: the JSON API under `/api`. A PMS integration would call `POST /api/stays` at check-in and `POST /api/stays/:id` at checkout.
- `public/`: the screens.
- `npm test` runs the tests.

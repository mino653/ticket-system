# Hotel tickets

A ticket system for hotels. Guests tap what they need on their phone, departments work from a shared board, the GRE desk talks to guests, and the GRM keeps an eye on everything. Needs Node.js 22.13 or later. There are no packages to install.

**Demo: https://mino653.github.io/ticket-system/** (use "Switch role" at the bottom left to see it as each person)

## Try it

    npm run demo

Open http://localhost:3000 and pick a demo account. Everything in the demo is fictional and is rebuilt on each start.

### Online demo

`docs/` is the same system built for GitHub Pages. It runs in the visitor's browser with a fictional hotel: changes are kept in that browser and shared between its tabs, but not between devices, and it starts fresh after a day. Pages can't run a server, so real use needs the setup below. After changing `src/` or `public/`, run `npm run build:pages` and commit `docs/`.

## Run it for real

    ADMIN_NAME="Your name" ADMIN_EMAIL=you@hotel.com ADMIN_PASSWORD='a long password' npm start

The three `ADMIN_` values are only needed the first time, to create the first GRM account. Sign in at `/#staff`, add your team, check the request types, then check guests in.

- `PORT` sets the port (default 3000). `DB_PATH` sets the database file (default `data/hotel.db`).
- Run one copy of the server per database. Back the database up with `sqlite3 data/hotel.db ".backup copy.db"`.
- Put it behind HTTPS before real use. The proxy must send `X-Forwarded-Proto: https`, which makes the sign-in cookie HTTPS-only.

## Who can do what

| | Sees | Can do |
|---|---|---|
| Guest | Requests from their own stay | Raise, message, cancel until it is accepted, confirm and rate, reopen |
| Staff | Their department's tickets and ones they raised | Accept, start, hold, finish, escalate, raise internal tickets |
| Head of department | Same, plus their department's report | Also assign, change priority, move to another team |
| GRE | All guest tickets, plus their own internal ones | Everything on guest tickets, check guests in and out |
| GRM | Everything | Everything, plus request types, team and full reports |

Guests never see internal notes, hold reasons or staff names. A department can't confirm its own work: that is up to the person who asked, the GRE or the GRM.

## Due times

- Each request type has a time to accept and a time to finish. The GRM edits both under Request types, along with the quick choices guests can tap.
- Priority changes them: Urgent x0.5, High x0.75, Low x2. VIP guests start at High.
- The clock stops while a ticket is on hold or done. Reopening continues from the time already used. It runs 24 hours a day.
- Not accepted in time: the head of department and the GRE are alerted. 75% used: the person assigned and the GRE. Late: the head of department and the GRM as well. 50% over: the head of department and the GRM again. The GRE is alerted about guest tickets only.
- Done tickets close by themselves after 24 hours.

Photos are shrunk in the browser and stored in the database.

## Changing it

- `src/service.js`: all rules. `ESCALATION`, `PRIORITY_FACTOR`, `HOLD_REASONS` and `AUTO_CLOSE_MS` are at the top. `notify()` is the single place to add SMS, WhatsApp or email.
- `src/db.js`: tables, and the starting departments and request types.
- `src/server.js` and `src/routes.js`: the JSON API under `/api`. A PMS integration would call `POST /api/stays` at check-in and `POST /api/stays/:id` at checkout.
- `public/`: the screens. `staff.js` is the board and tickets, `guest.js` the guest app, `ui.js` the shared parts.
- `npm test` runs the tests.

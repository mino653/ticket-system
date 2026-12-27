# Setup guide: server, database and API

Written for a Windows PC. Do the parts in order: each one works on its own.

## Can't install anything? Run it in your browser

Use this on a computer that isn't yours. It needs only your GitHub account.

1. Use a private window (**Ctrl + Shift + N** in Chrome or Edge), so closing it signs you out.
2. Open https://codespaces.new/mino653/ticket-system, sign in and click **Create codespace**.
3. Wait a few minutes. The server installs and starts by itself.
4. The app opens in a new tab. If the browser blocks it, open the **Ports** tab at the bottom and click the globe icon next to port 3000.
5. Add `/staff` (the board), `/manage` (check-in and settings) or `/guest` to the end of the address to switch screens.

To try the API, open a second terminal there and run `node examples/try-api.mjs`.
The address works only for you while signed in. Data is reset whenever the server restarts.
When you finish, stop the codespace at https://github.com/codespaces to save your free hours.

## How the pieces fit

```
Guest page  ─┐                    ┌─ MySQL database
             ├──  Server (Node) ──┤   (accounts, rooms, tickets, messages)
Staff page  ─┘       the API      └─
```

- The **pages** are what people see (`public/`).
- The **server** checks who you are and what you may do (`src/`).
- The **database** keeps everything.
- The **API** is the list of addresses the pages use to talk to the server.

The online demo has no server: it pretends to be one inside your browser. Below you run the real one.

## Part 1. Run the server on your PC (no database yet)

1. Install **Node.js** from [nodejs.org](https://nodejs.org): download the **LTS** version and click through the installer.
2. Get the code: [download the ZIP](https://github.com/mino653/ticket-system/archive/refs/heads/main.zip), then right-click it and choose **Extract All**.
3. Open the extracted `ticket-system-main` folder (the one with `package.json` in it). Click the address bar at the top, type `cmd` and press Enter. A black window opens: this is where you type commands.
4. Type these, one at a time:

   ```
   npm install
   npm run demo
   ```

   If Windows asks about network access, allow it on private networks.
5. Open <http://localhost:3000/staff> and <http://localhost:3000/guest> in your browser.

That is a real server. It keeps data in memory, so it forgets everything when you stop it (**Ctrl + C**).

## Part 2. Add the MySQL database

1. Download **MySQL Community Server 8.4 LTS** for Windows (the **MSI** file) from [dev.mysql.com/downloads/mysql](https://dev.mysql.com/downloads/mysql/). You can skip the Oracle sign-in with "No thanks, just start my download".
2. Run it. At the end it opens **MySQL Configurator**: keep the suggested settings and choose a **root password**. Write it down.
3. In a Command Prompt window, sign in to MySQL with that password:

   ```
   "C:\Program Files\MySQL\MySQL Server 8.4\bin\mysql.exe" -u root -p
   ```

4. Create the database and a user for the app. Use your own password, **letters and numbers only**:

   ```sql
   CREATE DATABASE hotel;
   CREATE USER 'hotel'@'localhost' IDENTIFIED BY 'MyDbPass123';
   GRANT ALL ON hotel.* TO 'hotel'@'localhost';
   exit
   ```

5. Back in your project window, tell the server where the database is and who the first manager is, then start it:

   ```
   set DATABASE_URL=mysql://hotel:MyDbPass123@localhost:3306/hotel
   set ADMIN_EMAIL=you@yourhotel.com
   set ADMIN_PASSWORD=choose-a-password
   npm start
   ```

The server creates all the tables itself. Open <http://localhost:3000/staff> and sign in with that email and password. It is empty now: give your team the code under **Team** so they can create their accounts, then check in a guest.

`set` only lasts while that window is open. Next time, set `DATABASE_URL` again and run `npm start`. The two `ADMIN_` lines are only needed the very first time.

On a Mac or Linux, write `export NAME=value` instead of `set NAME=value`.

## Part 3. The API: login, sign-up and chat

### Watch it work

Keep the server running. Open a **second** Command Prompt in the same folder and run:

```
node examples/try-api.mjs
```

It signs in, creates a staff member and a guest, and sends messages both ways, printing every request and answer.

That is for the demo server. With your database, first type these two lines with your manager sign-in:

```
set STAFF_EMAIL=you@yourhotel.com
set STAFF_PASSWORD=your-password
```

It tidies up after itself, but a cancelled test ticket, a checked-out test guest and a switched-off test account stay in the records. Run it before you start using the system for real.

### The rules for every request

- Data goes in and comes out as **JSON**. A `POST` must have the header `Content-Type: application/json`.
- Signing in gives the browser a **cookie**. It is sent automatically with every later request.
- Guest addresses start with `/api/guest/`, staff addresses with `/api/staff/`. One sign-in does not work on the other.
- A mistake gets an answer such as `{"error": "Please sign in."}` with a status code: 400 wrong input, 401 not signed in, 403 not allowed, 429 too many tries.

### Login

| Who | Request | Send |
|---|---|---|
| Staff | `POST /api/staff/login` | `{"email": "...", "password": "..."}` |
| Guest | `POST /api/guest/login` | `{"room": "4B", "pin": "123456"}` |
| Guest, by phone | `POST /api/guest/code`, then `POST /api/guest/login` | `{"phone": "9876543210"}`, then `{"phone": "9876543210", "code": "1234"}` |
| Either | `GET /api/staff/me` or `/api/guest/me` | nothing: tells you who is signed in |
| Either | `POST /api/staff/logout` or `/api/guest/logout` | `{}` |

### Sign-up

There is no public "Create account" button, on purpose: otherwise anyone could make themselves hotel staff.

| To create | Who can | Request | Send |
|---|---|---|---|
| A staff account | GRM | `POST /api/staff/users` | `{"name", "email", "password", "role", "dept_id"}` with role `gre`, `grm`, `hod` or `staff` |
| A guest sign-in | GRE, GRM | `POST /api/staff/stays` | `{"room", "guest_name"}` and, if you like, `"phone"`; the answer holds the PIN |

Department numbers come from `GET /api/staff/meta`.

A code by phone is only sent if a text message service is connected: see the [README](README.md#sign-in-codes-by-text-message). The demo shows the code on screen instead.

### Chat

| To do | Guest | Staff |
|---|---|---|
| Start a conversation | `POST /api/guest/tickets` with `{"category_id", "details"}`, and if you like `"urgency"` (`routine`, `soon`, `urgent`) and `"entry_ok"` (`true`, `false`) | `POST /api/staff/tickets` |
| List conversations | `GET /api/guest/tickets` | `GET /api/staff/tickets` |
| Read one | `GET /api/guest/tickets/5` | `GET /api/staff/tickets/5` |
| Send a message | `POST /api/guest/tickets/5` with `{"action": "comment", "note": "Hello"}` | the same on `/api/staff/`, adding `"to_guest": true` |

Without `"to_guest": true`, a staff message is an internal note the guest never sees.

**How messages arrive:** the server saves each message in the database, and the other side's page asks for news every 5 seconds. Messages don't go through WhatsApp, SMS or any other outside service.

### From a web page

```js
// Sign in, then send a message. The page must be served by this same server.
const send = (path, body) => fetch(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
}).then((r) => r.json());

await send('/api/guest/login', { room: '4B', pin: '123456' });
await send('/api/guest/tickets/5', { action: 'comment', note: 'Hello' });
```

## Where the code is

| What | File | Look for |
|---|---|---|
| All API addresses | `src/routes.js` | |
| Login | `src/service.js` | `staffLogin`, `guestLogin` |
| Sign-up | `src/service.js` | `insertUser`, `checkIn` |
| Chat | `src/service.js` | `case 'comment'` |
| Staff login screen | `public/staff.js`, `public/app.js` | `signIn`, `function login` |
| Guest page | `public/guest.html`, `public/guest.js` | `Verifying the stay`, `send`, `fillChat` |
| Staff chat box | `public/staff.js` | `drawer-note-form` |
| Database tables | `src/db.js` | |

## Putting it on the internet

Your PC is fine for testing, but guests need a server that is always on, with HTTPS. The [README](README.md) has the ways: [Google AI Studio and TiDB Cloud](README.md#put-it-online-free-on-google-ai-studio-and-tidb-cloud) (free), [Railway, in the browser](README.md#put-it-online-from-your-phone-railway) (paid), or [your own Linux server](README.md#put-it-on-a-server).

## If something goes wrong

| You see | Do this |
|---|---|
| `npm is not recognized` | Install Node.js, then open a new Command Prompt |
| `Could not read package.json` | You are in the wrong folder. Repeat step 3 of Part 1 |
| `EADDRINUSE` | A server is already running. Stop it with Ctrl + C, or `set PORT=3001` |
| `Set DATABASE_URL` | Type the `set DATABASE_URL=...` line again |
| `Access denied for user` | The password in `DATABASE_URL` does not match the one in `CREATE USER` |
| `ECONNREFUSED` | MySQL is not running. Open Windows **Services** and start **MySQL84** |
| `First start: set ADMIN_EMAIL...` | Type both `set ADMIN_...` lines, then `npm start` |
| `Use a password of at least 8 characters` | Choose a longer `ADMIN_PASSWORD` |

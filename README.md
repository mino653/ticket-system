# Hotel tickets

Guests ask for something from their phone. The right department sees it at once, does it, and the guest can follow along and reply.

There are two main pages, each with its own sign-in:

| Page | Address | Who | Sign-in |
|---|---|---|---|
| Guest | `/guest` | Guests in house | QR code on their welcome card, a code sent to their phone, or apartment number and PIN |
| Staff board | `/staff` | Departments, guest relations (GRE) and managers (GRM) | Work email and password |

The staff board has four columns: New, In Progress, Waiting on Guest and Resolved. Each card has a button for its next step (**Start work**, **Reply**, **Resolve**, **Resume**); open the card to assign it or change anything else. On a phone the board shows one column at a time, with tabs and a bottom bar. A third page, `/manage`, is linked from the board's header: check-in and welcome cards, closed tickets, reports, team, request types and new tickets.

**Try the demo** (made-up hotel, nothing is shared): [staff page](https://mino653.github.io/ticket-system/docs/staff.html) and [guest page](https://mino653.github.io/ticket-system/docs/guest.html). Open both in one browser and they talk to each other. The demo keeps its data in your browser, so don't use it for real guests.

**New to servers?** [GUIDE.md](GUIDE.md) sets it up step by step on your own computer and explains the login, sign-up and chat API.

## Put it online free (Render and TiDB Cloud)

[Render](https://render.com) runs the app and [TiDB Cloud](https://tidbcloud.com) holds the data. TiDB works like MySQL. Both have a free plan that asked for no card when this was written (December 2026). Nothing to install.

**1. Database.** Sign up at TiDB Cloud and create a free **Starter** instance. Open it, press **Connect**, then **Generate Password**. Copy the host, user and password; the port is 4000.

**2. Server.** Sign up at Render with GitHub. Choose **New**, **Web Service**, and pick `ticket-system`. Keep **Docker** as the language, pick the **Free** instance type, and the same region as your database.

**3. Settings.** Add these environment variables, with your own values, then create the service:

```
DATABASE_URL=mysql://USER:PASSWORD@HOST:4000/test
DB_SSL=1
TRUST_PROXY=1
ADMIN_EMAIL=you@yourhotel.com
ADMIN_PASSWORD=choose-a-password
HOTEL_NAME=Veranda Residences
```

**4. First sign-in.** When the log says `Hotel tickets is running`, open your Render address with `/staff` at the end. Change your password, then delete `ADMIN_PASSWORD` from the variables. Guests use the same address with `/guest`.

What free means here:

- The server sleeps after 15 minutes with no visitors. The next visit takes about a minute to wake it.
- While it sleeps, overdue alerts and automatic closing wait until it wakes.
- Render says free services are not for production. Use it to try the system with real people, and move to a paid plan or your own server before relying on it.

## Put it online from your phone (Railway)

No server to look after. [Railway](https://railway.com) runs the app and the MySQL database, with HTTPS. It is a paid service: check [its prices](https://railway.com/pricing) first.

1. Sign in at railway.com with GitHub.
2. **New project**, **Deploy from GitHub repo**, choose `ticket-system`. The first start fails until step 4 is done.
3. In the same project add **Database**, **MySQL**.
4. Open the `ticket-system` box, **Variables**, **Raw editor**, and paste this with your own email and a password of at least 8 characters:

   ```
   DATABASE_URL=${{MySQL.MYSQL_URL}}
   PORT=3000
   ADMIN_EMAIL=you@yourhotel.com
   ADMIN_PASSWORD=choose-a-password
   ```

   Deploy the change.
5. In the same box: **Settings**, **Networking**, **Generate domain**. If it asks for a port, enter 3000.
6. Open that address with `/staff` at the end and sign in. Change your password, then delete `ADMIN_PASSWORD` from the variables.

Railway installs updates by itself when this repository changes. Check the **Backups** tab of the MySQL box before real guests use it; the backup scripts below are only for your own server.

## Put it on a server

You need a Linux server with [Docker](https://docs.docker.com/engine/install/) (2 GB of memory or more), and a web address such as `tickets.yourhotel.com` whose DNS A record points to that server. Ports 80 and 443 must be open.

```sh
git clone https://github.com/mino653/ticket-system.git
cd ticket-system
./deploy/setup.sh
```

It asks for the web address and the manager's email, creates the MySQL database and its passwords, turns on HTTPS, and prints the manager's first password.

Then, from the staff board (**Check-in**, or the menu under your name):

1. Change your password and set the hotel name in the menu under your name.
2. **Team**: add your staff, each with a role and department.
3. **Request types**: check what guests can ask for and how quickly it should be done.
4. **Apartments and guests**: check in a guest and print their card. Checking them out ends their access.

### Looking after it

```sh
./deploy/backup.sh                          # save a copy in backups/, keeps the newest 14
./deploy/restore.sh backups/hotel-….sql.gz  # put one back (replaces everything)
git pull && docker compose up -d --build    # update
docker compose logs -f app                  # see what it is doing
```

For a backup every night at 3:00, run `crontab -e` and add this line with your own folder:

```
0 3 * * * /home/you/ticket-system/deploy/backup.sh
```

Keep copies of `backups/` on another machine. `.env` holds the database passwords: keep it private and don't lose it.

## Use a MySQL database you already have

Needs Node.js 22.13 or newer and MySQL 8.

```sql
CREATE DATABASE hotel;
CREATE USER 'hotel'@'%' IDENTIFIED BY 'a-long-password';
GRANT ALL ON hotel.* TO 'hotel'@'%';
```

```sh
npm ci
DATABASE_URL='mysql://hotel:a-long-password@localhost:3306/hotel' \
ADMIN_EMAIL='you@yourhotel.com' ADMIN_PASSWORD='choose-one' npm start
```

The app creates its tables and the starting request types by itself. It runs on port 3000; put a proxy with HTTPS in front before real guests use it.

| Setting | Meaning |
|---|---|
| `DATABASE_URL` (or `MYSQL_URL`) | Where the database is. Required |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME`, `HOTEL_NAME` | Only used on the first start, to create the first manager |
| `PORT` | Default 3000 |
| `TRUST_PROXY=1` | Set this when a proxy is in front, and only then |
| `DB_SSL=1`, `DB_SSL_CA=file` | Encrypt the link to a database reached over the internet |
| `DB_PRIVATE=1` | The database is on a private network, so the link is not encrypted |
| `SMS_WEBHOOK_URL`, `SMS_WEBHOOK_TOKEN` | Sends sign-in codes by text: see below |

### Sign-in codes by text message

Guests can sign in with a 4-digit code sent to the mobile number given at check-in. Sending a text needs an SMS service, which normally charges per message, and none is included. Point `SMS_WEBHOOK_URL` at an address that accepts a `POST` of `{"to": "...", "message": "..."}` and sends it; `SMS_WEBHOOK_TOKEN` is sent as a `Bearer` token. `to` is the number as the guest typed it. Without this, the phone tab asks guests to use their QR card or PIN instead. The demo shows the code on screen.

## Who can do what

| Role | Can |
|---|---|
| Guest | Report an issue, say how urgent it is and whether staff may enter, chat, rate, reopen. Sees only their own stay and never internal notes |
| Staff | Work on tickets of their own department, raise internal tickets |
| Head of department | Also assign, change priority and move tickets in their department, see its reports |
| GRE | All guest tickets, check-in and check-out, guest reports |
| GRM | Everything, plus team, request types and hotel name |

Each request type has a time to accept and a time to finish. The clock stops while a ticket is on hold. When a ticket is nearly due, the person it is assigned to is alerted. Once it is late, the head of department and the GRM are too.

On the board, **Waiting on Guest** holds every ticket that is on hold, and the card says why (for example waiting for parts). **Resolved** shows what was finished today.

## Limits to know about

- The guest page offers six of the request types (the names are in `public/guest.html`). Renaming one of them in **Request types** hides its button.
- Guests can't attach photos on the new guest page.
- The board's category buttons are fixed to four request types (in `public/staff.html`). **Internal** switches to staff-only tickets.
- Alerts show inside the staff pages while they are open. SMS, WhatsApp and email are not connected for alerts; `notify` in `src/service.js` is the one place to add them.
- Guests are checked in by hand. It is not linked to your property management system.
- Run one copy of the app per hotel. Password-guess limits are counted in memory.

## Work on it

```sh
npm run demo         # made-up hotel at http://localhost:3000, no database needed
npm test             # fast tests on in-memory SQLite
TEST_MYSQL_URL='mysql://user:password@localhost:3306/mysql' npm run test:mysql   # the same tests on real MySQL
npm run build:css    # rebuild the styles of the guest page and board after changing their classes
npm run build:pages  # rebuild docs/ (the online demo) after changing public/ or src/
```

`src/service.js` holds the rules, `src/db.js` the tables, `src/routes.js` the API, `public/` the pages, `deploy/` the server setup.

Includes the Outfit, Playfair and Red Hat Mono fonts (OFL), Material Symbols (Apache-2.0), Lucide icons (ISC), qrcode-generator (MIT), jsQR (Apache-2.0) and, in the demo only, sql.js (MIT). The guest page's and board's styles are built with Tailwind CSS (MIT).

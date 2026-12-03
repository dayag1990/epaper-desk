# E-Paper Desk: the 2 am guide

Read this on your phone. Do the steps in order. Stop when the lights are green.
Nothing here deletes your articles, photos or editions. Every button that changes data takes a safety copy first.

## 1. Open the desk

1. Open the ops address in your phone browser (the one that starts with `ops.`).
2. Type your password. Then type the 6-digit code from your authenticator app. If the phone is lost, use one of your 8 backup codes (each works once).
3. Five wrong tries lock the login for 15 minutes. Wait, then try again.
4. The desk works even when the website, the editor and the database are all down. That is what it is for.

## 2. What the lights mean

Each row is one part of the system. The colour is on the left.

- **Working (green):** leave it alone.
- **Check soon (amber):** it still works. Look at it in the morning.
- **Needs you (red):** do step 3 now. The row says in plain words what is wrong and what to press.

The rows, and what they are:

| Row | What it is |
|---|---|
| The API | the part the editor and admin talk to |
| The worker | makes pages, PDFs and e-paper editions |
| The database | where every article and edition is stored |
| The front door | the web address people open |
| The reader site | the e-paper reader (needs the front door) |
| The backup program | copies everything off the server |
| Backups, Last backup, Last restore check | proof that the copies exist and work |
| Disk space | red at 90 percent full |
| Memory | red when almost none is free |
| Jobs waiting, Failed jobs | the work line; amber is usually fine |
| Security certificate | the padlock; red means the website name is not set up |

## 3. Which button fixes what

Start at the top of the page. Red rows come first.

1. **One row is red:** press **Fix it (restart)** on that row. Wait. It says "healthy" when it is back (usually under 30 seconds, the database up to a minute). Pressing twice is safe.
2. **Many rows are red:** press **Bring everything up** (top of the page). It starts what is stopped, in the right order, and leaves what is running alone.
3. **Still red after Fix it:** press **Look at the log** on that row. It shows the last lines the program wrote. Passwords are hidden. Send those lines to the person who built it (step 7).
4. **Failed jobs is amber:** press **Retry failed jobs**.
5. **Memory is red:** press **Restart everything (in order)**. A big job may have used it all.
6. **Disk space is red or amber:** press **Free disk space**. The page lists what it will remove first (old exports, caches, temporary copies). Type `CLEAR` and press. It never touches originals or backups.
7. **Last backup is red:** press **Back up now**. If it fails, the backup bucket or its keys have a problem: tell the person who built it (step 7).
8. **Last restore check is red:** press **Check backups now**. It rebuilds a scratch copy of the database and looks inside. It takes a minute or two.
9. **A new release broke the site:** under **Earlier releases** press **Go back to this** on the last good one. Type `ROLLBACK`. It takes about 15 seconds. Your data is not touched.

## 4. Go back in time (a table or rows were deleted)

1. Under **Go back in time**, pick the minute just before it went wrong.
2. Press **Build the copy**. Type `RESTORE`. This builds a second database beside the live one. The live one is not changed.
3. Read the numbers side by side (live against the copy). If the copy has the rows you are missing, go on. If not, pick an earlier minute.
4. Press **Switch to the copy**. Type `SWITCH`. The desk takes a safety copy, makes the copy live and restarts the API and worker.
5. The old database is kept on disk. Anything written after the minute you chose is still in it. Ask for it to be read if you need those rows.

Files are never overwritten. **Files** on the same panel brings back files that are missing.

## 5. If the whole server is gone

You need a new server and your **recovery kit**. Then run `scripts/restore.sh` on the new server (this one step needs a terminal and someone who can use it). It rebuilds the database and files from the off-box copies. Plan for about an hour.

The recovery kit is kept by you, off the server, in your password manager. It holds:

1. The backup bucket details: web address, bucket name, key and secret.
2. The backup password. Without it the copies cannot be opened. Nobody can recover it for you.
3. The ops desk password and your 8 TOTP backup codes.
4. Your login for the domain name (DNS) and for the server provider.

If any of the four is missing, say so before you start. Do not guess.

## 6. If the desk itself does not open

1. Check your phone has internet. Try the address again in a private tab.
2. If the whole website is down too, the server may be off. Open the provider's console (from the recovery kit) and restart the server. Everything comes back by itself in a few minutes.
3. If only the desk is dead, restart it from the provider's console. The desk cannot press its own button while it is stopped.

## One login for the editor, admin, reader and the desk (since 2026-11-27)
You sign in once, in the editor or the admin console. The same sign-in opens the ops desk, which then asks only for your 6-digit code (once per visit). Signing out in any of the four signs you out of all of them.

**One setting makes it work: `SSO_SECRET` in `/srv/epaper/.env`.** It is a long random text that the API and the ops desk both read. Make one on the server (it prints it once; paste it into `.env`, never anywhere else):

    openssl rand -base64 48

Then restart the API and the ops desk. Anyone who knows this text can pretend to be signed in, so treat it like a password. Changing it signs everybody out of the desk (not out of the editor); put the new one in and restart the two.

| Setting (in `.env`) | What it does | If you leave it out |
|---|---|---|
| `SSO_SECRET` | Turns the shared sign-in on (16 or more characters). | The desk uses only its own login, as before. Nothing else changes. |
| `SSO_COOKIE_DOMAIN` | Only when the apps are on different names (`app.`, `ops.`, `epaper.`): the shared part, for example `example.org`, so one sign-in works across them. | The sign-in is shared by the address only (right for one address with different ports). |
| `OPS_OWNER_EMAILS` | Comma list. Only these e-mail addresses may use the newsroom sign-in on the desk. | Any owner of a paper may. The 6-digit code is still needed. |
| `OPS_APP_ORIGINS` | Comma list of the editor, admin and reader addresses that may show the desk's alerts. | Worked out from `OPS_HOST` (`app.` and `epaper.`), or the usual local ports. |

**The desk's own login (password + 6-digit code) always stays.** If the editor, the API or the database is down, or `SSO_SECRET` is not set, open the desk and use the form on the login page. It needs nothing else running. This is the "break glass" way in; do not remove it.

What to expect: open the ops address while signed in to the editor, and the desk shows "One more step: your 6-digit code". If you are not signed in to the editor, it shows the normal login page (use it, or sign in at the editor first and reload).

## Alerts: one list, three places (since 2026-11-27)
Every alert (a red light starting, a reminder every 6 hours, "fixed") is written once to `/srv/epaper/files/_ops/alerts.jsonl`. From that one place it goes to: the small bell and slide-in note in the editor, the admin console and the desk; Telegram; and the desk's own page **Alerts**. The same alert never shows twice. Telegram is still **WAITING ON OWNER** (`ALERT_TELEGRAM_TOKEN`, `ALERT_TELEGRAM_CHAT`): until they are set, the phone line is written to `/srv/epaper/files/alerts.log` and the bell, notes and the Alerts page still work. "Send a test alert" on the desk sends a test through all three.

## 7. What to tell the builder

Write down the time, the row that was red and the words under it. Copy them from **History** (it lists every press and the result). Do not paste passwords.

## The code is in the off-box backup too (since 2026-11-24)
Every push to the bucket also holds `/srv/epaper/desk` (the repository with its full git history; `node_modules` and `dist` are left out, they are rebuilt) and `/srv/epaper/demo-assets` (the Tamil demo photos, which git does not carry), and the safety dumps in `/srv/epaper/snapshots`.
On a brand-new machine that has Docker and the five `BACKUP_*` values, get the code back first, then run `scripts/restore.sh`:

    docker run --rm -e AWS_ACCESS_KEY_ID=<key id> -e AWS_SECRET_ACCESS_KEY=<key> -e RESTIC_PASSWORD=<backup password> \
      -v /srv/epaper:/target restic/restic:0.17.3 -r s3:<endpoint>/<bucket>/epaper/restic restore latest --tag auto --target /target/code-restore --include /data/desk --include /data/demo-assets
    mv /srv/epaper/code-restore/data/desk /srv/epaper/desk && mv /srv/epaper/code-restore/data/demo-assets /srv/epaper/demo-assets
    cd /srv/epaper/desk && git status      # the working tree and history are back

## "Free disk space" (what it may delete)
Old safety dumps (`/srv/epaper/snapshots/*.sql.gz`) and restored database copies (`/srv/epaper/restores/r*`) older than 7 days, plus rebuildable folders in the files folder. Rules, all enforced by `scripts/lib/desk-ops.sh desk_old_copies` (the desk lists first; you type CLEAR to delete):
- the 2 newest safety dumps are always kept;
- a dump is deleted only if the last push to the bucket (`push.snapshots_ok` in `backup-status.json`) is newer than the dump, so the bucket holds it;
- a restored database that is live, or ever was live (`/srv/epaper/files/_ops/was-live.txt`), is never deleted.
The screen lists what stays and why.

## The bucket says "daily usage cap" or "Access Denied"
The status line says which in plain words (Backblaze's own answer is read once, when a push is refused). The daily cap resets at 00:00 UTC; raise it in Backblaze > Caps & Alerts (or add a card). While the bucket says "cap used up", pushes and the clean-up wait until 00:05 UTC and spend nothing; for other refusals they wait 15 minutes. Local backups (WAL every 30 s, nightly base backup) are not affected.

## Bucket request budget (demo phase, since 2026-11-24)
Owner rule: keep each Backblaze request class under 2,000 a day, counting the pushes, the nightly clean-up and the daily restore check. Pushes run every 15 minutes (`PUSH_INTERVAL=900`); the owner has no paid Backblaze plan yet. Measured on 2026-11-24 with restic 0.17.3 against a counting S3 stand-in (A = uploads and deletes, B = reads and HEAD, C = lists and login):

| What | A | B | C | Times a day | A / B / C a day |
|---|---|---|---|---|---|
| One push (warm cache) | 6 | 3 | 8 | 96 | 576 / 288 / 768 |
| First push after the backup container starts (empty cache) | 30 | 20 | 8 | on start | +24 / +16 / 0 |
| Nightly clean-up at 03:30 UTC (forget + prune, steady state: about 70 snapshots, 100 index files, 180 packs go) | 380 | 87 | 10 | 1 | 380 / 87 / 10 |
| The same after a 3-day backlog | 1,169 | 267 | 10 | rare | |
| Daily restore check that reads the bucket (`scripts/restore-readonly-drill.sh`: list + restore of the database parts) | 2 | 48 | 8 | 1 | 2 / 48 / 8 |
| `restic check --read-data-subset=1%` + snapshot list (the desk's "Check backups now") | 2 | 37 | 16 | 1 | 2 / 37 / 16 |
| **Total, normal day** | | | | | **about 960 / 460 / 800** |

Where the numbers come from: `restic backup` always lists keys, locks, snapshots and index (8 list calls), reads the config and one key, then uploads one data pack, one index and one snapshot, and takes and drops a lock (a backup writes a lock even with `--no-lock`). Reads stay at 3 because the restic cache (`/cache`, in memory) holds the index and snapshots.

The backup service keeps a **ledger** (`/srv/epaper/b2-ledger.json`, one record per UTC day) with these costs rounded up (8/4/10 per push, 800/400/40 for the clean-up, 4/120/40 for the restore check) and a limit of 1,800 per class. The clean-up and the restore check are reserved until they have run, so a bad day cannot starve them. A push that would break the limit is not sent: the status line says "paused until 00:00 UTC to stay under the daily request limit" and shows the counts (`bk ledger show` prints them). The restore check refuses a second run on the same UTC day (`DRILL_AGAIN=1` overrides, at about 120 reads). With a paid plan, raise the limit (`B2_DAY_LIMIT`) and set `PUSH_INTERVAL=60`.

**Demo-phase limit:** the off-box copy can be up to about 15 minutes behind (plus the time a push takes). If this server is lost, up to 15 minutes of the last work (new files, and the database changes since the last push) may be gone. On this server the WAL archive is every 30 seconds, so a crash of the database alone loses nothing.


## Public names (since 2026-12-02)

| Address | What it is |
|---|---|
| https://app.formedesk.com | editor and admin console |
| https://paper.formedesk.com | reader (only `thenpothigai` can be read here) |
| https://formedesk.com | redirects to app.formedesk.com (`caddy/apex.on.caddy`) |

- Only ports 22, 80 and 443 are open. 8100, 8101, 8102 listen on the server itself only.
- **The ops desk has no public name.** From a computer or a phone SSH app: `ssh -L 8101:127.0.0.1:8101 epaper@84.247.190.109`, then open http://localhost:8101 .
- Editors can add a news feed or upload an XML file on the public address (Sources, "Import stories"). Limits: 10 sources per paper, 6 fetches an hour, 50 stories per fetch, feed 5 MB, XML 10 MB, picture 8 MB.
- Switched off on the public address (use the tunnel with `-L 8100:127.0.0.1:8100`): the website wizard, website and push sources, raw jobs, API keys, adding or changing people, paper settings, webhooks.
- The demo edition (`ops/frozen-edition.conf`) is frozen: the server refuses every change to it. `scripts/reset-demo.sh` takes a safety copy, clears everything imported into riverton-herald and checks that edition's fingerprint.
- Wrong passwords: 5 per address and account in 15 minutes, 20 per address, 30 per account per hour. A restart of the api container clears the counts.
- Client login: `scripts/create-client.sh their@email` in your own SSH session. The temporary password shows once and must be changed at first sign-in. Run it again to reset it.
- Lost password: `scripts/reset-password.sh their@email` in your own SSH session. Temporary password shown once on your screen, forced change at the next sign-in; role and paper stay as they are. (`create-client.sh` is for making a new client login; without a paper argument it means thenpothigai, so it refuses someone who works on another paper.)
- Your own login: the `@riverton.example` accounts were locked on 2026-12-02 (random passwords, thrown away). `scripts/create-admin.sh` sets a password you type.
- Frozen papers: `ops/frozen-papers`. The rehearsal and demo-load scripts refuse them. `scripts/paper-fingerprint.sh <paper>` before and after a deploy shows whether anything changed.

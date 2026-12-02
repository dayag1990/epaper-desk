<!-- Owner's overnight instructions, copied word for word from the session log (2026-12-02). After any compaction or restart, re-read this file and STATUS.md first. -->

# Message 1 (received 2026-12-02 17:32 UTC)

OVERNIGHT RUN v3. Replaces all my earlier overnight messages. I'm asleep until morning; nobody will answer prompts. Stay in auto mode. If a step needs my approval or a secret, skip it, note it, continue.

TEAM (overrides the 2-agent limit in CLAUDE.md for this run only)
- Spawn 1 Opus agent as LEAD: splits the work, reviews every diff, runs the gate, decides each deploy. It writes no routine code.
- Up to 4 Sonnet BUILDERS in parallel, one workstream each, each in its own git worktree and branch. Go aggressive: start W2–W5 together as soon as W1 is done.
- The Tamil agent keeps running on thenpothigai-copy (W7). No merge.
- Disk guard: finish W1 step 1 before creating worktrees. Use the shared pnpm store. Pause new builders if free disk < 12 GB.
- Update STATUS.md after each merge so a restart can resume. If rate-limited, wait, then resume in order W1→W7.

HARD RULES
- First: snapshot + git tag pre-overnight. Deploy to live only when the gate passes; otherwise roll back.
- No live deploys after 07:00 IST. After that, report only.
- Don't touch my owner login. demo@formedesk.com keeps its current password.
- Never read .env or print secrets. No force-push, no history rewrite. Delete nothing except what W1 names.
- /srv/epaper/fixtures/refs is never served and never committed.

W1. DEMO BASE (first, alone)
1. Disk: "delete A" is approved only for caches, old Docker images and build leftovers. Report GB freed. Re-run the failing ops test.
2. Demo is ENGLISH. demo@formedesk.com = editor of riverton-herald only (remove thenpothigai). paper.formedesk.com shows riverton-herald only; every other paper returns 404 publicly. thenpothigai unchanged internally. Remove the test draft edition on thenpothigai.
3. Publish a fresh riverton-herald edition dated 3 December 2026 from its own demo content: every page 85–100% full, no empty boxes, credits printed, masthead correct. Freeze that edition and record its fingerprint.

W2. IMPORT ON THE PUBLIC SITE (our main selling point)
- On app.formedesk.com an editor can add and sync sources for their own paper: RSS/Atom feed URL, and XML file upload (ContentXML / BlinkCMS). People, keys, settings and raw jobs stay off.
- Full flow in the browser: Sources → add feed or upload XML → Sync → Articles → Run edition → pages → PDF → e-paper preview. Show progress and plain errors (bad URL, not a feed, too big, summaries only).
- Safety: http/https only; block localhost, private, link-local and metadata addresses, also after redirects and DNS resolution; max 3 redirects; 10 s timeout. Limits: feed 5 MB, XML 10 MB, image 8 MB, 50 stories per sync, 10 sources per paper, 6 syncs per hour. XML external entities and DTDs off. Sanitise imported HTML. Role + own-paper check on every route.
- Imports create a NEW draft edition; the frozen 3 Dec edition never changes. Imported editions open by a login-only preview link and go public only if the editor presses Publish.
- scripts/reset-demo.sh: removes imported sources, stories and drafts from riverton-herald and restores the frozen edition.

W3. PUBLIC READER
- Zoom: + and − around the centre in 1.25× steps, page stays centred, drag and pinch to pan, never opens a story. Now one + click shifts the page right and leaves the left half black.
- Sharp text and photos at every zoom, desktop and phone: vector text layer or re-render per zoom level.
- Mobile: first page visible in under 3 s on 4G. Low-res first, then sharp tiles; lazy-load other pages.
- No Editor or Admin links. The paper's own name, not clipped. Date like Thursday, 3 December 2026.

W4. UI: "FORME" DESIGN SYSTEM (premium, fully responsive)
Goal: a professional newsroom product, not a generic AI-made dashboard.
- Product name in the app is Forme. Remove "E-Paper Desk" everywhere.
- One shared theme package (tokens + components) for login, admin, editor chrome and reader chrome. No one-off styles.
- Colours: press black #111111 (type, top bar), newsprint cream #F4EFE6 (backgrounds), proof red #E63B2E (primary action, alerts; sparingly), plate blue #1F4FFF (links, selection, progress), ink grey #5C5C5C (secondary text), brass #B08D3C (small accents).
- Type: self-hosted OFL fonts, no external font calls. Display serif for titles (Newsreader or Fraunces), IBM Plex Sans for UI, IBM Plex Mono for folios and metrics. Big confident titles, dense tables.
- Avoid: gradients, glass effects, emoji icons, default component-library look, uniform rounded card grids, empty zones.
- Layout: black top bar with paper switcher and Editor / Admin / Reader; hairline rules instead of boxes; editions and pages as dense tables with fill % bars; one clear primary action per screen.
- Responsive at 360, 768, 1280 and 1920 px. Admin and reader fully usable on a phone. Editor from 1024 px, with a clear "open on a larger screen" state below. Touch targets ≥ 44 px, visible keyboard focus, AA contrast.
- Login: email + password only; the paper-address field goes behind "More options".
- Motion 120–180 ms; respect reduced-motion.
- Safety: UI chrome only. Page canvas, page fonts and line breaking must not change; the editor/PDF line-break tests stay identical. Ship behind one switch in a non-secret config file, so it can be turned off instantly.
- Before/after screenshots of login, editions, sources, articles, editor and reader at 390 and 1440 px.

W5. BACKUPS
Backblaze "Access Denied": diagnose without changing keys. Write exact console steps for me. Keep local snapshots meanwhile.

W6. Only when W1–W5 are merged: private paper "english-test" from https://feeds.feedburner.com/ndtvnews-top-stories plus Global Voices RSS (CC BY, credit author + link). Never public, never visible to the client. Don't scrape full articles.

W7. Tamil agent: finish BRIEF.md P1 on thenpothigai-copy. No merge.

GATE (LEAD runs it before every deploy)
- All automated tests pass, including line-break identity.
- On the public names, in Chrome, WebKit and a phone viewport: sign in as demo → sees only riverton-herald, no People or settings → add a full-text feed, the NDTV feed and the BlinkCMS sample XML → Sync → Run edition → preview → run reset-demo.sh → fingerprint matches.
- Reader at 100/200/400% and pinch zoom; screenshots saved.
- Frozen edition PDF exports with all pages.
- Perimeter: only 22/80/443 open; API docs and internal pages 404; other papers 404; requests to 127.0.0.1 and 169.254.169.254 refused.
- LEAD approves the UI screenshots before the Forme theme switch goes on. If W4 isn't clean by 06:30 IST, leave the old UI live and say so.

MORNING REPORT → /home/epaper/report.md
Done, skipped and why, test results, screenshot paths, fill % per page, free disk, backup status, the exact click path for the import demo, and what I must do. Keep it short.

---

# Message 2 (received 2026-12-02 17:52 UTC)

ADD TO OVERNIGHT RUN v3 as W9. Same hard rules. TOP PRIORITY together with W2: do it before W3, W8 and W4. One Sonnet builder; LEAD reviews the preflight.

W9. PRESS-READY PRINT PDF (must be shown in tomorrow's demo)
Goal: the frozen riverton-herald 3 Dec edition downloads as a print PDF a newspaper press would accept, with proof.

1. Report first: what the current print PDF is (colour space, fonts, image ppi, page size, PDF version). Then close the gaps below.
2. Per-paper print profile (config, not code). Default "newsprint-coldset":
 - PDF/X-1a:2001, output intent set. PDF/X-4 as an option.
 - CMYK only. ICC profile WAN-IFRAnewspaper26v5 if it can be fetched and its licence allows bundling; otherwise the nearest newsprint profile, and say which.
 - Total ink ≤ 220%.
 - Body text and rules 100% K only, overprinting. No 4-colour black text.
 - All fonts embedded and subset. Text stays live vector, never rasterised.
 - Photos 200 ppi at printed size; flag any below 150.
 - Page box = exact trim size, single pages, no bleed by default. Crop and registration marks optional per profile.
 - Hairlines ≥ 0.3 pt.
3. Output: one PDF per page (PAPER_DATE_P01.pdf …) plus one whole-edition PDF.
4. Preflight script and a one-page preflight report: per page, pass/fail for each rule, max ink %, lowest image ppi, font list. Never label a failing file "press-ready".
5. In the app, on the edition screen: "Print PDF (press-ready)", "Per-page PDFs (zip)" and "Preflight report". The editor role can use them. Demo edition exports in under 60 s, with progress shown.
6. The screen e-paper PDF stays separate and small.
7. Checks: print PDF pages match the screen PDF (visual diff, allowing CMYK colour shift); text selectable; opens clean in Ghostscript and poppler. Run the same on one Tamil page of thenpothigai-copy to prove shaping survives (internal only).
8. Report honestly what can't be verified without a real press: the press's own ICC profile, dot gain, plate size.

If W9 isn't passing by 06:30 IST: keep the best working print PDF downloadable, label the button "Print PDF (preflight pending)", and show in the report what fails.

---

# Message 3 (received 2026-12-02 18:00 UTC)

Before anything else: write the full OVERNIGHT RUN v3 plan plus add-ons (import, W8 newspaper finish, W9 print PDF) to /srv/epaper/desk/OVERNIGHT.md, word for word. After any compaction or restart, re-read OVERNIGHT.md and STATUS.md first.

---

# Message 4 (received 2026-12-02, after message 3)

Add this to OVERNIGHT.md as W8, then run it.

ADD TO OVERNIGHT RUN v3 as W8. Same hard rules and gate. Priority: after W2, W9 and W3, before W4. One Sonnet builder; LEAD reviews every page image.

W8. NEWSPAPER FINISH (riverton-herald pages look printed, not boxed)
Build on a copy edition. Swap it in as the 3 Dec edition only if the gate passes by 06:30 IST, then re-freeze and record the new fingerprint. Otherwise keep the plain W1 edition and say so.

1. Page types, chosen by section. Never the same type on two pages in a row:
   - Front: masthead, ears, teaser strip, date bar; one dominant lead (big headline, 4–5 column photo), 2–3 secondary stories, a briefs column.
   - Inside news: 2–3 mid-size stories, a briefs strip, one ad block.
   - City / sports: many small stories, tight headlines, small photos.
   - Feature / photo: one picture-led story, large photo, pull quote, drop cap.
2. Story parts as real, editable fields: kicker, headline, deck, byline, dateline (CITY:), body, caption + credit, and "Continued on page X" / "From page 1" lines.
3. Headline hierarchy by story rank: mix 1-, 2- and 3-line heads. Not every headline the same size.
4. Rules, not boxes: hairline column rules and story separators. Box only briefs and panels.
5. Variety, with limits per page: max one pull quote, one tinted panel or boxed brief, a drop cap only on the lead or feature, max one cutout.
6. Cutouts: use the existing cutout module on a suitable person photo, with text wrapping its shape. Editor and PDF must match line for line. If the wrap isn't clean, use the normal photo.
7. Photos: real ones from the free-licence pool with credits; no grey placeholders. Vary crops: wide, tall, headshot.
8. Header band on every page: folio, section, paper name, date; odd and even pages mirrored.
9. Ad slots: clearly fictional house ads in standard sizes. No real brands.
10. Imports get the same treatment: the page types apply to any imported edition. Summary-only stories (20–40 words) go into briefs strips, not full story slots.
11. Everything stays editable in the editor and exports to IDML with named paragraph styles.

W8 GATE
- Every page 85–100% full, no overflow, no empty slots, no placeholder photos.
- No two consecutive pages share a page type.
- Editor and PDF line breaks identical.
- LEAD checks each page image against items 1–9. Save before/after images of every page.

---

# Message 5 (received 2026-12-02 18:16 UTC)

I. THIS LOOK IS THE CORE DESIGN SYSTEM. Add to OVERNIGHT.md, and to CLAUDE.md as a standing rule.
- Sections A, B, G and H define "Forme UI". Every screen uses it, now and later: login, admin, editor, reader, and any new page, layout or feature. Every user sees the same look.
- Build it once as a shared theme package: tokens (colours, type, spacing, rules, button shape) and components (button, toggle, chip, table row, panel, toolbar, top bar, status line, page thumbnail, form field, dialog, message). Screens import these. No one-off styles, no hard-coded colours or fonts in screens.
- Write docs/DESIGN.md: the rules, the banned list, do and don't examples, and a screenshot of each component.
- CLAUDE.md gets this line: "All UI follows docs/DESIGN.md. New screens use the theme package only."
- Add a /design page (owners only) that shows every component live.
- Add a check to the test gate. It fails on: colours or fonts outside the tokens, uppercase letter-spaced labels, corner shapes other than the button shape, gradients and shadows.
- Per-paper branding changes only the paper's name and logo in the reader's top bar. The system itself never changes per paper or per user.
- Tonight: app and reader. Ops desk, emails and error pages follow after the demo, under the same rules.

---

# Build session notes (NOT the owner's words)

- Order from messages 2 and 4: W1 first and alone; then W9 with W2 at top priority, then W3, then W8, then W4. W5, W6 and W7 as written in message 1 (W6 only after W1-W5 are merged).
- **Sections A to H of the design brief have not been received.** Message 5 is section I and says sections A, B, G and H define "Forme UI"; none of A-H reached the session (searched the session log). Nothing is invented for them. Until they arrive, W4 in message 1 is the only written definition of the Forme look; message 5's rules (shared package, docs/DESIGN.md, CLAUDE.md line, /design page, gate check, branding limits) apply on top of it. When A-H arrive, paste them here word for word.

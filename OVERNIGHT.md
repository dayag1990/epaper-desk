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

# Message 6 (received 2026-12-02 after message 5): sections A to H

Hold W4 until these are in OVERNIGHT.md. Sections A–H follow:

MORNING-BATCH, sent early. Add to OVERNIGHT.md word for word. Order of work unchanged.

A. W4 LOOK IS REPLACED. Drop the cream / serif / red / blue look. Keep W4's safety rules: chrome only, behind one switch, gate, 06:30 IST cutoff.
Colours
- Ground white #FFFFFF. Text and chrome black #111111. Workspace grey #D6D6D2. Hairlines #C4C4BF. Secondary text #4D4D4D.
- Printing-ink colours for STATUS ONLY, always as fills behind black text: cyan #00AEEF = selected, yellow #FFF200 = in review or warning, magenta #EC008C = error (overset, print check failed). Never as text colour, never as decoration.
Type
- One font: Libre Franklin (OFL, self-hosted), weights 400 / 600 / 800. No serif in app chrome, no monospace, no ALL-CAPS letter-spaced labels. Sentence case everywhere.
Buttons
- border-radius 10px 0 10px 0 (top-left and bottom-right rounded, other two square). Primary: black fill, white text. Secondary: white fill, 1.5px black border. Min height 44px. Two-part toggle: first part 10px 0 0 0, last part 0 0 10px 0.
Banned
- Gradients, shadows, rounded cards, stat tiles, step or pipeline strips, hero titles, marketing sentences, emoji. Use rules and tables.
Chrome
- Black top bar: registration-mark logo + "Forme", paper switcher, Editions / Sources / Articles / Editor / Reader, user. Active item: white text, 3px yellow underline.
- Toolbar below: previous / next day, date in bold, edition dropdown, Flatplan | List toggle. Right side: Run edition (primary), Open e-paper.

B. EDITIONS SCREEN = FLATPLAN
- All pages of the edition in a row on the grey workspace, in print order. Facing pages (2–3, 4–5) touch as spreads. Scrolls sideways on small screens.
- Each page is a real thumbnail of the rendered page with a 1px black keyline. Under it: folio, section, fill %, status chip (Approved = outlined, In review = yellow, Overset or failed = magenta).
- Problems are marked ON the thumbnail, e.g. a "+4 lines" tag where text runs over.
- Click selects a page (3px cyan outline). Double-click opens it in the editor.
- Below, three ruled panels for the selected page:
  1. Stories on this page: headline, columns and depth, fit ("Fits", "4 lines over", "9 lines short"). Buttons: Open in editor, Auto-fit page.
  2. Print check for this page: colour, ink limit, lowest photo ppi, fonts, black text. Failures in magenta. Buttons: Print PDF, Preflight report.
  3. Story tray: unplaced stories with source and word count, a Place action. Buttons: Add feed, Upload XML.
- Black status line at the bottom: pages, stories placed, stories in tray, pages overset, print checks failing.
- List view shows the same data as a dense table.
- Same tokens on login, Sources, Articles, editor chrome and reader chrome.

C. SPEED
- Thumbnails about 400 px wide, WebP or JPEG, under ~40 KB each, lazy-loaded, cached per page version. The full page loads only on click. Editions screen usable in under 2 s on 4G.

D. READER (add to W3)
- Tapping a story highlights it only while its panel is open. Closing the panel or tapping elsewhere clears it. No blur left on the page.
- Bug clue: sharp tiles currently load only after returning from an article. Zooming alone must load them.
- Editor / Admin links still showed in a private tab at 23:30 IST. Confirm they are gone after the W3 deploy.

E. EDITOR CHECK (add to the gate)
- As an editor on a copy edition: add three paragraphs to a story. The page must refit or mark the story overset clearly. Layout must not break. Undo restores it.

F. REPORT
- Add screenshots of the flatplan at 390 and 1440 px, and say whether the new look is switched on.

G. PUBLIC READER LOOK AND FEEL (add to W3, same gate). Add to OVERNIGHT.md.
Goal: a reader a newspaper would be proud to put its name on.
Chrome
- Slim black top bar: the PAPER'S own name (never Forme), date picker for past editions, "Page 3 of 6" selector, Search, Share, Download PDF. No Editor or Admin links. "Powered by Forme" only as small footer text.
- Same tokens as section A: white, black, Libre Franklin, your button shape, cyan for selection. No gradients, shadows or rounded cards.
- Page sits on the grey workspace (#D6D6D2) with a 1px black keyline.
Page view
- Opens fitted: fit width on a phone, fit height on desktop, with a two-page spread option on wide screens.
- Zoom: pinch, double-tap to zoom into that column, + and − buttons, and a Fit button. Sharp at every level.
- Move between pages: swipe on a phone, arrow keys and edge arrows on desktop. Next and previous pages preloaded, no layout jump.
- Page strip: thumbnails with folio and section. Collapsible bar on desktop, bottom sheet on a phone.
Story view
- Desktop hover shows a thin cyan outline on the story. Tap or click opens it.
- Phone: full-screen sheet. Desktop: side panel, page stays visible.
- Clean reading layout: headline, byline, photo with caption and credit, body about 18px in the paper's own text font, max 68 characters per line. Text size A− / A+. Previous / next story. "Back to page".
- A story continued on another page reads as one story.
- Highlight clears when the panel closes. Text is selectable.
Find and share
- Search inside the edition: results show page number and a snippet; tapping jumps to the page with the story highlighted.
- Stories list grouped by page and section.
- Every date, page and story has its own link, so a shared link opens that exact story.
Phone
- Bottom bar with four actions in thumb reach: Pages, Stories, Search, Share. Bars hide while zoomed or reading.
States
- "Saved for offline" as a small status, not a button.
- Unpublished or missing edition: a plain message with a link to the latest edition.
Proof
- Screenshots on a phone viewport and at 1440 px: fitted page, 200% zoom, story view, search results, page strip.
- First page visible in under 3 s on 4G.

H. ADAPTIVE EVERYWHERE (app and public reader). Add to OVERNIGHT.md.
- One layout that adapts, no separate mobile site. Check at 360, 390, 768, 1024, 1280, 1440 and 1920 px, portrait and landscape.
- Phone: toolbars wrap, menus stack, the flatplan and wide tables scroll sideways inside their own box, panels stack in one column, touch targets at least 44 px.
- Tablet: two panels per row. Desktop: three.
- Editor: full editing from 1024 px. Below that, pages open view-only with a clear "open on a larger screen to edit" note.
- Reader: fit width on phones, fit height on desktop, spread view on wide screens, bottom bar on phones.
- Nothing cut off, no sideways scroll of the whole page, no overlapping text at any size.
- Proof: screenshots of the flatplan and the reader at 390, 768 and 1440 px.

---

# Message 7 (received about 2026-12-02 18:47 UTC)

Lead: before any deploy or cutoff decision, read the real time with `date -u`. Never estimate it.

---

# Build session notes (NOT the owner's words)

- Order from messages 2 and 4: W1 first and alone; then W9 with W2 at top priority, then W3, then W8, then W4. W5, W6 and W7 as written in message 1 (W6 only after W1-W5 are merged).
- Sections A to H arrived (message 6). Section A **replaces** the W4 look written in message 1 (no cream, serif, red/blue); W4's safety rules stay: chrome only, behind one switch, gate, 06:30 IST cutoff. D and G add to W3; E adds to the gate; B and C are the editions screen; F adds to the report; H applies to app and reader. A, B, G and H are "Forme UI" (message 5). Order of work unchanged.

# Tamil breaks, justification and the broadsheet profiles

Everything here is **opt-in**: it acts only on a template set that asks for it (the three sets below), or on a per-paper setting that only touches
such a set. `broadsheet-ta`, `broadsheet-en`, `broadsheet-pa`, `tabloid-en` and `prototype-pa` render byte for byte as before; the proof is
`tests/ta-type/legacy-unchanged.test.ts` against a golden file written with the earlier code (markup, CSS, every line, fill, body size, auto-plan output).

## The break rule (`body.breaks: "tamil"`, `packages/layout/src/tamil.ts`)

- **Break unit** = a grapheme cluster (`Intl.Segmenter`) plus every following consonant+pulli cluster. So a line never starts with a pulli consonant
  inside a word. ஸ்ரீ / ஶ்ரீ and க்ஷ stay whole. A dead consonant that opens a word (ப்ரியா, ஸ்டாலின்) joins the next unit, so such a loanword can
  itself begin a line (on the demo's pages 1, 3 and 5 two lines do, both the same town name). No **break** ever puts a pulli consonant first. ஃ stays with the unit before it.
- A word may break between units when **at least two grapheme clusters** stay on each side (so காட்|சி and பிராந்தியத்|தில் are allowed). Tuned from
  "two units each side", which left 80 % of word gaps over 8 px in a 37.7 mm column against 72 % with this rule (same text, same widths).
- No paragraph ends on a line holding one unit: the last word of a paragraph keeps two units after its last break, and a last word of one unit is
  glued to the word before it.
- No hyphen. The break points are `<wbr>` elements: they add no character, so `textContent` is the source text. Nothing is ever saved with them.
- A token with digits or Latin letters (up to 14 graphemes) is one `white-space: nowrap` span; a longer one may break between its runs; a Latin run
  longer than 20 characters (a URL) may break after `/ . ? & = _ -`.
- Body paragraphs use the breaks. Headlines, decks, kickers, bylines and captions carry the same markup but break **between words only**; a headline,
  deck or kicker may use the syllable breaks only when a single word is wider than its column.
- One renderer (`renderPage`) makes the markup, so editor, fit loop, PDF and e-paper are identical. After typing, the editor rebuilds the markup of the
  edited field from its text and keeps the caret (never while an input method is composing).

**What leaves the system:** the page document and article text hold no markup; IDML stories come from `textContent`; the server search text of an
e-paper built from these sets comes from our own layout snapshot (whole words), not from the PDF text layer.

## Justification (`body.justify_mode`, per paper `papers.justify_mode`)

- Chromium **131.0.6778.33** (Playwright 1.49.1, the one the worker pins) does **not** support `text-justify` at all
  (`CSS.supports("text-justify","inter-character")` is false). The editor may run in a newer browser, so CSS `text-justify` is not used anywhere.
- `word`: plain `text-align: justify`. A line that is one single fragment (no space) stays short.
- `inter-character`: the fallback is the implementation. `domTypeset()` takes the browser's own lines, makes each a nowrap span (`textContent`
  unchanged), and gives its slack to letter-spacing = slack / (units − 1), capped at `letter_cap_em` (0.08), the remainder to the word spaces. The last
  line of a paragraph is left alone. Breaks and heights are those of `word` mode. In a 37.7 mm column most lines reach the cap (measured: 551 of 841
  lines; median 0.08 em, 10th percentile 0.021 em), so word spaces are still visibly wider than normal on many lines.
- The story being typed in is shown unfrozen (same breaks) and frozen again on leaving it.
- A paper may override the mode: `PATCH /v1/admin/paper {"justify_mode":"inter-character"}` (or `"word"`, or `null` for the template's own).
  It only affects templates that have a `justify_mode`. Owner role. There is no button for it in the admin screen yet.

## Headline copy-fit (`headline_fit`)

Each headline takes the largest size that fits its width, between the level's limits:

| level | used for | lines | pt |
|---|---|---|---|
| banner_front | lead of page 1 | 1-2 | 72-144 |
| lead | lead of an inner page | 1-2 | 32-48 |
| story | other stories two or more columns wide | 1-3 | 24-40 |
| brief | one-column stories, boxed briefs, sidebars | 1-2 | 14-20 |

The fewest lines that reach a third of the way up the level win. A headline that cannot fit its level steps down a level; if it cannot even at
`brief`, it takes more lines at brief size. A real front banner is short and hand-written: the demo's front headline is too long for 72 pt in two
lines and is set at the `lead` level. The editor's headline +/- moves the upper limit. A deck is never set above 0.8 of its headline (floor 11 pt);
this goes below the 14 pt deck minimum under a small headline in a two-column story.

## The profiles

Page 330 x 526 mm (**unconfirmed** trim), 8 columns, one text column per grid column, margins 9 / 14 mm, header band 12 mm (folio outside; paper name
and date swap sides on odd and even pages), first-line indent 3.5 mm (from the second paragraph), body Noto Serif Tamil 9 pt (floor 8.5, may grow to 10).

| set | column / gutter | leading | justify | body | rules |
|---|---|---|---|---|---|
| `ta-broadsheet-standard` | 37.7 / 2.5 mm | 9.75 pt | word | upright | hairline between side-by-side stories, none between a story's columns |
| `ta-broadsheet-oblique-letterspaced` | 37.8 / 2.4 mm | 9.65 pt | inter-character | Noto Serif Tamil Italic (then Tiro Tamil Italic) | rules between stories only |
| `ta-broadsheet-ruled` | 37.6 / 2.8 mm | 9.8 pt | word | upright | a hairline in every gutter |

**Auto-plan on these sets:** up to four stories in a row; several arrangements of each page are rendered and the best kept; photos are the elastic
(ratio 1.0-3.8, lead at least 1.5) so the body keeps 9 pt; the body size moves only when photos cannot. A re-fit (editor open, save) keeps a grown size.

**Headline face:** Noto Serif Tamil at wdth 62.5, wght 900 (higher contrast, close to the condensed serif display faces of Tamil dailies). Anek Tamil
at wdth 75, wght 800 was rendered beside it: it sets longer headlines on fewer lines but is monoline. Real axis ranges of the files: Noto Serif Tamil
(and Italic) wdth 62.5-100, wght 100-900; Anek Tamil wdth 75-125, wght 100-800; Tiro Tamil Italic is static, regular only.

## Tools

- `npx tsx scripts/tamil-preview.mts <set> <out dir> [--photos <demo photos folder>]`: plans the 40 fixture articles without a stack; fill and size per page, PDF, page PNG.
- `node scripts/pitch-pair.mjs --ours <our.pdf> --out <private folder> --ref <name>=<reference.pdf>:<page> ...`: **internal only**; one picture per
  reference, same physical scale, the reference scaled by its page image box.

## Tests

`packages/layout/test/tamil.test.ts` (rule, markup), `tests/ta-type/profiles-autoplan.test.ts` (40 articles, 8 pages, every set),
`tests/ta-type/profiles-linebreaks.test.ts` (zoom = PDF, pulli, clean PDF/IDML/search text), `tests/ta-type/legacy-unchanged.test.ts`,
`apps/editor/e2e-ta-profiles/profiles.spec.ts` (real editor build = PDF, typing round trip; `playwright.ta-profiles.config.ts`).
Run the `tests/` files by name (`npx vitest run -c vitest.stack.config.ts tests/ta-type/<file>`), after `pnpm -r build`: some files in that folder start Docker.

## Limits

- Word gaps in 37.7 mm columns are wide on many lines, in both modes. Real papers also vary letter spacing far more than the 0.08 em cap on some lines.
- Rules are 1 canvas px (0.71 pt) in a grey, not a true 0.25 pt black hairline.
- The PDF text layer of a justified Tamil page is not good copy text: a word broken across lines comes out in two pieces, and letter-spaced lines may
  extract letter by letter. Search on the server uses our own text; the reader's static-folder in-edition search still reads the PDF lines.
- A corrected page uploaded as a PDF has no snapshot, so its search text is the PDF's.
- Firefox and Safari are not tested. InDesign line breaking is its own; the IDML carries clean text, not our breaks.
- Front page furniture beyond masthead, date bar, headline and stories (ears, teasers, footer address) is not built.
- A native Tamil reader has not checked the break rule or the text.

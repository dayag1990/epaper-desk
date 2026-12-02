# Forme UI: the design system

The owner's sections A, B, G, H and I (OVERNIGHT.md). Every screen follows this page. New screens use `packages/theme` only.
The newspaper page itself (templates, `packages/layout`) is not app UI and is exempt.

## Switch

`templates/ui.json` `{"forme": false}` turns the new look of the admin console and editor chrome on or off in one place.
It is read when the apps are built: set it, rebuild the api image (admin and editor are inside it). `FORME_UI=1|0` overrides it for tests.
The public reader already has this look (section G) and does not depend on the switch.

## Rules

| What | Rule |
|---|---|
| Ground, text and chrome, workspace, hairlines, secondary | `--fm-white` #FFFFFF, `--fm-black` #111111, `--fm-workspace` #D6D6D2, `--fm-hairline` #C4C4BF, `--fm-secondary` #4D4D4D |
| Status inks, only as fills behind black text | `--fm-cyan` #00AEEF selected, `--fm-yellow` #FFF200 in review or warning, `--fm-magenta` #EC008C error (overset, print check failed). The one other use: the yellow 3px underline of the active section, the cyan outline of what is selected. |
| Type | Libre Franklin only (`--fm-font`), 400 / 600 / 800, self-hosted, OFL (`packages/theme/fonts/OFL.txt`). Sentence case. |
| Button shape | `--fm-radius` 10px 0 10px 0. Primary: black fill, white text. Secondary: white, 1.5px black border. At least 44px high. Two-part toggle: 10px 0 0 0, then 0 0 10px 0. |
| Layout | Rules and tables. 360 px up: toolbars wrap, wide tables and the flatplan scroll inside their own box, panels stack; two per row from 768 px, three on desktop. Editing a page needs 1024 px. |

## Banned

Gradients, shadows, rounded cards, stat tiles, step or pipeline strips, hero titles, marketing sentences, emoji,
serif or monospace in chrome, ALL-CAPS letter-spaced labels, any colour or font outside the tokens.

## Do and don't

| Do | Don't |
|---|---|
| `<Chip tone="error">Overset</Chip>` (magenta fill, black text) | `color: #EC008C` on the word "Overset" |
| `<Panel title="Print check">` with a table | a rounded card with a shadow and a big number |
| `<Button variant="primary">Run edition</Button>`, one per view | a gradient or pill-shaped button |
| "In review" | "IN REVIEW" with letter spacing |
| "3 pages overset" in the status line | "Boost your newsroom" |

## Components

Import from `@epaper/theme/forme` (styles in `packages/theme/forme.css`). All are live on the owners-only page `/admin/#/design`.

### Button

![button](design/button.png)

### Toggle

![toggle](design/toggle.png)

### Chip

![chip](design/chip.png)

### Table row

![table row](design/table-row.png)

### Panel

![panel](design/panel.png)

### Toolbar

![toolbar](design/toolbar.png)

### Top bar

![top bar](design/top-bar.png)

### Status line

![status line](design/status-line.png)

### Page thumbnail

![page thumbnail](design/page-thumbnail.png)

### Form field

![form field](design/form-field.png)

### Dialog

![dialog](design/dialog.png)

### Message

![message](design/message.png)

## The editions screen (flatplan, section B)

Pages in print order, facing pages touching. A page picture is the 400 px image of the last built e-paper (made with the PDF), kept by the
signed-in browser; a page without one is drawn as a layout sketch from its snapshot. The tag on a page says how far text runs over as a
percentage ("+5% over"): the server does not yet record a line count. Click selects, double-click opens the editor.

The newspaper page is in the same document as the editor's chrome. A rule in `forme-chrome.css` must never start from a bare element or a
class the page renderer uses (`.sheet`, `.head`, `.body` and so on): a test checks this, and the line-break proofs run with the switch on.

## The check

`node scripts/design-check.mjs` (also run by `packages/theme` vitest, so it is in the test gate) fails on colours or fonts outside
the tokens, uppercase or letter-spaced labels, other corner shapes, gradients and shadows in the admin, editor and reader chrome and
the theme package. The three old-look style sheets used while the switch is off (`packages/theme/theme.css`, `apps/admin/src/style.css`,
`apps/editor/src/style.css`) may only get cleaner; delete them when the switch is permanently on.
A line marked `design-check: page` or `design-check: story` is the newspaper itself (page canvas, story text face), not chrome.

Not yet under these rules (owner: after the demo): the ops desk, emails, error pages and the server's password page.

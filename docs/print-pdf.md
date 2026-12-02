# Print PDF

## 1. What the current PDF is (measured before any change)

Measured on the ready screen PDF of the frozen edition (riverton-herald, 3 December 2026,
`riverton-herald_2026-12-03_16776445fe.pdf`) with poppler `pdfinfo -box`, `pdffonts`, `pdfimages -list`
and a look at the content streams with pdf-lib.

| Property | Screen PDF today | Press requirement | Gap |
|---|---|---|---|
| PDF version | 1.7 (Chromium, Skia/PDF m131) | PDF/X-1a:2001 (1.3) | yes |
| Colour | RGB: DeviceRGB text and rules, sRGB (ICC) photos | CMYK only | yes |
| Output intent / PDF/X mark | none | newsprint ICC output intent | yes |
| Black text | RGB #141414 (would separate into four inks) | 100% K, overprint | yes |
| Total ink | not defined (RGB) | 220% at most | yes |
| Transparency | one transparency group (masthead tag line, opacity 0.95) | none in PDF/X-1a | yes |
| Fonts | 8 CID TrueType (Noto Serif, Noto Serif Display), all embedded, subset, with ToUnicode | embedded, subset | no |
| Text | live vector, selectable | live vector | no |
| Photos | recompressed to 1280 px long edge, JPEG 75: 89 to 376 ppi at printed size | 200 ppi, never below 150 | yes (originals are 3600x2400) |
| Page size | 1080 x 1638.42 pt = 381 x 578 mm, 4 pages in one file, MediaBox = TrimBox, no bleed | exact trim, single pages | one file per page missing |
| Hairlines | rules are 1 canvas px = 0.71 pt on paper | 0.3 pt or more | no |
| Size | 213 KB for 4 pages | n/a (screen copy stays small) | none |

## 2. How the print PDF is made

Code: `packages/export/src/press/`. The worker job is `export.run` with format `pdf_press`.

1. Chromium draws the same HTML and CSS as the screen PDF, with the original photos. A few print-only colour
   settings are added (ink and rules pure black, paper white, no see-through masthead tag line). None can move a letter.
2. The PDF is converted **in place**: only colour operators and picture data change. Every glyph, position, font
   and line break is the one Chromium drew.
   - Black, grey and near-grey text, rules and tints go to the black plate only. Greys darker than the profile's
     `full_black_lum` become 100% K. 100% K overprints; everything else knocks out.
   - See-through pictures (cut-out photos) get a 1-bit stencil mask instead of a soft mask, so PDF/X-1a stays free
     of transparency and the text wrapping round the outline stays visible. Soft edges become hard edges.
   - Other colours and all photos go through the newspaper ICC profile. Ghostscript does the conversion
     (its raster device). Photos above 200 ppi at printed size are scaled down; none is scaled up.
3. The PDF/X identification, output intent (ICC profile embedded) and exact page boxes are written. One file per page
   (`PAPER_DATE_P01.pdf` ...), one whole-edition file (`PAPER_DATE_print.pdf`), a zip of the page files
   (`PAPER_DATE_print_pages.zip`) and a one-page report (`PAPER_DATE_preflight.pdf`).
4. The preflight reads the finished files again and renders them. The edition is "press-ready" only when every rule
   passes on every page file and on the whole-edition file. Otherwise the button says "preflight pending".

**Why Ghostscript does not write the PDF.** Measured with Ghostscript 10.02.1 `pdfwrite`: a Tamil page lost its
text (the ActualText that keeps Tamil clusters selectable was dropped, fonts came out unnamed and not subset), Latin
ligatures turned into single ligature characters, and `-sOutputICCProfile` did not change the conversion (ink up
to 295%). So Ghostscript is used only as the colour engine and as an independent renderer and reader.

## 3. Print profiles

Settings files, not code: `templates/print-profiles/<name>.json`. Default `newsprint-coldset`
(PDF/X-1a:2001); `newsprint-coldset-x4` is the PDF/X-4 option. A paper picks another one with
`papers.theme = {"print_profile": "<name>"}` (no screen for this yet).

| Setting | Default | Meaning |
|---|---|---|
| `standard` | PDF/X-1a:2001 | or PDF/X-4 |
| `icc` | WAN-IFRAnewspaper26v5 | file name, SHA-256, condition text |
| `max_ink_pct` | 220 | total ink limit |
| `image_ppi` / `min_image_ppi` | 200 / 150 | target / flagged below |
| `min_hairline_pt` | 0.3 | thinner template rules are thickened in print only |
| `neutral_chroma` / `full_black_lum` | 0.08 / 0.3 | which colours count as grey / as full black |
| `bleed_mm`, `marks.crop`, `marks.registration` | 0, false, false | page box = trim; marks enlarge the media box only |
| `ink_check_dpi` | 100 | resolution of the ink and plate renders |

The ICC profile, why it is not in git, and its licence: `templates/icc/`.

## 4. Preflight rules

| Rule | How it is checked |
|---|---|
| PDF/X mark and output intent | header version, PDF/X info keys, Trapped, title, file ID, one GTS_PDFX intent whose embedded profile has the profile's SHA-256 |
| CMYK only | every paint operator and picture is DeviceCMYK or DeviceGray (registration colour allowed for marks) |
| Total ink | Ghostscript CMYK render, largest C+M+Y+K on any pixel inside the trim; up to 1% over is allowed as 8-bit rounding |
| Black type and rules | no four-colour grey/black paint; every 100% K paint overprints; at least 99% of the body text (the most used type size) is 100% K overprint; a text-only render shows no black type pixel carrying C, M or Y |
| Fonts | all embedded and subset |
| Text is live | glyphs on the page, and at least 98% of the words Chromium drew can be extracted |
| Photos | effective ppi from the placed size; below 150 fails |
| Page box | TrimBox = template trim (0.05 mm), one page per page file, no ArtBox, not rotated |
| Hairlines | no stroke or filled rule thinner than 0.3 pt |
| No transparency | no soft masks, opacity, blend modes or transparency groups (PDF/X-1a) |
| Opens clean | Ghostscript `nullpage` and Poppler `pdfinfo`, `pdffonts`, `pdftoppm` print no error or warning |

A rule that cannot be checked counts as failed.

## 5. Checking an edition

    scripts/print-check.sh <edition-id> <out-folder> [page]

Reads only. Writes the print files, the report, a screen PDF, difference pictures and `print-check.txt`.
Besides the preflight it checks that print pages look like screen pages (brightness over 3 mm blocks, print
rendered through the newsprint profile), that every word sits within 0.5 pt of its place in the screen PDF
and can be seen on the printed page, and that the edition's rows are unchanged. Needs `gs` (or `GS_BIN`), Poppler and the ICC profile (`PRINT_ICC_DIR`).

## 6. Measured on the demo edition (build box, scratch copy)

riverton-herald 3 December 2026, 4 pages: all rules pass on every page; most ink 206.3%; lowest photo 200 ppi;
Noto Serif and Noto Serif Display, embedded and subset; about 14 s for the whole export. One Tamil page
(thenpothigai, internal): all rules pass, 1101 of 1101 words at the same places as the screen PDF, about 28 s.

## 7. What cannot be verified without a real press (honest limits)

- **The press's own ICC profile.** WAN-IFRAnewspaper26v5 is the generic newsprint condition. The printer may ask
  for their own profile or a lower ink limit (some want 200% or less). Both are settings.
- **Dot gain, ink density, registration, show-through** on their paper and press. Only a press proof shows these.
- **Plate size, imposition, folding, gripper margins, bleed.** The files are single pages at trim size, no bleed.
- **No certified PDF/X validator** (callas pdfToolbox, Acrobat Preflight, Enfocus) has been run. "Press-ready" means
  Forme's own checks above passed. The PDF/X structure is written by Forme; neither Chromium nor Ghostscript
  guarantees PDF/X conformance.
- **Type 3 fonts.** Variable fonts (Tamil) are written by Chromium as Type 3 fonts. They are embedded, vector and
  valid PDF, but some older RIPs and some printers' own rules reject Type 3. Ask the printer; the fix would be static
  (non-variable) font files in the Tamil template.
- **Overprint** is set in the file; whether it is honoured depends on the printer's RIP settings.
- **Colour appearance** of photos and the red masthead on newsprint is duller than on screen by nature.
- Files made on a machine other than the worker image were checked with Ghostscript 10.02.1 (the Ubuntu noble version).

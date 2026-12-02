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

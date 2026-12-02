# Bundled fonts

All are licensed under the **SIL Open Font License 1.1** (the full text is next to each font in `OFL.txt`).
They may be used, embedded, bundled and redistributed, including in a commercial product, as long as the licence text travels with them and the fonts are not sold on their own. The files here are the **unmodified** upstream variable fonts; do not rename them if you modify them.

| Font | Use | Files | Source |
|---|---|---|---|
| Noto Serif Tamil (wdth 62.5-100, wght 100-900) | body text, condensed heavy headlines | `noto-serif-tamil/` | https://github.com/google/fonts/tree/main/ofl/notoseriftamil |
| Anek Tamil (wdth 75-125, wght 100-800, Ek Type) | headlines, labels, display | `anek-tamil/` | https://github.com/google/fonts/tree/main/ofl/anektamil |
| Noto Serif Tamil Italic (wdth 62.5-100, wght 100-900) | oblique body (`ta-broadsheet-oblique-letterspaced`) | `noto-serif-tamil/` | https://github.com/google/fonts/tree/main/ofl/notoseriftamil |
| Tiro Tamil Italic (static, regular weight, Tiro Typeworks) | second choice for oblique body | `tiro-tamil/` | https://github.com/google/fonts/tree/main/ofl/tirotamil |
| Noto Sans Gurmukhi (wdth, wght axes) | Punjabi body text (`prototype-pa`) | `noto-sans-gurmukhi/` | https://github.com/google/fonts/tree/main/ofl/notosansgurmukhi |
| Anek Gurmukhi (wdth, wght axes, Ek Type) | Punjabi headlines | `anek-gurmukhi/` | https://github.com/google/fonts/tree/main/ofl/anekgurmukhi |

Fetched 2026-11-23 (Tamil), 2026-11-24 (Gurmukhi) and 2026-12-02 (Noto Serif Tamil Italic, Tiro Tamil Italic) from the `google/fonts` repository (`ofl/` directory, which carries only OFL fonts).

Why they are in the repo: the editor runs in the reader's or editor's own browser, which may not have Tamil fonts installed, so the app serves these files as web fonts. The server (PDF, e-paper) and the editor must use the SAME files so lines break identically.

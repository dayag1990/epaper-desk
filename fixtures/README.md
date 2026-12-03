# Fixtures

These are STAND-INS, not the owner's real material. The fictional town of Riverton and every article, image and name here were written or generated for this repo.

- `english-15.json` - wrapper `{ "standin": true, "articles": [ ...15 D1 Articles ] }`; 10 have a lead image.
- `demo-site/` - static site built from the same articles (`scripts/build-fixtures.ts`); serve with `scripts/demo-site.sh` on 127.0.0.1:8190. URLs in the articles point there.
- `edition-24p.pdf` - 24-page broadsheet stand-in edition (`scripts/make-standin-edition.ts`).
- `blinkcms-poc.cxml` - supplied earlier.
- `ani-sample.xml` - INVENTED story in the shape of an ANI XML file (comment, no XML declaration, one `<p>` split by `<br/>`, a bare link). Fictional people and events; real ANI text is copyrighted and is never kept in the repo. Other ANI files may differ.

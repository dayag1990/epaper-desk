#!/usr/bin/env bash
# Put the riverton-herald demo back as it was before anybody imported anything:
#   1. take a safety copy of the database;
#   2. remove what the IMPORT created in riverton-herald: imported sources, their stories and the imported editions
#      with their reader copies. Nothing is erased: rows are marked removed and disappear from every screen.
#      Other papers, server-made sources and the frozen edition are never touched;
#   3. make sure the frozen edition is the published one, and check its fingerprint.
# Safe to run twice. Usage: scripts/reset-demo.sh
#
# For tests only (leave unset on the live server):
#   PSQL="..."          command that reads SQL on stdin and accepts psql's -At -v flags
#   SNAPSHOT_CMD="..."  command that takes the safety copy
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
cd "$ROOT"
. ops/frozen-edition.conf
P=${FROZEN_PAPER:?}; ED=${FROZEN_EDITION:?}; EP=${FROZEN_EPAPER:?}
[ "$P" = riverton-herald ] || { echo "This reset is only for the riverton-herald demo, but the settings name \"$P\". Nothing changed." >&2; exit 2; }
[[ $ED =~ ^[0-9a-f-]{36}$ && $EP =~ ^[0-9a-f-]{36}$ ]] || { echo "ops/frozen-edition.conf does not name an edition and an e-paper. Nothing changed." >&2; exit 2; }
PSQL=${PSQL:-"$ROOT/ops/compose.sh exec -T postgres psql -U epaper -d epaper"}
export PSQL
sql() { $PSQL -At -v ON_ERROR_STOP=1; }

echo "1. Safety copy of the database first."
if [ -n "${SNAPSHOT_CMD:-}" ]; then $SNAPSHOT_CMD; else scripts/backup-now.sh --snapshot "reset-demo"; fi \
  || { echo "The safety copy failed, so nothing was changed." >&2; exit 1; }

echo "2. Removing what was imported into $P."
sql <<SQL
begin;
create temp table w2_paper on commit drop as select id from papers where slug = '$P';
create temp table w2_src on commit drop as
  select s.id from sources s join w2_paper p on p.id = s.paper_id where s.origin = 'import';
create temp table w2_ed on commit drop as
  select e.id from editions e join w2_paper p on p.id = e.paper_id
  where e.origin = 'import' and e.frozen_at is null and e.id <> '$ED';
update articles a set deleted_at = timezone('utc', now())
  where a.deleted_at is null and a.source_id in (select id from w2_src) and a.paper_id in (select id from w2_paper)
    and not exists (select 1 from page_articles pa join pages g on g.id = pa.page_id where pa.article_id = a.id and g.edition_id = '$ED');
update sources set deleted_at = timezone('utc', now()) where deleted_at is null and id in (select id from w2_src);
update ep_editions set status = 'removed', updated_at = timezone('utc', now())
  where status <> 'removed' and id <> '$EP' and frozen_at is null and edition_id in (select id from w2_ed);
update editions set removed_at = timezone('utc', now()) where removed_at is null and id in (select id from w2_ed);
update ep_editions set status = 'published', updated_at = timezone('utc', now())
  where id = '$EP' and status <> 'published' and paper_id in (select id from w2_paper);
-- the hourly count of fetches starts again
insert into audit_log (paper_id, action, entity, at) select id, 'import_reset', 'paper', timezone('utc', now()) from w2_paper;
commit;
SQL

echo "3. Checking the demo edition."
left=$(sql <<SQL
select (select count(*) from sources s join papers p on p.id = s.paper_id where p.slug = '$P' and s.origin = 'import' and s.deleted_at is null)
     + (select count(*) from editions e join papers p on p.id = e.paper_id where p.slug = '$P' and e.origin = 'import' and e.removed_at is null);
SQL
)
shown=$(sql <<SQL
select e.id from ep_editions e join papers p on p.id = e.paper_id where p.slug = '$P' and e.status = 'published' order by e.date desc, e.published_at desc limit 1;
SQL
)
bad=0
[ "$left" = 0 ] && echo "Nothing imported is left." || { echo "PROBLEM: $left imported items are still there."; bad=1; }
[ "$shown" = "$EP" ] && echo "Readers see the demo edition." || { echo "PROBLEM: readers see e-paper ${shown:-none}, not the demo edition $EP. It was not made by an import, so it was left alone."; bad=1; }
now=$(scripts/edition-fingerprint.sh "$ED" "$EP")
echo "$now"
if [ "$now" = "$(cat ops/frozen-edition.fingerprint)" ]; then echo "Fingerprint matches: the demo edition is exactly as frozen."
else echo "PROBLEM: the fingerprint differs from ops/frozen-edition.fingerprint:"; diff <(echo "$now") ops/frozen-edition.fingerprint || true; bad=1; fi
exit $bad

#!/usr/bin/env bash
# Read-only fingerprint of one paper: any change to its settings, templates, sources, articles, editions, pages or
# published e-paper changes a line. Usage: scripts/paper-fingerprint.sh <slug>
set -euo pipefail
SLUG=${1:?paper slug}; [[ $SLUG =~ ^[a-z0-9-]+$ ]] || { echo "bad slug" >&2; exit 2; }
Q() { echo "select '$1', count(*), md5(coalesce(string_agg(md5(t::text), '' order by md5(t::text)),'')) from ($2) t;"; }
P="(select id from papers where slug='$SLUG')"
{ Q paper "select * from papers where slug='$SLUG'"
  Q sources "select id,kind,name,config,mapping,schedule,deleted_at from sources where paper_id=$P"
  Q articles "select * from articles where paper_id=$P"
  Q editions "select * from editions where paper_id=$P"
  Q pages "select pg.id,pg.doc,pg.rev,pg.deleted_at from pages pg join editions e on e.id=pg.edition_id where e.paper_id=$P"
  Q epaper "select id,status,version,date from ep_editions where paper_id=$P"
} | docker exec -i epaper-postgres psql -U epaper -d epaper -At

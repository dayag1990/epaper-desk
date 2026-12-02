#!/usr/bin/env bash
# Read-only fingerprint of ONE edition: the edition row, its pages and the e-paper published from it.
#   scripts/edition-fingerprint.sh <edition-id> <published-epaper-id>
set -euo pipefail
ED=${1:?edition id}; EP=${2:?e-paper id}; [[ $ED$EP =~ ^[0-9a-f-]+$ ]] || { echo "bad id" >&2; exit 2; }
Q() { echo "select '$1', count(*), md5(coalesce(string_agg(md5(t::text), '' order by md5(t::text)),'')) from ($2) t;"; }
{ Q edition "select id,date,name,template_set,deleted_at from (select *, null::timestamp as deleted_at from editions) e where id='$ED'"
  Q pages "select id,no,doc,rev,status,template_id,deleted_at from pages where edition_id='$ED' and deleted_at is null"
  Q epaper "select id,status,version,date,pdf_hash from ep_editions where id='$EP'"
  Q eppages "select id,no,version,pdf_key,img_keys,text from ep_pages where ep_edition_id='$EP'"
} | ${PSQL:-docker exec -i epaper-postgres psql -U epaper -d epaper} -At -v ON_ERROR_STOP=1

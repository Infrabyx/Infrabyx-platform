-- infrabyx:no-transaction
-- @infrabyx/cms 0008: the last part of an address is unique under its parent page, not in the whole
-- pack (LawDocs PR-LD-39; R1-D-662). `/compliance/rbi` and `/registration/rbi` can both exist. Only a
-- page has its parent in its address; every other type keeps the old rule, and so does a page without
-- a parent. The served path stays unique in the pack (`content_item_path_idx`). The new rule is wider,
-- so every row there is fits it, and it is in force before the old one goes. If a run fails part-way,
-- run it again.
set lock_timeout = '5s';
set statement_timeout = '3600s';

drop index concurrently if exists cms.content_item_slug_parent_idx;
create unique index concurrently if not exists content_item_slug_parent_idx on cms.content_item
  (brand_pack_id, locale, content_type, (case when content_type = 'page' then coalesce(parent_id, '') else '' end), slug)
  where deleted_at is null and slug is not null;
drop index concurrently if exists cms.content_item_slug_idx;

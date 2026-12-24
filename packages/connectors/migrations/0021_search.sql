-- @infrabyx/connectors 0021: full-text search on PostgreSQL (LawDocs PR-LD-08; IPB-01 SEARCH; R1-D-604).
-- Expand-only; no extension. `search_document` holds a document's words, never its text, under forced RLS by
-- tenant. The index is a copy: the application may remove a row, and `search_removal` notes the removal, so
-- that a rebuild which began earlier does not bring the document back.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table connectors.search_document (
  tenant_id   text        not null,
  collection  text        not null check (collection ~ '^[a-z][a-z0-9_]{0,62}$'),
  doc_id      text        not null check (doc_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  attributes  jsonb       not null default '{}'::jsonb check (jsonb_typeof(attributes) = 'object'),
  access      text[],
  words       tsvector    not null,
  sort_at     timestamptz not null,
  indexed_at  timestamptz not null,
  primary key (tenant_id, collection, doc_id)
);
comment on column connectors.search_document.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.search_document.collection is 'dataclass:INTERNAL';
comment on column connectors.search_document.doc_id is 'dataclass:INTERNAL';
comment on column connectors.search_document.attributes is 'dataclass:INTERNAL';
comment on column connectors.search_document.access is 'dataclass:INTERNAL';
comment on column connectors.search_document.words is 'dataclass:CONFIDENTIAL';
comment on column connectors.search_document.sort_at is 'dataclass:INTERNAL';
comment on column connectors.search_document.indexed_at is 'dataclass:INTERNAL';
create index search_document_newest_idx
  on connectors.search_document (tenant_id, collection, sort_at desc, doc_id);
alter table connectors.search_document enable row level security;
alter table connectors.search_document force row level security;
create policy search_document_tenant on connectors.search_document for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update, delete on connectors.search_document to app_rw;
grant select on connectors.search_document to app_ro;

create table connectors.search_removal (
  tenant_id   text        not null,
  collection  text        not null check (collection ~ '^[a-z][a-z0-9_]{0,62}$'),
  doc_id      text        not null check (doc_id ~ '^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$'),
  removed_at  timestamptz not null,
  primary key (tenant_id, collection, doc_id)
);
comment on column connectors.search_removal.tenant_id is 'dataclass:INTERNAL';
comment on column connectors.search_removal.collection is 'dataclass:INTERNAL';
comment on column connectors.search_removal.doc_id is 'dataclass:INTERNAL';
comment on column connectors.search_removal.removed_at is 'dataclass:INTERNAL';
alter table connectors.search_removal enable row level security;
alter table connectors.search_removal force row level security;
create policy search_removal_tenant on connectors.search_removal for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update, delete on connectors.search_removal to app_rw;
grant select on connectors.search_removal to app_ro;

-- @infrabyx/brand 0004: the draft of a tenant's brand layer (Equator PR-EQ-047; R1-D-588). One for
-- each tenant, kept while somebody works on it and removed when it is proposed or thrown away; it is
-- never served and never approved. Every change is in the audit ledger. Expand-only: one new table.
set lock_timeout = '5s';
set statement_timeout = '60s';

-- A revision is never used again, also after a draft is removed and another begun: an old page cannot
-- save over, propose or remove a draft it never showed.
create sequence brand.tenant_layer_draft_revision as integer;
revoke all on sequence brand.tenant_layer_draft_revision from public;
grant usage on sequence brand.tenant_layer_draft_revision to app_rw;

create table brand.tenant_layer_draft (
  tenant_id  text        primary key check (tenant_id <> 'tnt_platform'),
  pack_id    text        references brand.pack (id),
  body       jsonb       not null check (jsonb_typeof(body) = 'object'),
  revision   integer     not null default nextval('brand.tenant_layer_draft_revision') check (revision > 0),
  updated_by text        not null check (length(updated_by) between 1 and 200),
  updated_at timestamptz not null default now()
);
comment on column brand.tenant_layer_draft.tenant_id is 'dataclass:INTERNAL';
comment on column brand.tenant_layer_draft.pack_id is 'dataclass:INTERNAL';
comment on column brand.tenant_layer_draft.body is 'dataclass:INTERNAL';
comment on column brand.tenant_layer_draft.revision is 'dataclass:INTERNAL';
comment on column brand.tenant_layer_draft.updated_by is 'dataclass:INTERNAL';
comment on column brand.tenant_layer_draft.updated_at is 'dataclass:INTERNAL';
alter table brand.tenant_layer_draft enable row level security;
alter table brand.tenant_layer_draft force row level security;
create policy tenant_layer_draft_tenant on brand.tenant_layer_draft for all
  using (tenant_id = current_setting('app.tenant_id', true))
  with check (tenant_id = current_setting('app.tenant_id', true));
grant select, insert, update, delete on brand.tenant_layer_draft to app_rw;
grant select on brand.tenant_layer_draft to app_ro;

-- @infrabyx/config 0008: per-user UI preferences (PR-FBX-15 plan §6.3, owner question #311; R1-D-512).
-- Expand-only. A page's own choices for one person (pinned, hidden and ordered sections of a surface
-- such as `fbx.settings.home`) without a settings key registered for each. A row is its owner's alone,
-- under forced RLS on `app.actor_id`; rows are written only through the mutation kernel, which ledgers
-- each change with digests only. A value is small JSON (at most 4 KiB) that `UiPreferences` checks
-- holds no protected identifier, so the store stays INTERNAL. A person's rows are deleted with their
-- USER settings on a DPDP erasure (the config/0004 rule): the only path for anyone but the owner.
set lock_timeout = '5s';
set statement_timeout = '60s';

create table config.ui_preference (
  tenant_id   text        not null,
  user_id     text        not null check (length(user_id) between 1 and 128),
  surface     text        not null check (surface ~ '^[a-z0-9][a-z0-9_.-]{0,99}$'),
  key         text        not null check (key ~ '^[A-Za-z0-9_.-]{1,64}$'),
  value       jsonb       not null check (octet_length(value::text) <= 4096),
  updated_at  timestamptz not null default now(),
  primary key (tenant_id, user_id, surface, key)
);
comment on column config.ui_preference.tenant_id is 'dataclass:INTERNAL';
comment on column config.ui_preference.user_id is 'dataclass:INTERNAL';
comment on column config.ui_preference.surface is 'dataclass:INTERNAL';
comment on column config.ui_preference.key is 'dataclass:INTERNAL';
comment on column config.ui_preference.value is 'dataclass:INTERNAL';
comment on column config.ui_preference.updated_at is 'dataclass:INTERNAL';

alter table config.ui_preference enable row level security;
alter table config.ui_preference force row level security;
create policy ui_preference_owner on config.ui_preference for all
  using (
    tenant_id = current_setting('app.tenant_id', true)
    and user_id = current_setting('app.actor_id', true)
  )
  with check (
    tenant_id = current_setting('app.tenant_id', true)
    and user_id = current_setting('app.actor_id', true)
  );
-- The erasure path: a person's rows, once their `setting_erasure` row exists in the same tenant. A
-- DELETE with a WHERE clause must also see the rows, hence the matching read policy.
create policy ui_preference_erase on config.ui_preference for delete
  using (
    tenant_id = current_setting('app.tenant_id', true)
    and exists (
      select 1 from config.setting_erasure e
       where e.tenant_id = ui_preference.tenant_id and e.user_id = ui_preference.user_id
    )
  );
create policy ui_preference_erase_read on config.ui_preference for select
  using (
    tenant_id = current_setting('app.tenant_id', true)
    and exists (
      select 1 from config.setting_erasure e
       where e.tenant_id = ui_preference.tenant_id and e.user_id = ui_preference.user_id
    )
  );
grant select, insert, update, delete on config.ui_preference to app_rw;
grant select on config.ui_preference to app_ro;

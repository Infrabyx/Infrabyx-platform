// The row of a flag in config.flag_value. Not exported by the package.
import type { FlagValue } from "@infrabyx/contracts/ports";
import type { Queryable } from "./providers.js";

export async function upsertFlag(
  db: Queryable,
  key: string,
  value: FlagValue,
  actor: string,
): Promise<void> {
  await db.query(
    `insert into config.flag_value (flag_key, value, updated_by) values ($1, $2::jsonb, $3)
     on conflict (flag_key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), actor],
  );
}

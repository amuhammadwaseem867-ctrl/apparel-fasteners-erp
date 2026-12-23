/*
 * Applies the pending app migrations the way `prisma db migrate` (and so
 * `npm run go-live`) does, for when it cannot be run from the owner's PC
 * (D-091): in one transaction under Prisma's marker lock, each operation's
 * prechecks, its SQL and its postchecks from the migration's ops.json; then
 * the destination contract and a ledger row, and the marker moved from the
 * migration's "from" hash to its "to" hash only if it still reads "from".
 * Anything unexpected rolls the whole transaction back: nothing half-done.
 * Afterwards `prisma db migrate` / go-live sees these migrations as applied.
 * D-098 brings it back for the FIFO price column (stock_movement_unit_cost),
 * and in the same transaction gives the stock already in (the 30-11-2026
 * stock report) its price: each line that brought stock in keeps the
 * item's rate of today, so FIFO starts from the report's rates.
 */

import type { Client } from "pg";

import unitCostMigration from "../../migrations/app/20261222T1520_stock_movement_unit_cost/migration.json" with { type: "json" };
import unitCostOps from "../../migrations/app/20261222T1520_stock_movement_unit_cost/ops.json" with { type: "json" };
import unitCostContract from "../../migrations/snapshots/2d8161700a3fae7c13e31c9bbc7e6871c714f7c75c3e510eff4a4ffc5f99f39e/contract.json" with { type: "json" };

type Step = { description?: string; sql: string; params?: unknown[] };
type Operation = { id: string; label: string; precheck?: Step[]; execute?: Step[]; postcheck?: Step[] };
type Migration = { name: string; from: string; to: string; migrationHash: string; ops: Operation[]; contract: { profileHash?: string } & Record<string, unknown> };

const SPACE = "app";
const MARKER_LOCK_KEY = "prisma_8.contract.marker";

/* The migrations this route knows, in order. */
export const MIGRATIONS: Migration[] = [
  { name: "20261222T1520_stock_movement_unit_cost", ...unitCostMigration, ops: unitCostOps as Operation[], contract: unitCostContract as Migration["contract"] },
];

async function check(client: Client, step: Step, what: string) {
  const result = await client.query(step.sql, (step.params ?? []) as unknown[]);
  if (result.rows[0]?.result !== true) throw new Error(`${what} failed: ${step.description ?? step.sql}`);
}

export async function applyPendingMigrations(client: Client, options: { dryRun?: boolean } = {}) {
  await client.query("BEGIN");
  try {
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [MARKER_LOCK_KEY]);
    const marker = await client.query("select core_hash from prisma_contract.marker where space = $1", [SPACE]);
    let current: string | undefined = marker.rows[0]?.core_hash;
    if (!current) throw new Error("No Prisma marker for this database; run go-live from a PC instead.");
    const last = MIGRATIONS.at(-1)!;
    const start = MIGRATIONS.findIndex((migration) => migration.from === current);
    if (current === last.to) {
      await client.query("ROLLBACK");
      return { applied: [], marker: current, message: "Already up to date: nothing to apply." };
    }
    if (start < 0) throw new Error(`The database is at ${current.slice(0, 12)}…, which is not where these migrations start; run go-live from a PC instead.`);
    const applied: { name: string; operations: number }[] = [];
    for (const migration of MIGRATIONS.slice(start)) {
      if (migration.from !== current) throw new Error(`${migration.name} starts at ${migration.from.slice(0, 12)}…, the database is at ${current.slice(0, 12)}….`);
      for (const op of migration.ops) {
        for (const step of op.precheck ?? []) await check(client, step, `${op.label}: precheck`);
        if (options.dryRun) continue;
        for (const step of op.execute ?? []) await client.query(step.sql, (step.params ?? []) as unknown[]);
        for (const step of op.postcheck ?? []) await check(client, step, `${op.label}: postcheck`);
      }
      if (!options.dryRun) {
        await client.query("insert into prisma_contract.contract (core_hash, contract_json) values ($1, $2::jsonb) on conflict (core_hash) do nothing",
          [migration.to, JSON.stringify(migration.contract)]);
        await client.query(`insert into prisma_contract.ledger (space, migration_name, migration_hash, origin_core_hash, destination_core_hash, operations)
          values ($1, $2, $3, $4, $5, $6::jsonb)`, [SPACE, migration.name, migration.migrationHash, migration.from, migration.to, JSON.stringify(migration.ops)]);
        const moved = await client.query(`update prisma_contract.marker set core_hash = $1, profile_hash = coalesce($2, profile_hash), updated_at = now()
          where space = $3 and core_hash = $4 returning space`, [migration.to, migration.contract.profileHash ?? null, SPACE, migration.from]);
        if (moved.rowCount !== 1) throw new Error(`The marker moved while ${migration.name} was applied; nothing was changed.`);
      }
      applied.push({ name: migration.name, operations: migration.ops.length });
      current = migration.to;
    }
    // FIFO (D-098): stock already in keeps the item's rate of today as its price.
    const backfill = options.dryRun
      ? await client.query(`select count(*)::int as n from erp_stock_movements m join erp_products p on p.id = m."productId"
          where m.bucket = 'ON_HAND' and m."quantityDelta" > 0 and p."unitPrice" > 0`)
      : await client.query(`with priced as (
            update erp_stock_movements m set "unitCost" = p."unitPrice" from erp_products p
            where p.id = m."productId" and m.bucket = 'ON_HAND' and m."quantityDelta" > 0 and m."unitCost" is null and p."unitPrice" > 0
            returning 1
          ) select count(*)::int as n from priced`);
    const priced = backfill.rows[0].n as number;
    if (options.dryRun) {
      await client.query("ROLLBACK");
      return { applied: [], wouldApply: applied, wouldPrice: priced, marker: marker.rows[0].core_hash, message: "Dry run: prechecks passed, nothing was changed." };
    }
    await client.query("COMMIT");
    return { applied, priced, marker: current, message: "Applied." };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

/*
 * Applies the pending app migrations the way `prisma db migrate` (and so
 * `npm run go-live`) does, for when it cannot be run from the owner's PC
 * (D-091): in one transaction under Prisma's marker lock, each operation's
 * prechecks, its SQL and its postchecks from the migration's ops.json; then
 * the destination contract and a ledger row, and the marker moved from the
 * migration's "from" hash to its "to" hash only if it still reads "from".
 * Anything unexpected rolls the whole transaction back: nothing half-done.
 * Afterwards `prisma db migrate` / go-live sees these migrations as applied.
 */

import type { Client } from "pg";

import mouldingMigration from "../../migrations/app/20261216T1248_injection_moulding/migration.json" with { type: "json" };
import mouldingOps from "../../migrations/app/20261216T1248_injection_moulding/ops.json" with { type: "json" };
import archiveMigration from "../../migrations/app/20261221T0702_invoice_archive/migration.json" with { type: "json" };
import archiveOps from "../../migrations/app/20261221T0702_invoice_archive/ops.json" with { type: "json" };
import mouldingContract from "../../migrations/snapshots/8781662b63735e667b96f022fd06c1dec53535a404235fa10ee7bc3b5306c58d/contract.json" with { type: "json" };
import archiveContract from "../../migrations/snapshots/26a7c6100a16079e7f537bb005d83d103039f62d95ba42985b29393818e9f004/contract.json" with { type: "json" };

type Step = { description?: string; sql: string; params?: unknown[] };
type Operation = { id: string; label: string; precheck?: Step[]; execute?: Step[]; postcheck?: Step[] };
type Migration = { name: string; from: string; to: string; migrationHash: string; ops: Operation[]; contract: { profileHash?: string } & Record<string, unknown> };

const SPACE = "app";
const MARKER_LOCK_KEY = "prisma_8.contract.marker";

/* The migrations this route knows, in order. */
export const MIGRATIONS: Migration[] = [
  { name: "20261216T1248_injection_moulding", ...mouldingMigration, ops: mouldingOps as Operation[], contract: mouldingContract as Migration["contract"] },
  { name: "20261221T0702_invoice_archive", ...archiveMigration, ops: archiveOps as Operation[], contract: archiveContract as Migration["contract"] },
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
    if (options.dryRun) {
      await client.query("ROLLBACK");
      return { applied: [], wouldApply: applied, marker: marker.rows[0].core_hash, message: "Dry run: prechecks passed, nothing was changed." };
    }
    await client.query("COMMIT");
    return { applied, marker: current, message: "Applied." };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

/*
 * Deletes ERP logins for good, from the owner's PC only (D-063: the ERP
 * itself never deletes users), safely:
 *   1. finds the users whose name or email contains --match (or whose
 *      email is in --emails), and lists them,
 *   2. takes a backup with pg_dump and proves it is readable,
 *   3. asks you to type DELETE,
 *   4. deletes them in ONE transaction (their roles and sessions go with
 *      them); refused if no active administrator would be left.
 * What they entered stays; the audit log keeps their past actions.
 *
 * Usage (DATABASE_URL, or neon_DATABASE_URL, in .env.local or .env):
 *   npm run db:delete-users -- --match="test"                    list, then asks you to type DELETE
 *   npm run db:delete-users -- --match="test" --confirm=DELETE   delete them
 *   npm run db:delete-users -- --emails=a@x.com,b@y.com --confirm=DELETE
 *   npm run db:delete-users -- --disabled --confirm=DELETE       every disabled user
 */

import { confirm } from "./confirm.mjs";
import "./load-env.mjs";
import { backupDatabase, pgTool, run, stop } from "./pg-tools.mjs";

const option = (name) => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const sql = (value) => `'${String(value).replace(/'/g, "''")}'`;

/* The WHERE clause for the users to delete: a name/email pattern or an exact email list. */
export function userFilter({ match, emails, disabled }) {
  if (disabled) return `u.status = 'DISABLED'`;
  if (emails) {
    const list = emails.split(",").map((email) => email.trim().toLowerCase()).filter(Boolean);
    if (!list.length) throw new Error("--emails is empty.");
    return `lower(u.email) in (${list.map(sql).join(", ")})`;
  }
  const text = String(match ?? "").trim();
  if (text.length < 3) throw new Error('Give --disabled, --match with at least 3 letters (e.g. --match="test"), or --emails=...');
  const pattern = sql(`%${text.toLowerCase()}%`);
  return `(lower(u.name) like ${pattern} or lower(u.email) like ${pattern})`;
}

async function main() {
  const url = process.env.neon_DATABASE_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!url) stop("DATABASE_URL is not set. Put it in .env.local (or .env).");
  let where;
  try {
    where = userFilter({ match: option("match"), emails: option("emails"), disabled: process.argv.includes("--disabled") });
  } catch (error) {
    stop(error.message);
  }
  let host = "?";
  let database = "?";
  try {
    const parsed = new URL(url);
    host = parsed.hostname;
    database = parsed.pathname.replace(/^\//, "");
  } catch {
    stop("DATABASE_URL is not a valid connection string.");
  }
  console.log(`Target database: ${database} on ${host}`);
  const psql = pgTool("psql");

  const found = run("Finding the users", psql, ["--no-psqlrc", "-At", "-F", " | ", "-v", "ON_ERROR_STOP=1", "-c",
    `select u."employeeCode", u.name, u.email, u.status, coalesce(string_agg(r.code, ',' order by r.code), 'no role')
     from erp_users u left join erp_user_roles ur on ur."userId" = u.id left join erp_roles r on r.id = ur."roleId"
     where ${where} group by u.id order by u.name`, url], { capture: true, quiet: true }).split("\n").filter(Boolean);
  if (!found.length) stop("No user matches. Nothing was changed.");
  console.log(`\n${found.length} user(s) found:`);
  for (const line of found) console.log(`  ${line}`);
  if (!option("confirm") && !process.stdin.isTTY) {
    stop(`Nothing was deleted. Check the list, then run again with --confirm=DELETE.`);
  }

  const backup = backupDatabase(url, database, option("backup"));
  const decision = await confirm(`Delete these ${found.length} user(s) from "${database}" for good? This cannot be undone except from ${backup}.`, "DELETE");
  if (decision === "no-input") stop("No keyboard input reached the script. Run it again with --confirm=DELETE after checking the list.");
  if (decision !== "confirmed") stop("Not confirmed. Nothing was deleted.");

  run("Deleting (one transaction)", psql, ["--no-psqlrc", "-q", "-v", "ON_ERROR_STOP=1", "--single-transaction",
    "-c", `delete from erp_users u where ${where}`,
    "-c", `do $$ begin
      if not exists (
        select 1 from erp_users u join erp_user_roles ur on ur."userId" = u.id join erp_roles r on r.id = ur."roleId"
        where r.code in ('SUPER_ADMIN', 'ADMIN') and r.status = 'ACTIVE' and u.status = 'ACTIVE'
      ) then raise exception 'No active administrator would be left: nothing was deleted.'; end if;
    end $$`,
    "-c", `insert into erp_audit_logs (id, "actorId", action, "entityType", metadata, "createdAt")
      values (gen_random_uuid(), null, 'USERS_DELETED_FROM_PC', 'User', ${sql(JSON.stringify({ count: found.length }))}, now())`,
    url]);
  console.log(`\n✔ Deleted ${found.length} user(s). Keep ${backup} until you have checked the app.`);
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("delete-users.mjs")) {
  await main();
  process.exit(0);
}

/**
 * Adds what `drizzle-kit push` leaves out (column defaults and NOT NULL, CHECKs,
 * foreign keys, unique and partial indexes, functions and triggers) to a LOCAL
 * database, from ./schema-constraints.json. See ./README.md.
 *
 *   npx tsx scripts/integration/_harness/apply-constraints.ts postgres://postgres@localhost:54329/<db>
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import postgres from "postgres";

type Snapshot = {
  columns: [string, string, boolean, string | null][];
  functions: string[];
  indexes: [string, string, string][];
  constraints: [string, string, "u" | "c" | "f", string][];
  triggers: [string, string, string][];
};

async function main() {
  const url = process.argv[2] ?? process.env.DATABASE_URL;
  if (!url) throw new Error("usage: apply-constraints.ts <database url>");
  const parsed = new URL(url);
  // Query parameters can override the host the driver connects to, so none are accepted.
  if (parsed.host !== "localhost:54329" || parsed.search) {
    throw new Error("refusing: only localhost:54329 (a throwaway test database) is allowed");
  }

  const snapshot = JSON.parse(
    readFileSync(path.join(__dirname, "schema-constraints.json"), "utf8"),
  ) as Snapshot;
  const sql = postgres(url, { max: 1, onnotice() {} });

  const tables = new Set(
    (await sql`select table_name t from information_schema.tables where table_schema = 'public'`).map((row) => row.t),
  );
  // Tables that only hand-written SQL creates are not in a pushed database.
  const absent = new Set<string>();
  const skip = (table: string) => !tables.has(table) && absent.add(table).size > 0;

  let applied = 0;
  const failures: string[] = [];
  const run = async (label: string, statement: string) => {
    try {
      await sql.unsafe(statement);
      applied++;
    } catch (error) {
      const message = (error as Error).message;
      if (!/already exists|multiple primary/.test(message)) {
        failures.push(`${label}: ${message}`);
      }
    }
  };

  await run("extension", "create extension if not exists btree_gist");

  const present = new Map(
    (
      await sql`select table_name t, column_name n, is_nullable u, column_default f
                from information_schema.columns where table_schema = 'public'`
    ).map((row) => [`${row.t}.${row.n}`, row]),
  );
  for (const [table, column, notNull, fallback] of snapshot.columns) {
    if (skip(table)) continue;
    const have = present.get(`${table}.${column}`);
    if (!have) {
      failures.push(`missing column ${table}.${column}`);
      continue;
    }
    if (notNull && have.u === "YES") {
      await run(`${table}.${column}`, `alter table "${table}" alter "${column}" set not null`);
    }
    if (fallback && !have.f) {
      await run(`${table}.${column}`, `alter table "${table}" alter "${column}" set default ${fallback}`);
    }
  }

  for (const definition of snapshot.functions) await run("function", definition);
  const existing = new Set(
    (
      await sql`select conrelid::regclass::text t, pg_get_constraintdef(oid) d
                from pg_constraint where conrelid <> 0`
    ).map((row) => `${row.t} ${row.d}`),
  );
  const addConstraints = async (kind: "u" | "c" | "f") => {
    for (const [table, name, type, definition] of snapshot.constraints) {
      if (type !== kind || skip(table) || existing.has(`${table} ${definition}`)) continue;
      await run(name, `alter table "${table}" add constraint "${name}" ${definition}`);
    }
  };
  await addConstraints("u");
  for (const [table, name, definition] of snapshot.indexes) {
    if (!skip(table)) await run(name, definition);
  }
  await addConstraints("c");
  await addConstraints("f");
  for (const [table, name, definition] of snapshot.triggers) {
    if (!skip(table)) await run(name, definition);
  }

  await sql.end();
  console.log(`applied ${applied} statements, ${failures.length} failed`);
  if (absent.size) console.log(`skipped tables not in this database: ${[...absent].join(", ")}`);
  if (failures.length) {
    console.log(failures.join("\n"));
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exit(1);
});

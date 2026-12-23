/**
 * The app must not write values the production database refuses.
 *
 * Compares what `.insert(t).values()`, `.update(t).set()` and
 * `.onConflictDoUpdate({ set })` write as string literals against the CHECK
 * lists and NOT NULL columns in scripts/integration/_harness/schema-constraints.json.
 *
 * Not covered: values held in variables or built at run time, objects passed by
 * name or spread into values(), raw SQL, compound CHECKs, triggers, foreign keys.
 * The integration scripts on a constrained database cover those paths.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { getTableColumns, getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import ts from "typescript";

const ROOT = path.resolve(__dirname, "..");

type Snapshot = {
  columns: [string, string, boolean, string | null][];
  constraints: [string, string, "u" | "c" | "f", string][];
};

type Table = {
  name: string;
  columns: Map<string, { column: string; filledByDrizzle: boolean }>;
};

const snapshot = JSON.parse(
  readFileSync(path.join(ROOT, "scripts/integration/_harness/schema-constraints.json"), "utf8"),
) as Snapshot;

/** "table.column" -> the values its single-column CHECK lists allow. */
function allowedValues(): Map<string, Set<string>> {
  // `col = ANY (ARRAY[...])`, optionally `col IS NULL OR ...`, text or varchar form.
  const list =
    /^CHECK \(\((?:\((\w+) IS NULL\) OR \()?\(?(\w+)\)?(?:::text)? = ANY \(\(?ARRAY\[(.*?)\]\)?(?:::text\[\])?\)\)+$/;
  const allowed = new Map<string, Set<string>>();
  for (const [table, , type, definition] of snapshot.constraints) {
    if (type !== "c") continue;
    const match = list.exec(definition);
    if (!match || (match[1] && match[1] !== match[2])) continue;
    const values = new Set([...match[3].matchAll(/'((?:[^']|'')*)'::/g)].map((m) => m[1]));
    const key = `${table}.${match[2]}`;
    const previous = allowed.get(key);
    allowed.set(key, previous ? new Set([...values].filter((v) => previous.has(v))) : values);
  }
  return allowed;
}

const allowed = allowedValues();
const required = new Map<string, string[]>();
for (const [table, column, notNull, fallback] of snapshot.columns) {
  if (notNull && fallback === null) required.set(table, [...(required.get(table) ?? []), column]);
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts") ? [full] : [];
  });
}

/** Drizzle export name -> SQL table and columns. */
async function loadTables(): Promise<Map<string, Table>> {
  const tables = new Map<string, Table>();
  for (const file of sourceFiles(path.join(ROOT, "src/lib/db/schema"))) {
    const exports = (await import(file)) as Record<string, unknown>;
    for (const [exportName, value] of Object.entries(exports)) {
      if (!is(value, PgTable)) continue;
      const columns = new Map(
        Object.entries(getTableColumns(value)).map(([property, column]) => [
          property,
          { column: column.name, filledByDrizzle: Boolean(column.defaultFn || column.onUpdateFn) },
        ]),
      );
      tables.set(exportName, { name: getTableName(value), columns });
    }
  }
  return tables;
}

/** The string literals an expression can evaluate to (`null` for a literal null). */
function literals(node: ts.Expression): (string | null)[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (node.kind === ts.SyntaxKind.NullKeyword) return [null];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
    return literals(node.expression);
  }
  if (ts.isConditionalExpression(node)) return [...literals(node.whenTrue), ...literals(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const kind = node.operatorToken.kind;
    if (kind === ts.SyntaxKind.QuestionQuestionToken || kind === ts.SyntaxKind.BarBarToken) {
      // A null on the left is replaced by the right-hand side.
      return [...literals(node.left).filter((v) => v !== null), ...literals(node.right)];
    }
  }
  return [];
}

/** Object literals written by a values() argument: a literal, an array, or `.map(x => ({...}))`. */
function rows(node: ts.Expression): ts.ObjectLiteralExpression[] {
  if (ts.isObjectLiteralExpression(node)) return [node];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return rows(node.expression);
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((e) => rows(e));
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "map") {
    const callback = node.arguments[0];
    if (callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
      if (!ts.isBlock(callback.body)) return rows(callback.body);
      return callback.body.statements.flatMap((s) =>
        ts.isReturnStatement(s) && s.expression ? rows(s.expression) : [],
      );
    }
  }
  return [];
}

/** The `insert(t)` / `update(t)` call a method chain starts from. */
function writeTarget(chain: ts.Expression): { kind: "insert" | "update"; table: ts.Expression } | null {
  let node: ts.Expression = chain;
  while (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
    const name = node.expression.name.text;
    if ((name === "insert" || name === "update") && node.arguments.length === 1) {
      return { kind: name, table: node.arguments[0] };
    }
    node = node.expression.expression;
  }
  return null;
}

function scan(fileName: string, source: string, tables: Map<string, Table>) {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const aliases = new Map<string, string>();
  for (const statement of file.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if (element.propertyName) aliases.set(element.name.text, element.propertyName.text);
      }
    }
  }
  const problems: string[] = [];
  let checked = 0;

  const check = (table: Table, object: ts.ObjectLiteralExpression, isInsert: boolean) => {
    const present = new Set<string>();
    let complete = true;
    for (const property of object.properties) {
      if (ts.isSpreadAssignment(property)) {
        complete = false;
        continue;
      }
      const key = property.name && (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) ? property.name.text : null;
      if (!key) {
        complete = false;
        continue;
      }
      present.add(key);
      const column = table.columns.get(key);
      if (!column || !ts.isPropertyAssignment(property)) continue;
      const at = () => `${fileName}:${file.getLineAndCharacterOfPosition(property.getStart()).line + 1}`;
      const list = allowed.get(`${table.name}.${column.column}`);
      for (const value of literals(property.initializer)) {
        if (value === null) {
          if (required.get(table.name)?.includes(column.column)) {
            problems.push(`${at()} ${table.name}.${column.column} is NOT NULL, written as null`);
          }
        } else if (list) {
          checked++;
          if (!list.has(value)) {
            problems.push(`${at()} ${table.name}.${column.column} = '${value}' (allowed: ${[...list].join(", ")})`);
          }
        }
      }
    }
    if (!isInsert || !complete) return;
    for (const [property, column] of table.columns) {
      if (present.has(property) || column.filledByDrizzle) continue;
      if (required.get(table.name)?.includes(column.column)) {
        const line = file.getLineAndCharacterOfPosition(object.getStart()).line + 1;
        problems.push(`${fileName}:${line} ${table.name}.${column.column} is NOT NULL without a default, not written`);
      }
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.arguments[0]) {
      const method = node.expression.name.text;
      if (method === "values" || method === "set" || method === "onConflictDoUpdate") {
        const target = writeTarget(node.expression.expression);
        const ref = target?.table;
        const name = ref
          ? ts.isIdentifier(ref)
            ? (aliases.get(ref.text) ?? ref.text)
            : ts.isPropertyAccessExpression(ref)
              ? ref.name.text
              : null
          : null;
        const table = name ? tables.get(name) : undefined;
        if (target && table) {
          const argument = node.arguments[0];
          if (method === "values" && target.kind === "insert") {
            for (const row of rows(argument)) check(table, row, true);
          } else if (method === "set" && target.kind === "update") {
            for (const row of rows(argument)) check(table, row, false);
          } else if (method === "onConflictDoUpdate" && ts.isObjectLiteralExpression(argument)) {
            for (const p of argument.properties) {
              if (ts.isPropertyAssignment(p) && p.name.getText() === "set") {
                for (const row of rows(p.initializer)) check(table, row, false);
              }
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { problems, checked };
}

test("the scan sees a refused value, a missing NOT NULL column and a clean write", async () => {
  const tables = await loadTables();
  const bad = scan(
    "example.ts",
    `db.insert(aiAssistantRuns).values({ assistantKey: "k", status: ok ? "succeeded" : "completed" });
     db.update(s.aiAssistantRuns).set({ runType: "draft" });`,
    tables,
  );
  assert.equal(bad.problems.filter((p) => p.includes("'completed'")).length, 1);
  assert.equal(bad.problems.filter((p) => p.includes("'draft'")).length, 1);
  assert.ok(scan("example.ts", `db.insert(organizations).values({ name: "n" });`, tables).problems.some((p) => p.includes("not written")));
  assert.deepEqual(scan("example.ts", `db.update(aiAssistantRuns).set({ status: "succeeded" });`, tables).problems, []);
});

test("app code writes only values the database accepts", async () => {
  const tables = await loadTables();
  const problems: string[] = [];
  let checked = 0;
  for (const file of sourceFiles(path.join(ROOT, "src"))) {
    const result = scan(path.relative(ROOT, file), readFileSync(file, "utf8"), tables);
    problems.push(...result.problems);
    checked += result.checked;
  }
  // Guards against the scan silently matching nothing after a refactor.
  assert.ok(checked > 300, `only ${checked} literals compared`);
  assert.deepEqual(problems, []);
});

test("every default job has a type the database accepts", async () => {
  const { DEFAULT_JOB_DEFINITIONS } = await import("../src/features/jobs/definitions");
  const allowed = allowedValues().get("job_definitions.job_type");
  assert.ok(allowed && allowed.size > 0);
  assert.deepEqual(DEFAULT_JOB_DEFINITIONS.map((d) => d.jobType).filter((t) => !allowed.has(t)), []);
});

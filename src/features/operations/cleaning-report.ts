import "server-only";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { recordAuditEvent } from "@/features/audit/services";
import { createSignedDownloadUrl, readStoredFile } from "@/features/attachments/storage";
import { mimeToMediaType } from "@/features/ai-agents/front-office/id-ocr";
import { aiReady, mayHoldSecret } from "@/features/inbox/translate";
import { aiExecute, type AiExecuteInput } from "@/lib/ai/execute";
import { getDb, requireDb, rowsOf } from "@/lib/db/client";
import { isUniqueViolation } from "@/lib/db/errors";
import { cleaningNotes, cleaningPhotoChecks } from "@/lib/db/schema/cleaning";
import { operationTasks } from "@/lib/db/schema/operations";
import { tellManagers } from "./cleaning-plan";
import { FOLLOW_UPS, NOTE_SYSTEM, parseNote, parsePhoto, PHOTO_SYSTEM, stepsOf, type FollowUp, type Steps } from "./cleaning-report-pure";
import { buildTaskCode } from "./codes";
import { nextDailyCounter } from "./services";

/** What cleaners send from the villa: notes, problems and photos. The AI reads them, people decide. */

type Ask = (input: AiExecuteInput) => Promise<string | null>;
const askAi: Ask = async (input) => {
  const r = await aiExecute(input);
  return r.ok ? r.response.content : null;
};

const TRIES = 3;
/** A photo larger than this is not read: the phone sends far smaller ones. */
const MAX_PHOTO_BYTES = 6 * 1024 * 1024;

// ---- Notes ---------------------------------------------------------------------------------

interface NoteRow {
  id: string;
  kind: "note" | "problem";
  body: string;
  attempts: number;
  task_id: string;
  villa_id: string | null;
  project_id: string | null;
  villa: string | null;
  author: string | null;
}

/** Reads a note once: its English, the tasks it asks for, and a word to the managers. */
export async function readNote(organizationId: string, noteId: string, ask: Ask = askAi, ready: boolean = aiReady()): Promise<void> {
  const db = getDb();
  if (!db) return;
  // Taken by one reader at a time; a reader that died is replaced after a few minutes.
  const [note] = rowsOf<NoteRow>(
    await db.execute(sql`
      WITH n AS (
        UPDATE cleaning_notes SET attempts = attempts + 1
         WHERE id = ${noteId}::uuid AND organization_id = ${organizationId}::uuid AND read_at IS NULL AND attempts < ${TRIES}
        RETURNING *)
      SELECT n.id::text, n.kind, n.body, n.attempts, n.task_id::text, o.villa_id::text, o.project_id::text, v.unit_code AS villa, u.full_name AS author
        FROM n JOIN operation_tasks o ON o.id = n.task_id LEFT JOIN villas v ON v.id = o.villa_id LEFT JOIN app_users u ON u.id = n.author_id`),
  );
  if (!note) return;
  const mayAsk = ready && !mayHoldSecret(note.body, "us", []);
  let read: ReturnType<typeof parseNote> = null;
  if (mayAsk) {
    const answer = await ask({
      organizationId,
      assistantKey: "cleaning_notes",
      runType: "scheduled",
      inputSummary: "A cleaner's note",
      messages: [
        { role: "system", content: NOTE_SYSTEM },
        { role: "user", content: `Villa ${note.villa ?? "unknown"}. The cleaner's message:\n"""${note.body}"""` },
      ],
      responseFormat: "json",
      maxTokens: 700,
      temperature: 0,
      timeoutMs: 20_000,
    }).catch(() => null);
    read = answer ? parseNote(answer) : null;
    // Tried again by the next run; after the last try the managers get the words as they are.
    if (!read && note.attempts < TRIES) return;
  }
  const claimed = await db
    .update(cleaningNotes)
    .set({ readAt: new Date(), bodyEn: read && read.english !== note.body ? read.english : null })
    .where(and(eq(cleaningNotes.id, noteId), eq(cleaningNotes.organizationId, organizationId), isNull(cleaningNotes.readAt)))
    .returning({ id: cleaningNotes.id });
  if (claimed.length === 0) return;
  const problems = read?.problems ?? [];
  await makeFollowUps(organizationId, note, problems);
  if (problems.length > 0 || !read) {
    await tellManagers({
      organizationId,
      taskId: note.task_id,
      key: `note:${note.id}`,
      title: `${note.villa ?? "Villa"}: ${problems.length > 0 ? problems.map((p) => p.title).join(", ") : "a note from the cleaner"}`,
      body: `${note.author ?? "The cleaner"}. ${read?.english ?? note.body}`,
    });
  }
}

/** Tasks for the people who can solve it, tied to the note they came from. */
export async function makeFollowUps(
  organizationId: string,
  note: Pick<NoteRow, "id" | "body" | "villa_id" | "project_id" | "author">,
  problems: FollowUp[],
): Promise<string[]> {
  const db = requireDb();
  const made: string[] = [];
  for (const p of problems) {
    // The code is counted, so two tasks at the same moment can pick the same one.
    for (let n = 0; ; n++) {
      try {
        const [row] = await db
          .insert(operationTasks)
          .values({
            organizationId,
            taskCode: buildTaskCode((await nextDailyCounter("OPS")) + n),
            title: p.title,
            description: `${note.author ?? "The cleaner"} wrote: “${note.body}”`,
            category: FOLLOW_UPS[p.kind].category,
            priority: p.urgent ? "urgent" : "normal",
            source: "system",
            villaId: note.villa_id,
            projectId: note.project_id,
          })
          .returning({ id: operationTasks.id });
        made.push(row.id);
        await recordAuditEvent({ organizationId, actorUserId: null, action: "operations.task.create", entityType: "operation_task", entityId: row.id, after: { from: "cleaning_note", noteId: note.id, kind: p.kind } });
        break;
      } catch (e) {
        if (n >= 4 || !isUniqueViolation(e)) throw e;
      }
    }
  }
  if (made.length > 0) {
    await db
      .update(cleaningNotes)
      .set({ madeTaskIds: sql`${cleaningNotes.madeTaskIds} || ${sql`ARRAY[${sql.join(made.map((id) => sql`${id}::uuid`), sql`, `)}]`}` })
      .where(and(eq(cleaningNotes.id, note.id), eq(cleaningNotes.organizationId, organizationId)));
  }
  return made;
}

// ---- Photos --------------------------------------------------------------------------------

type ReadFile = (path: string) => Promise<Uint8Array | null>;

/** Looks at one photo of a cleaning. It never finishes, approves or sends back a task. */
export async function checkPhoto(organizationId: string, attachmentId: string, ask: Ask = askAi, read: ReadFile = readStoredFile, ready: boolean = aiReady()): Promise<void> {
  const db = getDb();
  if (!db || !ready) return;
  const [photo] = rowsOf<{ task_id: string; path: string; mime: string; label: string | null; section: string | null; villa: string | null; attempts: number }>(
    await db.execute(sql`
      WITH p AS (
        SELECT a.id, a.storage_path, a.mime_type, i.label, i.section, o.id AS task_id, o.villa_id
          FROM task_attachments a
          LEFT JOIN task_checklist_items i ON i.id = a.checklist_item_id
          LEFT JOIN task_checklists c ON c.id = i.checklist_id
          JOIN operation_tasks o ON o.id = coalesce(a.task_id, c.task_id)
         WHERE a.id = ${attachmentId}::uuid AND a.upload_status = 'uploaded' AND a.storage_path IS NOT NULL
           AND o.organization_id = ${organizationId}::uuid AND o.category = 'housekeeping'),
      k AS (
        INSERT INTO cleaning_photo_checks (attachment_id, organization_id, task_id, attempts)
        SELECT id, ${organizationId}::uuid, task_id, 1 FROM p
        ON CONFLICT (attachment_id) DO UPDATE SET attempts = cleaning_photo_checks.attempts + 1
          WHERE cleaning_photo_checks.verdict IS NULL AND cleaning_photo_checks.attempts < ${TRIES}
        RETURNING attempts)
      SELECT p.task_id::text, p.storage_path AS path, p.mime_type AS mime, p.label, p.section, v.unit_code AS villa, k.attempts
        FROM k CROSS JOIN p LEFT JOIN villas v ON v.id = p.villa_id`),
  );
  const mediaType = photo && mimeToMediaType(photo.mime ?? "");
  if (!photo || !mediaType) return;
  const bytes = await read(photo.path);
  if (!bytes || bytes.byteLength > MAX_PHOTO_BYTES) return;
  const answer = await ask({
    organizationId,
    assistantKey: "cleaning_photo_check",
    runType: "scheduled",
    inputSummary: "A photo of a cleaned villa",
    messages: [
      { role: "system", content: PHOTO_SYSTEM },
      {
        role: "user",
        content: photo.label ? `The photo should show: ${photo.section ? `${photo.section}, ` : ""}${photo.label}.` : "The cleaner sent this photo without a line of the list. Say what needs attention, if anything.",
        images: [{ base64: Buffer.from(bytes).toString("base64"), mediaType }],
      },
    ],
    responseFormat: "json",
    maxTokens: 300,
    temperature: 0,
    timeoutMs: 40_000,
  }).catch(() => null);
  const seen = answer ? parsePhoto(answer) : null;
  if (!seen) return;
  await db
    .update(cleaningPhotoChecks)
    .set({ verdict: seen.verdict, damage: seen.damage, finding: seen.english, findingId: seen.indonesian, checkedAt: new Date() })
    .where(and(eq(cleaningPhotoChecks.attachmentId, attachmentId), eq(cleaningPhotoChecks.organizationId, organizationId)));
  if (seen.damage) {
    await tellManagers({
      organizationId,
      taskId: photo.task_id,
      key: `photo:${attachmentId}`,
      title: `${photo.villa ?? "Villa"}: the photo may show damage`,
      body: `${seen.english} Look at the photo to be sure.`,
    });
  }
}

/** Photos and notes nobody read yet, for example because the AI did not answer. */
export async function catchUpReports(organizationId: string): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  const notes = rowsOf<{ id: string }>(
    await db.execute(sql`
      SELECT id::text FROM cleaning_notes
       WHERE organization_id = ${organizationId}::uuid AND read_at IS NULL AND attempts < ${TRIES} AND created_at BETWEEN now() - interval '2 days' AND now() - interval '2 minutes'
       ORDER BY created_at LIMIT 20`),
  );
  for (const n of notes) await readNote(organizationId, n.id);
  if (!aiReady()) return notes.length;
  const photos = rowsOf<{ id: string }>(
    await db.execute(sql`
      SELECT a.id::text FROM task_attachments a
        LEFT JOIN task_checklist_items i ON i.id = a.checklist_item_id
        LEFT JOIN task_checklists c ON c.id = i.checklist_id
        JOIN operation_tasks o ON o.id = coalesce(a.task_id, c.task_id) AND o.organization_id = ${organizationId}::uuid AND o.category = 'housekeeping'
        LEFT JOIN cleaning_photo_checks k ON k.attachment_id = a.id
       WHERE a.upload_status = 'uploaded' AND a.mime_type LIKE 'image/%' AND a.created_at BETWEEN now() - interval '1 day' AND now() - interval '2 minutes'
         AND (k.attachment_id IS NULL OR (k.verdict IS NULL AND k.attempts < ${TRIES}))
       ORDER BY a.created_at LIMIT 12`),
  );
  for (let i = 0; i < photos.length; i += 4) await Promise.all(photos.slice(i, i + 4).map((p) => checkPhoto(organizationId, p.id)));
  return notes.length + photos.length;
}

// ---- For the screens -----------------------------------------------------------------------

export interface PhotoSeen {
  id: string;
  url: string | null;
  itemId: string | null;
  label: string | null;
  verdict: "ok" | "look" | "unclear" | null;
  damage: boolean;
  finding: string | null;
  findingId: string | null;
}
export interface NoteSeen {
  id: string;
  kind: "note" | "problem";
  author: string | null;
  body: string;
  bodyEn: string | null;
  byVoice: boolean;
  at: Date;
  tasks: Array<{ id: string; title: string; status: string }>;
}
export interface CleaningReport {
  steps: Steps;
  acceptedAt: Date | null;
  onWayAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  photos: PhotoSeen[];
  notes: NoteSeen[];
}

const at = (v: string | Date | null) => (v ? new Date(v) : null);

/** Everything the cleaners sent about these tasks. Links to the photos only when asked for. */
export async function loadCleaningReports(organizationId: string, taskIds: string[], opts: { links: boolean; now?: Date }): Promise<Record<string, CleaningReport>> {
  const db = getDb();
  if (!db || taskIds.length === 0) return {};
  const ids = sql.join(taskIds.map((id) => sql`${id}::uuid`), sql`, `);
  const [tasks, photos, notes] = await Promise.all([
    db.execute(sql`
      SELECT o.id::text, o.status, o.assigned_to IS NOT NULL AS assigned, o.started_at, o.due_at, o.estimated_minutes AS minutes, g.accepted_at, g.on_way_at,
             coalesce(o.completed_at, (SELECT max(c.completed_at) FROM task_checklists c WHERE c.task_id = o.id)) AS finished_at
        FROM operation_tasks o LEFT JOIN cleaning_progress g ON g.task_id = o.id AND g.user_id = o.assigned_to
       WHERE o.organization_id = ${organizationId}::uuid AND o.id IN (${ids})`),
    db.execute(sql`
      SELECT a.id::text, o.id::text AS task_id, a.storage_path AS path, a.checklist_item_id::text AS item_id, i.label, k.verdict, coalesce(k.damage, false) AS damage, k.finding, k.finding_id
        FROM task_attachments a
        LEFT JOIN task_checklist_items i ON i.id = a.checklist_item_id
        LEFT JOIN task_checklists c ON c.id = i.checklist_id
        JOIN operation_tasks o ON o.id = coalesce(a.task_id, c.task_id) AND o.organization_id = ${organizationId}::uuid AND o.id IN (${ids})
        LEFT JOIN cleaning_photo_checks k ON k.attachment_id = a.id
       WHERE a.upload_status = 'uploaded' AND a.mime_type LIKE 'image/%'
       ORDER BY a.created_at`),
    db.execute(sql`
      SELECT n.id::text, n.task_id::text, n.kind, u.full_name AS author, n.body, n.body_en, n.by_voice, n.created_at,
             coalesce((SELECT json_agg(json_build_object('id', t.id, 'title', t.title, 'status', t.status) ORDER BY t.created_at) FROM operation_tasks t
                        WHERE t.id = ANY (n.made_task_ids) AND t.organization_id = n.organization_id), '[]'::json) AS tasks
        FROM cleaning_notes n LEFT JOIN app_users u ON u.id = n.author_id
       WHERE n.organization_id = ${organizationId}::uuid AND n.task_id IN (${ids})
       ORDER BY n.created_at DESC`),
  ]);
  const now = opts.now ?? new Date();
  const out: Record<string, CleaningReport> = {};
  type T = { id: string; status: string; assigned: boolean; started_at: string | null; due_at: string | null; minutes: number | null; accepted_at: string | null; on_way_at: string | null; finished_at: string | null };
  for (const t of rowsOf<T>(tasks)) {
    const times = { acceptedAt: at(t.accepted_at), onWayAt: at(t.on_way_at), startedAt: at(t.started_at), finishedAt: at(t.finished_at) };
    const due = at(t.due_at);
    out[t.id] = {
      ...times,
      steps: stepsOf({ status: t.status, assigned: t.assigned, ...times, start: due && t.minutes ? new Date(due.getTime() - t.minutes * 60_000) : due }, now),
      photos: [],
      notes: [],
    };
  }
  type P = { id: string; task_id: string; path: string; item_id: string | null; label: string | null; verdict: PhotoSeen["verdict"]; damage: boolean; finding: string | null; finding_id: string | null };
  const shots = rowsOf<P>(photos);
  const links = opts.links ? await Promise.all(shots.map((p) => createSignedDownloadUrl(p.path))) : [];
  shots.forEach((p, i) =>
    out[p.task_id]?.photos.push({ id: p.id, url: links[i]?.url ?? null, itemId: p.item_id, label: p.label, verdict: p.verdict, damage: p.damage, finding: p.finding, findingId: p.finding_id }),
  );
  type N = { id: string; task_id: string; kind: "note" | "problem"; author: string | null; body: string; body_en: string | null; by_voice: boolean; created_at: string; tasks: NoteSeen["tasks"] };
  for (const n of rowsOf<N>(notes)) {
    out[n.task_id]?.notes.push({ id: n.id, kind: n.kind, author: n.author, body: n.body, bodyEn: n.body_en, byVoice: n.by_voice, at: new Date(n.created_at), tasks: n.tasks });
  }
  return out;
}

/** The cleaning of each of these villas on a day, for the turnover board. */
export async function cleaningTaskOf(organizationId: string, villaIds: string[], day: string): Promise<Record<string, string>> {
  const db = getDb();
  if (!db || villaIds.length === 0) return {};
  const rows = await db
    .select({ id: operationTasks.id, villaId: operationTasks.villaId, source: operationTasks.source, status: operationTasks.status })
    .from(operationTasks)
    .where(and(eq(operationTasks.organizationId, organizationId), eq(operationTasks.category, "housekeeping"), eq(operationTasks.scheduledFor, day), inArray(operationTasks.villaId, villaIds)));
  const out: Record<string, string> = {};
  // The cleaning made from the booking is the one the board is about.
  for (const r of rows.filter((x) => x.status !== "cancelled").sort((a, b) => Number(a.source === "booking") - Number(b.source === "booking"))) out[r.villaId!] = r.id;
  return out;
}

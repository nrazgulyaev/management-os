"use client";

import { ActButton, FormButton, Row } from "@/components/finance/finance-form";
import { completeTask, createTask } from "@/features/crm-tasks/actions";

type Person = { id: string; name: string };

/** A reminder about an owner. The time is the time in Bali. */
export function NewTaskButton({ owners, assignableUsers }: { owners: Person[]; assignableUsers: Person[] }) {
  return (
    <FormButton
      label="New task"
      title="New task"
      submit="Add"
      initial={{ ownerId: "", title: "", body: "", dueAt: "", priority: "normal" as "low" | "normal" | "high", assignee: "" }}
      save={async (v) => {
        if (!v.ownerId) return { ok: false, error: "Choose the owner this task is about." };
        const res = await createTask({
          subjectType: "owner",
          subjectId: v.ownerId,
          title: v.title.trim(),
          body: v.body.trim() || null,
          dueAt: v.dueAt ? new Date(`${v.dueAt}:00+08:00`).toISOString() : null,
          priority: v.priority,
          assigneeUserId: v.assignee || null,
        });
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    >
      {(v, set) => (
        <>
          <Row label="What to do" wide>
            <input required maxLength={200} value={v.title} onChange={(e) => set({ title: e.target.value })} placeholder="Call back about the agreement" />
          </Row>
          <Row label="Owner" hint={owners.length === 0 ? "Add an owner first" : undefined}>
            <select required value={v.ownerId} onChange={(e) => set({ ownerId: e.target.value })}>
              <option value="">Choose</option>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </Row>
          <Row label="Who does it">
            <select value={v.assignee} onChange={(e) => set({ assignee: e.target.value })}>
              <option value="">Me</option>
              {assignableUsers.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          </Row>
          <Row label="By when" hint="Time in Bali">
            <input type="datetime-local" value={v.dueAt} onChange={(e) => set({ dueAt: e.target.value })} />
          </Row>
          <Row label="How urgent">
            <select value={v.priority} onChange={(e) => set({ priority: e.target.value as "low" | "normal" | "high" })}>
              <option value="low">Can wait</option>
              <option value="normal">Usual</option>
              <option value="high">Urgent</option>
            </select>
          </Row>
          <Row label="Details" wide>
            <textarea rows={3} value={v.body} onChange={(e) => set({ body: e.target.value })} />
          </Row>
        </>
      )}
    </FormButton>
  );
}

export function DoneButton({ id }: { id: string }) {
  return (
    <ActButton
      label="Done"
      act={async () => {
        const res = await completeTask({ id, done: true });
        return res.ok ? { ok: true } : { ok: false, error: res.error };
      }}
    />
  );
}

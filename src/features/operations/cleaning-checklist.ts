import "server-only";

import { and, asc, eq } from "drizzle-orm";
import type { DB } from "@/lib/db/client";
import { checklistTemplateItems, checklistTemplates, operationTasks, taskChecklistItems, taskChecklists } from "@/lib/db/schema/operations";
import { templateItemRequiresPhoto } from "./checklists";

/** The checklist every check-out cleaning gets. Managers edit it under Operations, Checklists. */

const KEY = "tpl_checkout_clean";

type Item = [section: string, label: string, type?: "photo_required"];
/** Used only where the catalogue has no check-out checklist yet. */
const ITEMS: Item[] = [
  ["Before you start", "Open the windows and look for things the guest left"],
  ["Before you start", "Look for damage. Something broken: report it before cleaning"],
  ["Bedrooms", "Strip the beds and put on fresh linen"],
  ["Bedrooms", "Empty the wardrobes, drawers and the safe"],
  ["Bedrooms", "Dust the surfaces, vacuum and mop the floor"],
  ["Bedrooms", "Photo of every made bed", "photo_required"],
  ["Bathrooms", "Clean the shower, toilet, sink and mirror"],
  ["Bathrooms", "Hang fresh towels for the number of guests"],
  ["Bathrooms", "Refill shampoo, soap and toilet paper"],
  ["Bathrooms", "Photo of the bathroom", "photo_required"],
  ["Kitchen", "Empty and wipe the fridge, take out all rubbish"],
  ["Kitchen", "Wash the dishes, clean the stove and the microwave"],
  ["Kitchen", "Put out drinking water, coffee and the welcome set"],
  ["Living room", "Clean the tables, sofa and floor, put the furniture in place"],
  ["Outside", "Sweep the terrace, wipe the sunbeds, take leaves out of the pool"],
  ["Outside", "Photo of the terrace and the pool", "photo_required"],
  ["Before you leave", "Air conditioners, lights, hot water and Wi-Fi work"],
  ["Before you leave", "Close the windows, turn off the lights, lock the door"],
];

/** The catalogue's check-out checklist; puts the standard one there if it is missing. Null = a manager removed it. */
export async function checkoutTemplateId(db: DB): Promise<string | null> {
  const find = () =>
    db.select({ id: checklistTemplates.id, status: checklistTemplates.status }).from(checklistTemplates).where(eq(checklistTemplates.key, KEY)).limit(1);
  const [known] = await find();
  if (known) return known.status === "active" ? known.id : null;
  return db.transaction(async (tx) => {
    const [made] = await tx
      .insert(checklistTemplates)
      .values({ key: KEY, name: "Checkout cleaning", category: "checkout_cleaning", description: "What to do in a villa between two guests.", isSystem: true })
      .onConflictDoNothing()
      .returning({ id: checklistTemplates.id });
    if (!made) return (await find())[0]?.id ?? null;
    await tx.insert(checklistTemplateItems).values(
      ITEMS.map(([section, label, type], i) => ({
        templateId: made.id,
        section,
        label,
        itemType: type ?? "checkbox",
        sortOrder: (i + 1) * 10,
      })),
    );
    return made.id;
  });
}

/** Gives the task the check-out checklist, unless it already has one. */
export async function attachCheckoutChecklist(db: DB, organizationId: string, taskId: string): Promise<boolean> {
  const templateId = await checkoutTemplateId(db);
  if (!templateId) return false;
  return db.transaction(async (tx) => {
    // Two runs at once must not both add one.
    const [task] = await tx.select({ id: operationTasks.id }).from(operationTasks).where(and(eq(operationTasks.id, taskId), eq(operationTasks.organizationId, organizationId))).for("update");
    if (!task) return false;
    const [has] = await tx.select({ id: taskChecklists.id }).from(taskChecklists).where(eq(taskChecklists.taskId, taskId)).limit(1);
    if (has) return false;
    const items = await tx.select().from(checklistTemplateItems).where(eq(checklistTemplateItems.templateId, templateId)).orderBy(asc(checklistTemplateItems.sortOrder));
    if (items.length === 0) return false;
    const [list] = await tx.insert(taskChecklists).values({ taskId, templateId, status: "open" }).returning({ id: taskChecklists.id });
    await tx.insert(taskChecklistItems).values(
      items.map((it) => ({
        checklistId: list.id,
        templateItemId: it.id,
        section: it.section,
        label: it.label,
        itemType: it.itemType,
        isRequired: it.isRequired,
        sortOrder: it.sortOrder,
        photoRequired: templateItemRequiresPhoto(it.itemType),
        status: "pending",
      })),
    );
    return true;
  });
}

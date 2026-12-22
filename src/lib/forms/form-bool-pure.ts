import { z } from "zod";

/**
 * A boolean posted by a form. `<select>` and hidden inputs post the strings
 * "true" / "false" (z.coerce.boolean() reads "false" as true); a ticked
 * checkbox posts "on" or its value and an unticked one posts nothing, so
 * `whenAbsent` must be false for checkbox fields.
 */
export const formBool = (whenAbsent: boolean) =>
  z.preprocess((v) => {
    if (v === undefined || v === null || v === "") return whenAbsent;
    if (typeof v === "boolean") return v;
    return v === "true" || v === "on" || v === "1";
  }, z.boolean());

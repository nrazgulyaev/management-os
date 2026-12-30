/** Rules of the emailed code that guards the owner's payout account. */

export const CODE_TTL_SECONDS = 600;
/** Wrong codes allowed for one emailed code. */
export const MAX_WRONG_CODES = 5;
/** Codes an owner can ask for within an hour. */
export const MAX_CODES_PER_HOUR = 5;

export const CODE_ACTIONS = {
  requested: "owner.payout.edit_code_requested",
  wrong: "owner.payout.edit_code_wrong",
  used: "owner.payout.update",
} as const;

/** What the audit log says about the last hour, newest first. */
export interface CodeEvent {
  action: string;
  challenge: string | null;
}

export interface Challenge {
  purpose: "payout-code";
  id: string;
  ownerId: string;
  code: string;
  /** Unix seconds. */
  expires: number;
}

export type CodeVerdict = { ok: true } | { ok: false; error: string; countsAsWrong?: true };

const ASK_AGAIN = "This code is no longer valid. Ask for a new one.";

/**
 * Decides on a typed code. The attempts are counted from the audit log, not from
 * the browser's cookie, so putting an old cookie back does not give new attempts.
 */
export function judgeCode(input: {
  challenge: Challenge | null;
  ownerId: string;
  typed: string;
  nowSeconds: number;
  events: CodeEvent[];
}): CodeVerdict {
  const { challenge: c, events } = input;
  if (!c || c.purpose !== "payout-code" || c.ownerId !== input.ownerId || c.expires <= input.nowSeconds) {
    return { ok: false, error: ASK_AGAIN };
  }
  const newest = events.find((e) => e.action === CODE_ACTIONS.requested);
  const used = events.some((e) => e.action === CODE_ACTIONS.used && e.challenge === c.id);
  if (newest?.challenge !== c.id || used) return { ok: false, error: ASK_AGAIN };
  const wrong = events.filter((e) => e.action === CODE_ACTIONS.wrong && e.challenge === c.id).length;
  if (wrong >= MAX_WRONG_CODES) return { ok: false, error: "Too many wrong codes. Ask for a new one." };
  if (input.typed === c.code) return { ok: true };
  const left = MAX_WRONG_CODES - wrong - 1;
  return {
    ok: false,
    countsAsWrong: true,
    error: left === 0 ? "Too many wrong codes. Ask for a new one." : `This code is not right. ${left} ${left === 1 ? "try" : "tries"} left.`,
  };
}

/** "henrik@example.com" as "h•••@example.com". */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  return at < 1 ? "your email" : `${email[0]}•••${email.slice(at)}`;
}

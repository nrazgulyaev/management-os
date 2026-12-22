/**
 * What a user is told when an action fails.
 *
 * Production Next.js strips the message of an error thrown by a server action
 * and keeps only its `digest`. `userFacing` therefore puts a safe sentence in
 * the digest, and `errorText` reads it back on the client. `errorText` is also
 * the one place that keeps SQL and validator internals off the screen.
 */

const PREFIX = "UE:";
export const GENERIC_ERROR = "Something went wrong and nothing was saved. Try again.";

const DB_MESSAGES: Record<string, string> = {
  "23505": "That code, number or name is already in use. Choose a different one.",
  "23503": "A linked record no longer exists or is still in use.",
  "23502": "A required field is missing.",
  "23514": "One of the values is not allowed.",
  "22P02": "One of the values has the wrong format.",
  "22007": "One of the dates has the wrong format.",
  "22008": "One of the dates is out of range.",
  "22003": "A number is too large.",
  "22001": "A value is too long.",
};

const humanize = (key: string) => {
  const words = key.replace(/(Usd)?Minor$|Id$/g, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : "Value";
};

type Err = { digest?: unknown; code?: unknown; cause?: unknown; issues?: unknown; name?: unknown; message?: unknown };

export function errorText(err: unknown, fallback: string = GENERIC_ERROR): string {
  if (typeof err === "string") return err || fallback;
  if (!err || typeof err !== "object") return fallback;
  const e = err as Err;
  if (typeof e.digest === "string" && e.digest.startsWith(PREFIX)) return e.digest.slice(PREFIX.length);

  if (Array.isArray(e.issues)) {
    const issues = e.issues as { path?: (string | number)[]; message: string }[];
    return issues
      .slice(0, 4)
      .map((i) => `${humanize(String(i.path?.at(-1) ?? ""))}: ${i.message}`)
      .join("; ");
  }

  let cur: Err | undefined = e;
  for (let depth = 0; cur && depth < 8; depth += 1) {
    if (typeof cur.code === "string" && /^[0-9A-Z]{5}$/.test(cur.code)) {
      return DB_MESSAGES[cur.code] ?? GENERIC_ERROR;
    }
    cur = cur.cause as Err | undefined;
  }

  const message = typeof e.message === "string" ? e.message : "";
  if (!message || /^Failed query|Server Components render/.test(message)) return fallback;
  if (["TypeError", "ReferenceError", "RangeError", "SyntaxError"].includes(String(e.name))) return fallback;
  if (message.startsWith("Missing permission") || message === "Internal access required") {
    return `You do not have permission to do this. ${message}.`;
  }
  return message;
}

/** Wrap the body of a server action whose caller shows the thrown message. */
export async function userFacing<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    // redirect() / notFound() carry their own digest and are left alone
    if (err && typeof err === "object" && !(err as Err).digest) {
      (err as Err).digest = PREFIX + errorText(err);
    }
    throw err;
  }
}

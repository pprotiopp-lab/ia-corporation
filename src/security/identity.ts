import { InvalidArgumentError } from "commander";

/**
 * Channel identity is a hard wall between agent groups, so two strings that
 * merely look alike must never end up as different namespaces. A stray control
 * character (e.g. a BEL pasted into a terminal) produced "teste\u0007", which
 * silently split the Claude and Codex sessions apart. Reject those at the edge.
 */
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function validateIdentity(value: string): string {
  if (CONTROL_CHARS.test(value)) {
    throw new Error("identity contains control characters (invisible characters pasted by mistake?)");
  }
  const trimmed = value.trim();
  if (trimmed === "") throw new Error("identity must not be empty");
  if (trimmed !== value) throw new Error("identity must not start or end with spaces");
  if (value.length > 64) throw new Error("identity must be at most 64 characters");
  return value;
}

/** commander argParser for `--identity <id>`. */
export function parseIdentity(value: string): string {
  try {
    return validateIdentity(value);
  } catch (err) {
    throw new InvalidArgumentError(err instanceof Error ? err.message : String(err));
  }
}

/** Last answer of each function of the Terminal. Lives outside React, so leaving the Terminal and coming back is instant. */

const MAX_ENTRIES = 80;
const entries = new Map<string, unknown>();

export const cacheKey = (...parts: unknown[]): string => JSON.stringify(parts);

export function readCache<T>(key: string): T | null {
  return (entries.get(key) as T | undefined) ?? null;
}

/** Stores the answer and returns what should be on screen. */
export function writeCache<T extends object>(key: string, value: T): T {
  const kept = keepUnchanged(readCache<T>(key), value);
  entries.delete(key); // a used entry goes to the end of the line
  entries.set(key, kept);
  if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value as string);
  return kept;
}

/** Fields equal to the previous answer keep their identity, so that a chart is not drawn again for nothing. */
export function keepUnchanged<T extends object>(previous: T | null, next: T): T {
  if (!previous) return next;
  const before = previous as Record<string, unknown>;
  let changed = Object.keys(previous).length !== Object.keys(next).length;
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(next)) {
    const same = name in before && JSON.stringify(before[name]) === JSON.stringify(value);
    out[name] = same ? before[name] : value;
    changed ||= !same;
  }
  return changed ? (out as T) : previous;
}

/** Today where the user is, as 2026-12-28. toISOString() alone is already tomorrow at night in Brazil. */
export function localDay(addMonths = 0, now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth() + addMonths, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(now.getDate(), last));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

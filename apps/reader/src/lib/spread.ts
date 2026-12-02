/* Which pages lie side by side in a printed paper: the front page alone, then 2–3, 4–5, and so on. */
export function spreadOf(no: number, total: number): number[] {
  if (no <= 1) return [1];
  const left = no % 2 === 0 ? no : no - 1;
  return left + 1 <= total ? [left, left + 1] : [left];
}

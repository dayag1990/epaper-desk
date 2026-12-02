import type { PageItem } from "@epaper/core";

/** Width of each box beside the masthead on a typed front page (canvas px). */
export const EAR_PX = 232;

/** One cell of a typed page's grid: a single story, or a column ("stack") of consecutive stories with the same stack key and width. */
export interface GridCell {
  items: number[]; // indices into doc.items
  span: number;
  rows: number;
  col: number; // grid column the cell starts in (0-based), by the same row-major auto placement the browser uses
  row: number;
}

export function gridCells(items: readonly Pick<PageItem, "stack" | "rows">[], spans: readonly number[], columns: number): GridCell[] {
  const cells: GridCell[] = [];
  for (let i = 0; i < items.length; i++) {
    const last = cells[cells.length - 1];
    const key = items[i]!.stack;
    if (key && last && items[last.items[0]!]!.stack === key && last.span === spans[i]) { last.items.push(i); continue; }
    cells.push({ items: [i], span: spans[i]!, rows: items[i]!.rows ?? 1, col: 0, row: 0 });
  }
  const used = new Set<string>();
  let r = 0, c = 0;
  for (const cell of cells) {
    for (;;) {
      if (c + cell.span > columns) { r++; c = 0; continue; }
      let free = true;
      for (let y = r; y < r + cell.rows && free; y++) for (let x = c; x < c + cell.span; x++) if (used.has(`${y}.${x}`)) { free = false; break; }
      if (free) break;
      c++;
    }
    cell.row = r; cell.col = c;
    for (let y = r; y < r + cell.rows; y++) for (let x = c; x < c + cell.span; x++) used.add(`${y}.${x}`);
    c += cell.span;
  }
  return cells;
}

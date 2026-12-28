export interface Tile {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Squarified treemap: areas in proportion to the values, as close to squares as possible. */
export function squarify(items: Array<{ id: number; value: number }>, width: number, height: number): Tile[] {
  const sorted = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const total = sorted.reduce((sum, i) => sum + i.value, 0);
  if (total <= 0 || width <= 0 || height <= 0) return [];
  const scale = (width * height) / total;
  const tiles: Tile[] = [];
  let [x, y, w, h] = [0, 0, width, height];
  let row: Array<{ id: number; area: number }> = [];

  /** The worst proportion of a row laid along the shorter side. */
  const worst = (areas: number[], side: number) => {
    const sum = areas.reduce((a, b) => a + b, 0);
    return Math.max((side * side * Math.max(...areas)) / (sum * sum), (sum * sum) / (side * side * Math.min(...areas)));
  };
  const place = () => {
    const sum = row.reduce((a, r) => a + r.area, 0);
    const across = w >= h; // the row is a column on the left
    const depth = sum / (across ? h : w);
    let at = across ? y : x;
    for (const r of row) {
      const length = r.area / depth;
      tiles.push(across ? { id: r.id, x, y: at, w: depth, h: length } : { id: r.id, x: at, y, w: length, h: depth });
      at += length;
    }
    if (across) [x, w] = [x + depth, w - depth];
    else [y, h] = [y + depth, h - depth];
    row = [];
  };

  for (const item of sorted) {
    const area = item.value * scale;
    const side = Math.min(w, h);
    const areas = row.map((r) => r.area);
    if (row.length > 0 && worst([...areas, area], side) > worst(areas, side)) place();
    row.push({ id: item.id, area });
  }
  if (row.length > 0) place();
  return tiles;
}

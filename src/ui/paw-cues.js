// These are the player's two control lanes, not a second set of contact points.
// Use the four wrist projections even for a single cue so showing or hiding
// the other cue never swaps sides or shifts the surviving marker.
export function pawCueLayout(wrists, width, height) {
  const xs = wrists.map(([x]) => x * width / 100);
  const bottom = Math.max(...wrists.map(([, y]) => y)) * height / 100;
  const inset = 14; // radius 12 plus room for the border
  const halfGap = 17;
  const center = Math.max(inset + halfGap, Math.min(width - inset - halfGap,
    (Math.min(...xs) + Math.max(...xs)) / 2));
  const dip = 8;
  // The camera fits a 705-unit wide scene or wider. Leave clearance for
  // the fingertips at larger scales without reading layout in the draw loop.
  const top = Math.min(height - inset - dip, Math.max(inset, bottom + inset + width * 0.05));
  return { left: center - halfGap, right: center + halfGap, top, dip };
}

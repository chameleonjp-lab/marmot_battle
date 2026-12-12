import { Ray, Triangle, Vector3 } from 'three';

// This ray samples only the deformed undercoat, through the physical center
// of the receiving patch. It cannot tell how much of a paw is visible.
export function contactSightline(direction, coat, key) {
  const target = coat.actors[1 - (key >> 1)].surface(coat.active.get(key), true);
  const ray = new Ray(target.p, direction.clone().normalize());
  const hit = new Vector3();
  const triangle = new Triangle();
  const rows = [];
  for (const [role, actor] of coat.actors.entries()) {
    const { mesh } = actor;
    const { index, attributes: { skinIndex, skinWeight } } = mesh.geometry;
    const skin = actor.sampler();
    const vertices = Array.from({ length: skin.position.count }, (_, i) =>
      actor.vertex(i, new Vector3(), actor.state.getX(i), skin));
    let nearest = null;
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
      triangle.set(vertices[a], vertices[b], vertices[c]);
      if (!ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)) continue;
      // The ray starts at the contact. The farthest hit is closest to the camera.
      const offset = hit.distanceTo(target.p);
      if (nearest && offset <= nearest.offset) continue;
      const bary = triangle.getBarycoord(hit, new Vector3()).toArray();
      const weights = new Map();
      for (const [corner, v] of [a, b, c].entries()) for (let j = 0; j < 4; j++) {
        const bone = mesh.skeleton.bones[skinIndex.getComponent(v, j)].name;
        weights.set(bone, (weights.get(bone) ?? 0) + bary[corner] * skinWeight.getComponent(v, j));
      }
      const [bone, weight] = [...weights].sort((a, b) => b[1] - a[1])[0];
      nearest = { role, face: i / 3, offset, bone, weight };
    }
    if (nearest) rows.push(nearest);
  }
  return rows.sort((a, b) => b.offset - a.offset);
}

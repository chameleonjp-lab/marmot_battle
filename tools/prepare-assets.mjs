import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { groundClips } from './ground-clips.mjs';
import { gzipSync } from 'node:zlib';

const [source, archive] = process.argv.slice(2);
if (!source || !archive)
  throw Error('Usage: node tools/prepare-assets.mjs EXTRACTED_V4 ORIGINAL_ZIP');
const digest = createHash('sha256')
  .update(await readFile(archive))
  .digest('hex');
if (digest !== '572092917ea4f00188cff90c9f71b224025a6df189da6053f861a05cbb64cba1')
  throw Error('Unexpected v4 source');
const from = path.join(source, 'dist/assets'),
  dest = 'public/assets/marmot';
const json = async (name) => JSON.parse(await readFile(path.join(from, name), 'utf8'));
const model = await json('model.json');
const bones = Object.keys(model.bones);
const design = await json('motion-design.json');
const pads = {};
for (const [limb, point] of Object.entries(design.ground_pad_probes_native)) {
  const name = (limb[0] === 'F' ? 'palm' : 'foot') + limb[1];
  const origin = design.skeleton.find((b) => b.name === name).start;
  pads[limb] = point.map((n, i) => n - origin[i]);
}
// The held palm touches a triangle on the other animal's chest or forearm.
const body = model.parts.find((part) => part.name === 'body');
const decode = (encoded, Type) => new Type(Uint8Array.from(Buffer.from(encoded, 'base64')).buffer);
const positions = decode(body.position, Float32Array),
  indices = decode(body.skinIndex, Uint8Array),
  weights = decode(body.skinWeight, Float32Array);
const calibration = await import(
  pathToFileURL(path.resolve(source, 'src/body-calibration-data.js'))
);
const edited = decode(calibration.vertices, Uint16Array),
  newIndices = decode(calibration.bones, Uint8Array),
  newWeights = decode(calibration.masses, Float32Array);
edited.forEach((v, i) => {
  indices.set(newIndices.subarray(i * 4, i * 4 + 4), v * 4);
  weights.set(newWeights.subarray(i * 4, i * 4 + 4), v * 4);
});
const patches = {};
const sourcePatches = (await json('grapple-design.json')).contacts.patches;
for (const [limb, key] of [
  ['FL', 'lowerR'],
  ['FR', 'upperL'],
]) {
  // Group the three skinned vertices by bone. The weighted center transforms linearly.
  const terms = new Map();
  for (const vertex of sourcePatches[key].vertex_indices)
    for (let k = 0; k < 4; k++) {
      const index = indices[vertex * 4 + k],
        weight = weights[vertex * 4 + k] / 3;
      if (!weight) continue;
      const term = terms.get(index) ?? [0, 0, 0, 0],
        bind = model.points[model.bones[bones[index]].a];
      for (let j = 0; j < 3; j++) term[j] += weight * (positions[vertex * 3 + j] - bind[j]);
      term[3] += weight;
      terms.set(index, term);
    }
  patches[limb] = [...terms].map(([index, [x, y, z, w]]) => [index, x / w, y / w, z / w, w]);
}
const clips = {};
await mkdir(dest, { recursive: true });
for (const id of [
  'standard',
  'low',
  'probe',
  'dodge',
  'sidestep',
  'regrip',
  'drive',
  'brace',
  'hindbrace',
  'shoulder',
  'doublearch',
  'rejoin',
]) {
  const bytes = await readFile(path.join(from, 'grapple-' + id + '.bin'));
  const frames = bytes.length / (2 * 250 * 4);
  const support = await json('grapple-' + id + '-support.json');
  if (bones.length !== 60 || frames !== support.length) throw Error('Invalid pose count: ' + id);
  if (!['standard', 'low'].includes(id)) {
    const timing = await json('grapple-' + id + '-timing.json');
    if (timing.endFrame * 2 + 1 !== frames || timing.hz !== 60)
      throw Error('Invalid timing: ' + id);
  }
  // Store contact changes as runs. Their indices refer to the same 60 Hz samples.
  const contacts = [];
  let previous;
  support.forEach((pair, index) => {
    const signature = pair.map((p) =>
      ['FL', 'FR', 'HL', 'HR', 'FL', 'FR'].reduce(
        (v, foot, i) => v | (Number((i < 4 ? p.planted : p.held).includes(foot)) << i),
        0,
      ),
    );
    const serial = signature.join(',');
    if (serial !== previous) contacts.push([index, ...signature]);
    previous = serial;
  });
  clips[id] = { frames, contacts };
  await writeFile(path.join(dest, id + '.bin.gz'), gzipSync(bytes, { level: 9 }));
}
for (const name of ['marmot-lite.glb', 'THREE-LICENSE.txt'])
  await copyFile(path.join(from, name), path.join(dest, name));
const nose = model.points.nose.map((value, i) => value - model.points.head[i]);
const ground = await groundClips(source, model, design, dest);
await writeFile(
  path.join(dest, 'rig.json'),
  JSON.stringify({ digest, bones, pads, nose, patches, clips, ground, hz: 60 }),
);

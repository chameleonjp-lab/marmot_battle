import { build } from 'esbuild';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { writeFile } from 'node:fs/promises';

// Evaluate the original author's ground-motion functions against the production model
// at preparation time so the phone only needs the resulting 60 Hz bone samples.
export async function groundClips(source, model, design, dest) {
  const code = await build({
    stdin: {
      contents: `export {makeRig} from './src/rig-motion.js';
    export {buildModel} from './src/model.js';
    export {poseGround} from './src/ground-motion.js';`,
      resolveDir: path.resolve(source),
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    write: false,
    nodePaths: [path.resolve('node_modules')],
  });
  const { makeRig, buildModel, poseGround } = await import(
    'data:text/javascript;base64,' + Buffer.from(code.outputFiles[0].contents).toString('base64')
  );
  const rig = makeRig(buildModel(model), model, design);
  const result = {};
  for (const [id, mode, frames] of [
    ['walk', 'Walk_Forward', 61],
    ['idle', 'Idle_Ground', 241],
  ]) {
    const values = new Float32Array(frames * 250);
    for (let i = 0; i < frames; i++) {
      poseGround(rig, mode, i / 2);
      const offset = i * 250;
      rig.actor.position.toArray(values, offset);
      rig.actor.quaternion.toArray(values, offset + 3);
      rig.bones.pelvis.position.toArray(values, offset + 7);
      Object.values(rig.bones).forEach((b, k) => b.quaternion.toArray(values, offset + 10 + 4 * k));
    }
    result[id] = { frames, actors: 1 };
    await writeFile(
      path.join(dest, id + '.bin.gz'),
      gzipSync(Buffer.from(values.buffer), { level: 9 }),
    );
  }
  return result;
}

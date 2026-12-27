import { mkdir, cp, copyFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { collectRegularFiles, expectedInventory, verifyInventory } from './build-inventory.mjs';
await mkdir('dist', { recursive: true });
const result = await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'dist/game.js',
  legalComments: 'eof',
  metafile: true,
});
const expected = expectedInventory('dist', Object.keys(result.metafile.outputs), await collectRegularFiles('public'), ['index.html', 'ui.css']);
await cp('public', 'dist', { recursive: true });
await copyFile('index.html', 'dist/index.html');
await copyFile('src/ui.css', 'dist/ui.css');

await verifyInventory('dist', expected);

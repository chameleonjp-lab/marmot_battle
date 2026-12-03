import { mkdir, cp, copyFile } from 'node:fs/promises';
import { build } from 'esbuild';
await mkdir('dist', { recursive: true });
await build({
  entryPoints: ['src/app.js'],
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'dist/game.js',
  legalComments: 'eof',
});
await cp('public', 'dist', { recursive: true });
await copyFile('index.html', 'dist/index.html');
await copyFile('src/ui.css', 'dist/ui.css');

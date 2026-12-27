import assert from 'node:assert/strict';
import { lstat, readdir } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

function relativeFile(root, path) {
  const name = relative(resolve(root), resolve(path));
  assert(name && !isAbsolute(name) && name !== '..' && !name.startsWith('..' + sep), 'Output path escapes stage: ' + path);
  return name.split(sep).join('/');
}
export async function collectRegularFiles(root) {
  const base = resolve(root);
  const rootStat = await lstat(base);
  assert(rootStat.isDirectory() && !rootStat.isSymbolicLink(), 'Expected real directory: ' + root);
  const out = [];
  async function walk(directory) {
    for (const name of (await readdir(directory)).sort()) {
      const path = resolve(directory, name);
      const stat = await lstat(path);
      assert(!stat.isSymbolicLink(), 'Unexpected symlink: ' + path);
      if (stat.isDirectory()) await walk(path);
      else {
        assert(stat.isFile(), 'Expected regular file: ' + path);
        out.push(relativeFile(base, path));
      }
    }
  }
  await walk(base);
  return out.sort();
}
export function expectedInventory(outDir, compilerPaths, publicFiles, explicitFiles) {
  const expected = new Set();
  function add(name) {
    assert(!expected.has(name), 'Output producer collision: ' + name);
    expected.add(name);
  }
  for (const path of compilerPaths) add(relativeFile(outDir, path));
  for (const name of [...publicFiles, ...explicitFiles]) add(relativeFile(outDir, resolve(outDir, name)));
  return [...expected].sort();
}
export async function verifyInventory(outDir, expected) {
  const actual = await collectRegularFiles(outDir);
  assert.deepEqual(actual, expected, 'Build output inventory differs from current producers');
}

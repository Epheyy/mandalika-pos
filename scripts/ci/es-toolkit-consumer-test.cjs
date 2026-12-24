// Version, resolution and behaviour checks only; no new dependencies, no network.
// es-toolkit reaches the repo only through recharts (the Backoffice charts), which imports
// single functions from es-toolkit/compat/*.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const option = name => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const root = path.resolve(option('--root') || process.cwd());
const expected = option('--expected-version') || '1.53.1';
const parentManifest = fs.realpathSync(path.join(root, 'apps/backoffice/node_modules/recharts/package.json'));
const parentDir = path.dirname(parentManifest);
const parentRequire = createRequire(parentManifest);
const parent = JSON.parse(fs.readFileSync(parentManifest, 'utf8'));
// Locate es-toolkit beside recharts' installed copy (pnpm sibling link).
const toolkitManifest = fs.realpathSync(path.join(parentDir, '..', 'es-toolkit', 'package.json'));
const toolkitDir = path.dirname(toolkitManifest) + path.sep;
const manifest = JSON.parse(fs.readFileSync(toolkitManifest, 'utf8'));
const rootRequire = createRequire(path.join(root, 'package.json'));
const semver = rootRequire('semver');

// Resolved from recharts' actual install, at or above the fixed version (GHSA-mc5p-3gj7-h877).
assert.equal(manifest.name, 'es-toolkit');
assert(semver.gte(manifest.version, '1.53.1'), `es-toolkit ${manifest.version} is below 1.53.1`);
assert.equal(manifest.version, expected);
// Override stays inside the parent's declared range.
assert(semver.satisfies(manifest.version, parent.dependencies['es-toolkit']));
// Lock holds exactly one es-toolkit, no stale vulnerable copy.
const lock = rootRequire('yaml').parse(fs.readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8'));
assert.deepEqual(Object.keys(lock.packages).filter(k => k.startsWith('es-toolkit@')), [`es-toolkit@${expected}`]);
assert.equal(lock.overrides['recharts@3.8.1>es-toolkit'], expected);

// Every es-toolkit path recharts' built files name must still exist and resolve to a function.
const sources = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
  const full = path.join(dir, entry.name);
  if (entry.isDirectory()) return sources(full);
  return entry.name.endsWith('.js') ? [fs.readFileSync(full, 'utf8')] : [];
});
const specifiers = new Set([...sources(path.join(parentDir, 'lib')), ...sources(path.join(parentDir, 'es6'))]
  .flatMap(text => [...text.matchAll(/["'](es-toolkit\/[^"']+)["']/g)].map(match => match[1])));
assert(specifiers.size > 0, 'no es-toolkit imports found in recharts');
const compat = {};
for (const specifier of specifiers) {
  assert(fs.realpathSync(parentRequire.resolve(specifier)).startsWith(toolkitDir), specifier);
  const name = specifier.split('/').pop();
  const loaded = parentRequire(specifier);
  compat[name] = loaded[name] || loaded.default || loaded;
  assert.equal(typeof compat[name], 'function', specifier);
}

// Behaviour the charts rely on.
const rows = [{ day: 'b', total: 2 }, { day: 'a', total: 5 }];
assert.equal(compat.get({ point: rows[1] }, 'point.total'), 5);
assert.deepEqual(compat.sortBy(rows, 'day').map(row => row.day), ['a', 'b']);
assert.equal(compat.sumBy(rows, 'total'), 7);
assert.equal(compat.maxBy(rows, row => row.total).day, 'a');
assert.equal(compat.minBy(rows, row => row.total).day, 'b');
assert.equal(compat.last(rows).day, 'a');
assert.deepEqual(compat.range(0, 3), [0, 1, 2]);
assert.deepEqual(compat.uniqBy([...rows, rows[0]], 'day').length, 2);
assert.deepEqual(compat.omit(rows[0], 'total'), { day: 'b' });
assert.equal(compat.isPlainObject(rows[0]), true);
let calls = 0;
const throttled = compat.throttle(() => { calls += 1; }, 50, { trailing: false });
throttled();
throttled();
assert.equal(calls, 1);

// recharts itself loads with the overridden es-toolkit.
const recharts = parentRequire(parentDir);
assert(recharts.LineChart && recharts.BarChart && recharts.ResponsiveContainer);
console.log(`es-toolkit consumer test: ok (es-toolkit ${manifest.version}, recharts ${parent.version}, ${specifiers.size} imports)`);

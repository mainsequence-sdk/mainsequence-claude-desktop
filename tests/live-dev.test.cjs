const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { syncFolder } = require('../scripts/dev-claude.cjs');
const { buildClaude } = require('../scripts/build-claude.cjs');
const pkg = require('../package.json');

function folders(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-live-')); t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const write = (name, text) => { const file = path.join(base, name); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  return { base, write, from: path.join(base, 'from'), to: path.join(base, 'to') };
}

test('live mode copies only what changed, the hooks last, and keeps the files Claude writes', t => {
  const f = folders(t);
  f.write('from/hooks/view.mjs', 'one'); f.write('from/dist/worker.js', 'one'); f.write('from/.claude-plugin/plugin.json', '{}');
  assert.deepEqual(syncFolder(f.from, f.to), ['.claude-plugin/plugin.json', 'dist/worker.js', 'hooks/view.mjs']);
  assert.deepEqual(syncFolder(f.from, f.to), [], 'an unchanged build reloads nothing');
  f.write('to/.claude-plugin/types/claude-code/index.d.ts', 'engine'); f.write('to/.in_use/1', 'engine'); f.write('to/tsconfig.json', 'engine');
  f.write('from/hooks/view.mjs', 'two'); f.write('from/assets/new.png', 'new'); fs.rmSync(path.join(f.from, 'dist/worker.js'));
  assert.deepEqual(syncFolder(f.from, f.to), ['assets/new.png', 'hooks/view.mjs', 'dist/worker.js']);
  assert.equal(fs.readFileSync(path.join(f.to, 'hooks/view.mjs'), 'utf8'), 'two');
  assert.equal(fs.existsSync(path.join(f.to, 'dist/worker.js')), false);
  assert.ok(fs.existsSync(path.join(f.to, '.claude-plugin/types/claude-code/index.d.ts'))); assert.ok(fs.existsSync(path.join(f.to, '.in_use/1'))); assert.ok(fs.existsSync(path.join(f.to, 'tsconfig.json')));
});

test('a live build is labelled in the header, keeps the manifest version and leaves the release build alone', t => {
  const f = folders(t), release = path.resolve(__dirname, '../claude/hooks/release.mjs'), before = fs.readFileSync(release, 'utf8');
  buildClaude({ target: f.to, label: ' live' });
  assert.match(fs.readFileSync(path.join(f.to, 'hooks/release.mjs'), 'utf8'), new RegExp(`"${pkg.version.replaceAll('.', '\\.')} live"`));
  assert.equal(JSON.parse(fs.readFileSync(path.join(f.to, '.claude-plugin/plugin.json'), 'utf8')).version, pkg.version);
  assert.equal(fs.readFileSync(release, 'utf8'), before); assert.doesNotMatch(before, /live/);
});

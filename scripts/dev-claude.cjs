// Live mode: keep a copy of the plugin up to date while its code, or devtools' code, is edited.
// Claude watches that copy (CLAUDE_CODE_PLUGIN_DIRS) and reloads it; see Development in README.md.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { buildClaude, pinnedDevtools } = require('./build-claude.cjs');
const root = path.resolve(__dirname, '..');
const work = path.join(root, '.live/build');

/** What Claude itself keeps in a plugin folder it loads. */
const ENGINE_FILES = /^(?:\.claude-plugin\/types|\.in_use|\.orphaned_at|tsconfig\.json)(?:\/|$)/;

function filesIn(folder, base = '') {
  if (!fs.existsSync(folder)) return [];
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const name = base + entry.name;
    if (ENGINE_FILES.test(name)) return [];
    return entry.isDirectory() ? filesIn(path.join(folder, entry.name), `${name}/`) : [name];
  });
}

/** Copy only what changed, each file whole, the hooks last: Claude reloads on them, with the rest in place. */
function syncFolder(from, to) {
  const last = name => name.startsWith('hooks/') ? 1 : 0;
  const wanted = filesIn(from).sort((a, b) => last(a) - last(b) || a.localeCompare(b)), changed = [];
  for (const name of wanted) {
    const source = path.join(from, name), target = path.join(to, name), bytes = fs.readFileSync(source), mode = fs.statSync(source).mode;
    if (fs.existsSync(target) && fs.readFileSync(target).equals(bytes) && fs.statSync(target).mode === mode) continue;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.live-tmp`;
    fs.writeFileSync(temporary, bytes); fs.chmodSync(temporary, mode); fs.renameSync(temporary, target);
    changed.push(name);
  }
  for (const name of filesIn(to)) if (!wanted.includes(name)) { fs.rmSync(path.join(to, name)); changed.push(name); }
  return changed;
}

/** One folder for every worktree, so Claude's settings never change. */
function liveFolder() {
  const git = spawnSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8' });
  return path.join(git.status === 0 ? path.dirname(git.stdout.trim()) : root, '.live/claude');
}

function compile(project, args) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', project, ...args, '--noEmitOnError', '--incremental',
      '--noUnusedLocals', 'false', '--noUnusedParameters', 'false'], { cwd: root });
    let output = '';
    child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
    child.on('close', code => resolve(code === 0 ? '' : output.trim() || 'TypeScript failed.'));
  });
}

async function compileDevtools(source) {
  const target = path.join(work, 'devtools');
  const failed = await compile(path.join(source, 'tsconfig.json'), ['--outDir', path.join(target, 'dist'), '--tsBuildInfoFile', path.join(work, 'devtools.tsbuildinfo')]);
  if (failed) return failed;
  for (const name of ['package.json', 'LICENSE', 'NOTICE', 'runtime', 'program']) fs.cpSync(path.join(source, name), path.join(target, name), { recursive: true });
  return '';
}

async function compilePlugin(coreRoot) {
  fs.mkdirSync(work, { recursive: true });
  const project = path.join(work, 'tsconfig.json');
  fs.writeFileSync(project, JSON.stringify({ extends: path.join(root, 'tsconfig.json'), include: [path.join(root, 'src/**/*.ts')],
    compilerOptions: { rootDir: path.join(root, 'src'), outDir: path.join(work, 'dist'), typeRoots: [path.join(root, 'node_modules/@types')],
      baseUrl: root, paths: { '@dev-mainsequence/devtools': [path.join(coreRoot, 'dist/index.d.ts')] } } }));
  return compile(project, ['--tsBuildInfoFile', path.join(work, 'plugin.tsbuildinfo')]);
}

async function main(args) {
  const once = args.includes('--once'), at = args.indexOf('--devtools'), live = liveFolder();
  const beside = path.resolve(path.dirname(path.dirname(live)), '../mainsequence-devtools');
  const chosen = at >= 0 ? args[at + 1] : fs.existsSync(path.join(beside, 'src/index.ts')) ? beside : 'pinned';
  if (!chosen) throw new Error('Name a folder after --devtools, or "pinned".');
  const source = chosen === 'pinned' ? null : path.resolve(chosen);
  if (source && !fs.existsSync(path.join(source, 'src/index.ts'))) throw new Error(`No devtools source in ${source}.`);
  const coreRoot = source ? path.join(work, 'devtools') : pinnedDevtools();
  const say = message => console.log(`${new Date().toLocaleTimeString('en-GB')} ${message}`);
  console.log(`Plugin:    ${root}\nDevtools:  ${source || `pinned ${require('../package.json').dependencies['@dev-mainsequence/devtools']}`}\nLive copy: ${live}`);

  // What still has to be compiled; a failed compile stays here until an edit fixes it.
  const stale = { devtools: Boolean(source), plugin: true };
  async function update() {
    const started = Date.now();
    if (stale.devtools) {
      stale.devtools = false; const failed = await compileDevtools(source);
      if (failed) { stale.devtools = true; say(`devtools does not compile; Claude keeps the last working copy.\n${failed}`); return false; }
      stale.plugin = true;
    }
    if (stale.plugin) {
      stale.plugin = false; const failed = await compilePlugin(coreRoot);
      if (failed) { stale.plugin = true; say(`The plugin does not compile; Claude keeps the last working copy.\n${failed}`); return false; }
    }
    const built = path.join(work, 'claude');
    buildClaude({ target: built, dist: path.join(work, 'dist'), coreRoot, label: ' live' });
    const changed = syncFolder(built, live);
    if (changed.length) say(`Updated ${changed.length > 4 ? `${changed.length} files` : changed.join(', ')} in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
    return true;
  }
  const attempt = () => update().catch(error => { say(`Not updated: ${error.message}`); return false; });
  const ok = await attempt();
  if (once) { process.exitCode = ok ? 0 : 1; return; }

  let timer, running = null, again = false;
  const run = () => {
    if (running) { again = true; return; }
    running = attempt().finally(() => { running = null; if (again) { again = false; run(); } });
  };
  const watch = (folder, mark) => fs.watch(folder, { recursive: true }, () => { mark(); clearTimeout(timer); timer = setTimeout(run, 120); });
  watch(path.join(root, 'manifests/claude'), () => {});
  watch(path.join(root, 'src'), () => { stale.plugin = true; });
  if (source) for (const name of ['src', 'runtime']) watch(path.join(source, name), () => { stale.devtools = true; });
  say('Watching. Save a file and Claude reloads it; Ctrl+C stops.');
}

if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { syncFolder, liveFolder };

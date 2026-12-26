// Runs the built plugin's worker on this machine's program through the launcher, as a machine with no
// Node.js 22+ would: the program is served from a local folder standing in for the release. On Windows
// it goes as the pane does there: mainsequence-run.ps1 gets the program ready, then the worker starts on it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { currentPlatform, PLATFORMS, archivesFor, programManifest, nodeVersion: programNode } = require('@dev-mainsequence/devtools/program/build.cjs');
const pkg = require('../package.json');
const root = path.resolve(__dirname, '..'), name = 'mainsequence-claude', platform = currentPlatform();
(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-claude-program-'));
  try {
    const release = path.join(work, 'release'), plugin = path.join(work, 'plugin'), home = path.join(work, 'home');
    fs.mkdirSync(release); fs.mkdirSync(home);
    // This machine's program stands in for the other platforms' so the manifest is complete.
    const own = path.join(root, 'programs', `${name}-v${pkg.version}-${platform}.${archivesFor(platform)[0]}`);
    for (const other of PLATFORMS) for (const ext of archivesFor(other))
      fs.copyFileSync(other === platform ? path.join(root, 'programs', `${name}-v${pkg.version}-${platform}.${ext}`) : own, path.join(release, `${name}-v${pkg.version}-${other}.${ext}`));
    fs.cpSync(path.join(root, 'claude'), plugin, { recursive: true });
    const server = http.createServer((request, response) => {
      const file = path.join(release, path.basename(request.url));
      if (fs.existsSync(file)) response.end(fs.readFileSync(file)); else { response.writeHead(404); response.end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    fs.writeFileSync(path.join(plugin, 'runtime/program.txt'), programManifest({ name, version: pkg.version, url: `http://127.0.0.1:${server.address().port}`, dir: release }));
    const envelope = JSON.stringify({ protocolVersion: 1, id: 'check', request: { scope: 'projects', request: { action: 'runtime-diagnostics' } } });
    const child = process.platform === 'win32' ? await windowsWorker(plugin, home, work)
      : spawn('/bin/sh', [path.join(plugin, 'runtime/mainsequence-run.sh'), path.join(plugin, 'dist/claudeRunner.js')],
        { cwd: work, env: { PATH: '/usr/bin:/bin', HOME: home, MAINSEQUENCE_NODE: 'program' } });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
    child.stdin.end(envelope);
    const code = await new Promise(resolve => child.on('close', resolve));
    server.close();
    const result = JSON.parse(stdout.trim().split('\n').pop()).result;
    if (code !== 0 || result.status !== 'success') throw new Error(`The program did not answer: ${stderr}${stdout}`);
    const { version, nodeVersion, pluginRoot, bundleHealth } = result.data;
    if (version !== pkg.version || pluginRoot !== plugin || !bundleHealth.compiledEntry || nodeVersion !== programNode(platform)) throw new Error(`Unexpected diagnostics: ${JSON.stringify(result.data)}`);
    console.log(`${name} ${version} for ${platform} ran the worker on Node.js ${nodeVersion} inside the program, with no Node.js on PATH.`);
  } finally {
    // Windows can hold a folder a moment after the processes in it end.
    try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (error) { if (process.platform !== 'win32') throw error; }
  }
})().catch(error => { console.error(error.message); process.exit(1); });

/** The pane on Windows: Windows PowerShell runs mainsequence-run.ps1 --prepare, and the worker starts on the program it names.
 * Asynchronously: the release is served from this process, which must keep answering while PowerShell downloads. */
async function windowsWorker(plugin, home, work) {
  const system = process.env.SystemRoot, local = path.join(home, 'AppData', 'Local');
  const env = { SystemRoot: system, PATH: path.join(system, 'System32'), USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: local,
    TEMP: path.join(local, 'Temp'), TMP: path.join(local, 'Temp'), PROCESSOR_ARCHITECTURE: process.env.PROCESSOR_ARCHITECTURE, MAINSEQUENCE_NODE: 'program' };
  for (const folder of [env.APPDATA, env.TEMP]) fs.mkdirSync(folder, { recursive: true });
  const prepared = await new Promise((resolve, reject) => {
    const powershell = spawn(path.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(plugin, 'runtime', 'mainsequence-run.ps1'), '--prepare', path.join(plugin, 'dist', 'claudeRunner.js')],
      { env });
    let stdout = '', stderr = '';
    powershell.stdout.on('data', chunk => { stdout += chunk; }); powershell.stderr.on('data', chunk => { stderr += chunk; });
    powershell.once('error', reject);
    powershell.once('close', status => resolve({ status, stdout, stderr }));
    powershell.stdin.end();
  });
  const [, kind, program] = /^(node|program) ([^\r\n]+)\r?\n?$/.exec(prepared.stdout || '') || [];
  if (prepared.status !== 0 || kind !== 'program') throw new Error(`The launcher did not get the program ready: ${prepared.stderr}${prepared.stdout}`);
  return spawn(program, ['claudeRunner'], { cwd: work, env: { ...env, MAINSEQUENCE_PLUGIN_ROOT: plugin } });
}

// Runs the built plugin's worker on this machine's program through the launcher, as a machine with no
// Node.js 22+ would: the program is served from a local folder standing in for the release.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { currentPlatform, PLATFORMS, ARCHIVES, programManifest, nodeVersion: programNode } = require('@dev-mainsequence/devtools/program/build.cjs');
const pkg = require('../package.json');
const root = path.resolve(__dirname, '..'), name = 'mainsequence-claude', platform = currentPlatform();
(async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-claude-program-'));
  try {
    const release = path.join(work, 'release'), plugin = path.join(work, 'plugin'), home = path.join(work, 'home');
    fs.mkdirSync(release); fs.mkdirSync(home);
    // This machine's program stands in for the other platforms' so the manifest is complete.
    for (const other of PLATFORMS) for (const ext of ARCHIVES)
      fs.copyFileSync(path.join(root, 'programs', `${name}-v${pkg.version}-${platform}.${ext}`), path.join(release, `${name}-v${pkg.version}-${other}.${ext}`));
    fs.cpSync(path.join(root, 'claude'), plugin, { recursive: true });
    const server = http.createServer((request, response) => {
      const file = path.join(release, path.basename(request.url));
      if (fs.existsSync(file)) response.end(fs.readFileSync(file)); else { response.writeHead(404); response.end(); }
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    fs.writeFileSync(path.join(plugin, 'runtime/program.txt'), programManifest({ name, version: pkg.version, url: `http://127.0.0.1:${server.address().port}`, dir: release }));
    const envelope = JSON.stringify({ protocolVersion: 1, id: 'check', request: { scope: 'projects', request: { action: 'runtime-diagnostics' } } });
    const child = spawn('/bin/sh', [path.join(plugin, 'runtime/mainsequence-run.sh'), path.join(plugin, 'dist/claudeRunner.js')],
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
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
})().catch(error => { console.error(error.message); process.exit(1); });

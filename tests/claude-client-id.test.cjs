const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const CLIENT_ID = 'mainsequence-claude-desktop-plugin';
const packageRoot = path.resolve(__dirname, '../claude');

// The packaged worker, with only its credential store and browser replaced: a JSON file stands in
// for the Keychain, and the "browser" follows the authorize link and the loopback callback.
const STORE = `
const fs = require('node:fs');
module.exports = file => {
  const all = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
  return { name: 'fixture file store',
    read: (service, account) => all()[service + '\\n' + account] ?? null,
    write(service, account, value) { const records = all(); records[service + '\\n' + account] = value; fs.writeFileSync(file, JSON.stringify(records)); },
    remove(service, account) { const records = all(), had = (service + '\\n' + account) in records; delete records[service + '\\n' + account]; fs.writeFileSync(file, JSON.stringify(records)); return had; } };
};`;

test('the worker signs in as the Claude plugin, once, on a machine another tool signed in', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ms claude client id '));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const url = new URL(req.url, 'http://127.0.0.1');
    calls.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), body: raw ? JSON.parse(raw) : undefined });
    res.setHeader('Content-Type', 'application/json');
    if (url.pathname === '/auth/cli/authorize/') return res.end('{}');
    if (url.pathname === '/auth/cli/token/') return res.end(JSON.stringify({ access: 'fixture-access-plugin', refresh: 'fixture-refresh-plugin', username: 'Zoë' }));
    if (url.pathname === '/auth/cli/revoke/') { res.writeHead(204).end(); return; }
    res.writeHead(404).end('{}');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const backend = `http://127.0.0.1:${server.address().port}`;

  const storeModule = path.join(dir, 'store.cjs'), storeFile = path.join(dir, 'store.json'), signIns = path.join(dir, 'client-sign-ins.json');
  await fs.writeFile(storeModule, STORE);
  const devtools = require(path.join(packageRoot, 'dist/vendor/devtools'));
  devtools.saveSession(require(storeModule)(storeFile), backend, { username: 'Zoë', access: 'other-tool-access', refresh: 'other-tool-refresh' });
  const bootstrap = path.join(dir, 'worker.cjs');
  await fs.writeFile(bootstrap, `
const entry = require.resolve(${JSON.stringify(path.join(packageRoot, 'dist/vendor/devtools'))});
const core = require(entry), store = require(${JSON.stringify(storeModule)})(${JSON.stringify(storeFile)});
const browser = async url => {
  const authorize = new URL(url); await fetch(authorize);
  const callback = new URL(authorize.searchParams.get('redirect_uri'));
  callback.searchParams.set('state', authorize.searchParams.get('state')); callback.searchParams.set('code', 'fixture-code');
  return (await fetch(callback)).ok;
};
require.cache[entry].exports = { ...core,
  createNodeHost: progress => ({ ...core.createNodeHost(progress), openBrowser: browser }),
  createDevTools: options => core.createDevTools({ ...options, store, clientSignInsPath: ${JSON.stringify(signIns)} }) };
require(${JSON.stringify(path.join(packageRoot, 'dist/claudeRunner.js'))}).main();
`);
  const run = action => new Promise((resolve, reject) => {
    const envelope = { protocolVersion: 1, id: 'client-id-' + action, request: { scope: 'devtools', request: { action, backend } } };
    const child = spawn(process.execPath, [bootstrap], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir }, stdio: ['pipe', 'pipe', 'pipe'], timeout: 15000 });
    let output = '';
    child.stdout.on('data', bytes => { output += bytes; }); child.stderr.resume(); child.on('error', reject);
    child.on('close', () => {
      const result = output.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)).find(message => message.type === 'result' && message.id === envelope.id)?.result;
      result ? resolve(result) : reject(new Error('no result: ' + output));
    });
    child.stdin.end(JSON.stringify(envelope));
  });

  const before = await run('auth-status');
  assert.equal(before.status, 'success');
  assert.equal(before.data.authenticated, false); assert.equal(before.data.clientSignInRequired, true);
  assert.equal(calls.length, 0);

  const login = await run('login');
  assert.equal(login.status, 'success', JSON.stringify(login));
  assert.equal(calls.find(call => call.path === '/auth/cli/authorize/').query.client_id, CLIENT_ID);
  assert.equal(calls.find(call => call.path === '/auth/cli/token/').body.client_id, CLIENT_ID);
  assert.deepEqual(calls.filter(call => call.path === '/auth/cli/revoke/').map(call => call.body), [{ refresh: 'other-tool-refresh' }]);
  assert.deepEqual(JSON.parse(await fs.readFile(signIns, 'utf8')).backends[backend], { username: 'Zoë', clients: [CLIENT_ID] });

  const after = await run('auth-status');
  assert.equal(after.data.authenticated, true); assert.equal(after.data.clientSignInRequired, undefined);
  assert.doesNotMatch(JSON.stringify([before, login, after]), /fixture-access|fixture-refresh|other-tool-/);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const source = path.resolve(__dirname, '../manifests/claude/hooks/register.mjs');
const load = () => import(pathToFileURL(source).href);
// WebCrypto completes on a worker thread in supported Node 22. Drain the real
// digest promises as well as microtasks; a fixed number of immediates can race them.
const pendingDigests = new Set();
const digest = crypto.subtle.digest.bind(crypto.subtle);
test.mock.method(crypto.subtle, 'digest', (...args) => {
  const promise = digest(...args); pendingDigests.add(promise);
  promise.then(() => pendingDigests.delete(promise), () => pendingDigests.delete(promise));
  return promise;
});
const flush = async () => {
  for (let i = 0; i < 8; i++) {
    await new Promise(resolve => setImmediate(resolve));
    if (pendingDigests.size) await Promise.all([...pendingDigests]);
  }
};
/** A value the plugin saved, other than which sessions have the pane open. */
const savedValue = c => Boolean(c.store) && !String(c.store).startsWith('pane-open:');
const success = (action, data) => ({ schemaVersion: 1, action, status: 'success', summary: `${action} completed.`, data });
const devtools = require('@dev-mainsequence/devtools');
/** What the worker's mcp-catalog answers for saved connections and their tools: devtools' own definitions and bindings (ADR 0004). */
function catalogData(rows, toolsFor, extra = {}) {
  const definitions = [], bindings = {};
  for (const row of rows) {
    const tools = toolsFor(row);
    for (const definition of devtools.projectToolDefinitions(row, tools)) {
      if (bindings[definition.name]) continue;
      const tool = tools.find(item => devtools.projectToolName(row.backend, row.mcp_connection.organization_environment_uid, row.resource_release_uid, item.name) === definition.name);
      definitions.push(definition); bindings[definition.name] = devtools.projectToolBinding(row, tool);
    }
  }
  return { backend: rows[0]?.backend || 'https://api.main-sequence.app', file: '/fixture/project-tool-catalog.json', refreshed: true, count: definitions.length,
    connections: rows.map(row => ({ backend: row.backend, releaseUid: row.resource_release_uid, environmentUid: row.mcp_connection.organization_environment_uid, environmentName: row.mcp_connection.organization_environment_name || '', name: row.name || row.display_name || row.resource_release_uid, tools: toolsFor(row).length })),
    updatedAt: '2026-10-23T00:00:00.000Z', refreshing: false, unavailable: [], retained: 0, error: null, definitions, bindings, ...extra };
}

const projectId = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function projectFixture(options = {}) {
  return fixture({ ...options, respond: projectRespond });
}
function projectRespond({request:q}) {
  const project = { uid: projectId(1), name: 'Rates research', description: 'Price curves', organization_environment_uid: projectId(2), code_repository_branch_uids: [projectId(4),projectId(5)] };
  {
    let data = {};
    if (q.action === 'mcp-environments') data = [{uid:projectId(2),name:'Research'},{uid:projectId(9),name:'Production'}];
    if (q.action === 'mcp-list' || q.action === 'mcp-discover') data = [];
    if (q.action === 'organization-projects') data = { results:[project],count:30,limit:25,offset:q.offset };
    if (q.action === 'organization-project') data = { project,branches:['main','feature/risk'].map((branch,index)=>({uid:projectId(4+index),code_repository_uid:projectId(3),code_repository_name:'Pricing',repository_branch:branch,is_initialized:true})) };
    if (['organization-project-setup','read-project-workspace'].includes(q.action)) data = {root:'/repos/project-workspace',backend:'https://api.main-sequence.app',name:project.name,projectUid:project.uid,environmentUid:projectId(2),repositories:[{repositoryUid:projectId(3),branchUid:projectId(4),name:'Pricing',path:'/repos/repositories/Pricing',branch:'main'},{repositoryUid:projectId(7),branchUid:projectId(5),name:'Backend',path:'/repos/repositories/Backend',branch:'main'}]};
    return success(q.action,data);
  }
}
async function selectFixtureProject(f) {
  await f.press('tab-Projects');f.find(await f.pane(),'mcp-environment').props.onSelect(projectId(2));await flush();
  await f.press(`project-${projectId(1)}`);
}

test('MainSequence Projects displays real memberships, pagination and exact resource links',async()=>{
  const {register}=await load();const f=projectFixture();register(f.on);await f.emit('session.start');await selectFixtureProject(f);
  let tree=await f.pane();assert.ok(f.find(tree,`project-repository-${projectId(3)}`));assert.ok(f.find(tree,`project-branch-${projectId(5)}`));
  assert.equal(f.calls.some(call=>call.request?.request.action==='repositories'),false);
  await f.press(`project-branch-${projectId(5)}`);
  const link=f.calls.find(call=>call.request?.request.action==='organization-project-link').request.request;
  assert.equal(link.branchUid,projectId(5));assert.equal(link.environmentUid,projectId(2));assert.equal(link.projectUid,projectId(1));
  await f.press('projects-back');await f.press('projects-next');assert.equal(f.calls.filter(call=>call.request?.request.action==='organization-projects').at(-1).request.request.offset,25);
});
test('project setup confirms the selected project and opens its prepared Claude workspace without sending a prompt',async()=>{
  const {register}=await load();const f=projectFixture();register(f.on);await f.emit('session.start');await selectFixtureProject(f);
  await f.press('project-setup');assert.equal(f.calls.some(call=>call.request?.request.action==='organization-project-setup'),false);
  const asked=JSON.stringify(await f.pane());
  for(const line of ['/repos/acme/organization-projects/planned','Pricing · main','Curves · main'])assert.ok(asked.includes(`"${line}"`),'the whole path, and one line for each repository');
  assert.match(asked,/Your changes in existing folders are kept\./);assert.equal(f.find(await f.pane(),'project-setup'),undefined,'one thing at a time');
  await f.press('confirm-action');
  const setup=f.calls.find(call=>call.request?.request.action==='organization-project-setup').request.request;
  assert.equal(setup.projectUid,projectId(1));assert.equal(setup.environmentUid,projectId(2));assert.equal(setup.baseDir,'/fixture/home/mainsequence');
  const open=f.calls.find(call=>call.request?.request.action==='open-project-workspace').request.request;
  assert.equal(open.root,'/repos/project-workspace');assert.equal(open.projectUid,projectId(1));assert.equal(f.calls.some(call=>call.submitted),false);
  await f.press('project-open-local');assert.equal(f.calls.filter(call=>call.request?.request.action==='organization-project-setup').length,1);
});
test('project setup never needs Command Center: without its URL the link is absent, not a disabled nag',async()=>{
  const {register}=await load();const f=projectFixture();register(f.on);await f.emit('session.start');await selectFixtureProject(f);
  const tree=await f.pane();assert.equal(f.find(tree,'project-open'),undefined);assert.doesNotMatch(JSON.stringify(tree),/Command Center/);
  assert.equal(f.find(tree,'project-setup').props.disabled,undefined);
  await f.press('project-setup');await f.press('confirm-action');
  const setup=f.calls.find(call=>call.request?.request.action==='organization-project-setup').request.request;
  assert.equal(Object.hasOwn(setup,'commandCenterUrl'),false,'setup sends no Command Center URL');
  const g=projectFixture({saved:{commandCenterUrl:'https://cc.example'}});register(g.on);await g.emit('session.start');await selectFixtureProject(g);
  await g.press('project-open');assert.equal(g.calls.find(call=>call.request?.request.action==='organization-project-link').request.request.commandCenterUrl,'https://cc.example');
});
test('a setup that cannot run says why before anything changes, with nothing to confirm',async()=>{
  const {register}=await load(),why='Commit or stash changes in /repos/pricing before switching its branch.';
  const f=fixture({respond:domain=>domain.request.action==='organization-project-setup-plan'?{schemaVersion:1,action:domain.request.action,status:'failure',summary:why,error:{code:'INVALID_REQUEST',message:why}}:projectRespond(domain)});
  register(f.on);await f.emit('session.start');await selectFixtureProject(f);await f.press('project-setup');
  const tree=await f.pane();assert.ok(JSON.stringify(tree).includes(why));assert.equal(f.find(tree,'confirm-action'),undefined);
  assert.equal(f.find(tree,'dismiss-confirmation').props.label,'Close');await f.press('dismiss-confirmation');assert.equal(f.find(await f.pane(),'project-setup').props.disabled,undefined,'it can be tried again');
  assert.equal(f.calls.some(call=>call.request?.request.action==='organization-project-setup'),false);
});
test('a plan that arrives after leaving the page asks nothing',async()=>{
  const {register}=await load();const f=projectFixture();register(f.on);await f.emit('session.start');await selectFixtureProject(f);
  const finish=delayRequest(f,'organization-project-setup-plan');await f.press('project-setup');
  assert.equal(f.find(await f.pane(),'project-setup').props.label,'Checking…');
  await f.press('tab-Home');finish();await flush();assert.equal(f.find(await f.pane(),'confirm-action'),undefined);
  await f.press('tab-Projects');assert.equal(f.find(await f.pane(),'confirm-action'),undefined);
});
test('changing environment dismisses project setup and clears the previous workspace',async()=>{
  const {register}=await load();const f=projectFixture();register(f.on);await f.emit('session.start');await selectFixtureProject(f);
  await f.press('project-setup');f.find(await f.pane(),'mcp-environment').props.onSelect(projectId(9));await flush();
  assert.equal(f.find(await f.pane(),'confirm-action'),undefined);assert.equal(f.find(await f.pane(),'project-open-local'),undefined);
  assert.equal(f.calls.some(call=>call.request?.request.action==='organization-project-setup'),false);
});
test('a setup finishing after an environment change never opens the old workspace',async()=>{
  const {register}=await load();const f=projectFixture();register(f.on);await f.emit('session.start');await selectFixtureProject(f);
  const finish=delayRequest(f,'organization-project-setup');await f.press('project-setup');await f.press('confirm-action');
  const working=JSON.stringify(await f.pane());assert.match(working,/Setting up Rates research…/);assert.ok(working.includes('"/repos/acme/organization-projects/planned"'));assert.equal(f.find(await f.pane(),'project-setup'),undefined);
  f.find(await f.pane(),'mcp-environment').props.onSelect(projectId(9));await flush();finish();await flush();
  assert.equal(f.calls.some(call=>call.request?.request.action==='open-project-workspace'),false);
  assert.equal(f.find(await f.pane(),'project-open-local'),undefined);
});

/** The props Claude accepts on each element. It refuses the whole pane, which then draws nothing, for one it does not know. */
const ELEMENT_PROPS = Object.fromEntries(Object.entries({
  Text: 'hover color backgroundColor dimColor size weight mono tabular bold italic underline strikethrough inverse dir wrap maxLines',
  Button: 'key label hotkey action plain dimColor variant role autoFocus hover onPress disabled',
  Select: 'key label options value autoFocus onSelect',
  Code: 'source language path startLine format wrap',
  Markdown: 'key text dimColor onLinkPress pressableLinks',
  Svg: 'source alt width height isInteractive',
  Progress: 'label value max valueText color',
  Input: 'key label placeholder value submitLabel rows autoFocus onInput onSubmit',
  Box: 'key hover position top left right bottom anchor flexDirection flexGrow flexShrink flexWrap alignItems alignSelf justifyContent gap columnGap rowGap width height minWidth minHeight margin marginX marginY marginTop marginBottom marginLeft marginRight padding paddingX paddingY paddingTop paddingBottom paddingLeft paddingRight borderStyle borderColor borderDimColor backgroundColor overflow overflowX overflowY display mono blur',
}).map(([type, names]) => [type, new Set(['key', 'children', ...names.split(' ')])]));

/** Devtools' plan of a setup, for a fixture that does not answer it: the folder is not one the pane could build itself. */
function planned(respond) {
  return domain => {
    const q = domain.request, answer = respond(domain);
    if (!['setup-plan', 'organization-project-setup-plan'].includes(q.action) || answer?.status !== 'success' || Object.keys(answer.data || {}).length) return answer;
    const project = q.action !== 'setup-plan', folder = project ? '/repos/acme/organization-projects/planned' : `/repos/acme/code-repositories/planned-${q.repositoryUid}`;
    return success(q.action, { title: `Set up ${project ? 'Rates research' : 'the repository'} locally`, folder, note: project ? 'Your changes in existing folders are kept.' : undefined, facts: project
      ? [{ label: 'Folder', value: folder }, { label: 'Repositories', value: 'Pricing · main\nCurves · main' }]
      : [{ label: 'Folder', value: folder }, { label: 'Branch', value: q.branch }, ...(q.install ? [{ label: 'Dependencies', value: 'Installed after cloning' }] : [])] });
  };
}
function fixture(options = {}) {
  if (options.respond) options = { ...options, respond: planned(options.respond) };
  const stores = options.stores || new Map();
  // `tools` lists the MCP and agent tools; the fixed deployment, release and onboarding tools are recorded in `registered`.
  const hooks = [], calls = [], tools = [], registered = [], timers = [], env = new Map(Object.entries({HOME:'/fixture/home',...(options.env || {})}));
  // A host older than the Progress element hands out no Progress (`withoutProgress`).
  const elements = Object.fromEntries(['Box', 'Text', 'Button', 'Input', 'Select', 'Code', 'Markdown', 'Svg', 'Link', ...(options.withoutProgress ? [] : ['Progress'])].map(type => [type, props => {
    for (const name of Object.keys(props)) if (ELEMENT_PROPS[type] && props[name] !== undefined) assert.ok(ELEMENT_PROPS[type].has(name), `Claude refuses ${type} prop "${name}"`);
    if (type === 'Code' && props.wrap !== undefined) assert.equal(typeof props.wrap, 'string');
    if (type === 'Progress') { assert.ok(typeof props.label === 'string' && props.label.trim(), 'Progress needs a label'); assert.equal(props.value, undefined, 'a read has no known end'); }
    if (type === 'Select') assert.ok(props.options.length > 0 && props.options.length <= 64, 'Native Select supports 1–64 options');
    return { type, props };
  }]));
  let nextCalls = 0, draft = options.draft || '', hostSessionId = options.hostSessionId || 'session-1', now = 1000, cwd = options.cwd || '/work/repo';
  const spawns = [], prepares = [];
  const json = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const on = (event, matcher, hook) => {
    if (typeof matcher === 'function') { hook = matcher; matcher = {}; }
    const item = { event, matcher, hook }; hooks.push(item);
    return { catch(handler) { item.catch = handler; } };
  };
  const $ = {
    plugin: { root: '/plugin', name: 'mainsequence' },
    session: { cwd: async () => cwd, id: async () => hostSessionId, version: async () => ({ version: options.version || '2.1.295' }),
      ...(options.surfaces ? { surfaces: async () => options.surfaces } : {}) },
    // Values round-trip through JSON, as the engine's store file does; sessions given one `stores` share it.
    store: { get: async key => json(stores.has(key) ? stores.get(key) : key === 'settings' ? options.saved : key === 'mcp-environments' ? options.environments : undefined),
      set: async (key, value) => { stores.set(key, json(value)); calls.push({ store: key, value }); },
      delete: async key => { stores.delete(key); calls.push({ storeDelete: key }); }, keys: async () => [...stores.keys()] },
    prompt: { read: async () => ({ text: draft, cursor: draft.length }), fill: async value => { calls.push({ filled: value }); if (options.refuseFill) return { isFilled: false }; draft = value.text; return { isFilled: true, text: draft, cursor: draft.length }; }, submit: async value => { calls.push({ submitted: value }); return {}; }, suggest: async value => { calls.push({ suggested: value }); } },
    command: { register: async spec => { calls.push({ command: spec }); }, run: async spec => { calls.push({runCommand:spec}); return options.commandResult ? options.commandResult(spec) : {text:`Added ${spec.args} as a working directory for this session`}; } },
    ui: { resolve: () => elements, invalidate: () => {}, open: async spec => { calls.push({ pane: spec }); },
      toast: value => { calls.push({ toast: value }); }, notify: async (text, spec) => { calls.push({ notify: text, title: spec?.title }); return { isSent: false, reason: 'no-surface' }; }, ask: async () => options.ask || 'Run tool', status: value => { calls.push({ status: value }); } },
    tool: { register: async spec => { registered.push(spec); if (!['ms_deployment_status', 'ms_releases', 'ms_onboarding'].includes(spec.name)) tools.push(spec); return { tool: `mcp__mainsequence__${spec.name}` }; } },
    clock: { now: async () => now, after: (ms, callback) => { const timer = { ms, callback, once: true, cancel() { timer.cancelled = true; } }; timers.push(timer); return timer; }, every: (ms, callback) => { const timer = { ms, callback, cancel() { timer.cancelled = true; } }; timers.push(timer); return timer; } },
    env: { get: async key => env.get(key), set: async (key, value) => { value === undefined ? env.delete(key) : env.set(key, value); } },
    fs: { read: async () => JSON.stringify({ claudeAiOauth: { accessToken: 'secret-new-token', expiresAt: 1000000 } }) },
    process: {
      run: async () => ({ exitCode: 0, stdout: JSON.stringify({ claudeAiOauth: { accessToken: 'secret-new-token', expiresAt: 1000000 } }), stderr: '' }),
      spawn: input => {
        // Devtools' launcher gets MainSequence ready once per session; every worker then runs through it.
        if (input.argv[2] === '--prepare') {
          assert.deepEqual(input.argv, ['/bin/sh', '/plugin/runtime/mainsequence-run.sh', '--prepare', '/plugin/dist/claudeRunner.js']); prepares.push(input);
          // `wait` holds the launcher between its stderr (a download starting) and its answer.
          const answer = (options.prepare || (() => ({ stdout: 'node /fixture/node\n', code: 0 })))();
          const stream = (async function* () { if (answer.stderr) yield { stream: 'stderr', text: answer.stderr }; await answer.wait; if (answer.stdout) yield { stream: 'stdout', text: answer.stdout }; return { code: answer.code, signal: null }; })();
          stream.result = Promise.resolve(answer.wait).then(() => ({ code: answer.code, signal: null }));
          return stream;
        }
        assert.ok(input.input && !Object.hasOwn(input, 'stdin'));
        assert.deepEqual(input.argv, ['/bin/sh', '/plugin/runtime/mainsequence-run.sh', '/plugin/dist/claudeRunner.js']);
        spawns.push(input.cwd);
        assert.equal(input.cwd, cwd);
        const envelope = JSON.parse(input.input); calls.push(envelope);
        // A fixture may answer later, or never, as a worker that hangs.
        const answer = options.respond ? options.respond(envelope.request) : success(envelope.request.request.action, {});
        const stream = (async function* () {
          const result = await answer, line = JSON.stringify({ type: 'result', id: envelope.id, result }) + '\n';
          yield { stream: 'stderr', text: 'private-error-token' };
          yield { stream: 'stdout', text: JSON.stringify({ type: 'progress', id: envelope.id, message: 'Working' }) + '\n' + line.slice(0, 10) };
          yield { stream: 'stdout', text: line.slice(10) };
          return { code: 0, signal: null };
        })();
        stream.result = Promise.resolve({ code: 0, signal: null });
        return stream;
      },
    },
  };
  async function emit(event, value = {}) {
    let answer;
    for (const h of hooks.filter(h => h.event === event && Object.entries(h.matcher).every(([key, wanted]) => wanted instanceof RegExp ? wanted.test(value[key]) : wanted === value[key]))) {
      const next = async () => { nextCalls++; return { type: 'engine', ref: 1 }; };
      try { answer = await h.hook($, value, next); } catch (error) { if (!h.catch) throw error; answer = await h.catch($, value, next); }
    }
    return answer;
  }
  const pane = () => emit('ui.render', { surface: 'desktop', component: 'Pane', requestId: 'mainsequence', props: {} });
  const find = (tree, key) => { if (!tree || typeof tree !== 'object') return; if (tree.props?.key === key) return tree;
    for (const child of tree.props?.children || []) { const found = find(child, key); if (found) return found; } };
  const press = async key => { const node = find(await pane(), key); assert.ok(node, `Missing ${key}`); node.props.onPress(); await flush(); };
  const field = async (key, value) => { const node = find(await pane(), `field-${key}`); assert.ok(node, `Missing field ${key}`); node.props.onInput(value); await flush(); };
  /** Settings → Advanced → Workspace, opened the way a person opens it; an open section stays open. */
  const openWorkspace = async () => { if (!find(await pane(), 'toggle-workspace')) await press('tab-Settings'); if (!find(await pane(), 'field-baseDir')) await press('toggle-workspace'); };
  /** Runs the pending one-shot timers of these delays (the shared-state writers), as their time passing would. */
  const fire = async (...delays) => { for (const timer of timers.filter(t => t.once && !t.cancelled && !t.fired && delays.includes(t.ms))) { timer.fired = true; timer.callback(); } await flush(); };
  return { hooks, $, on, emit, pane, press, field, openWorkspace, fire, prepares, calls, tools, registered, timers, env, stores, find, get draft() { return draft; }, set draft(value) { draft = value; }, set hostSessionId(value) { hostSessionId = value; }, get nextCalls() { return nextCalls; }, get now() { return now; }, set now(value) { now = value; }, spawns, set cwd(value) { cwd = value; } };
}

test('one native pane has six sections, a status header with Settings and Activity, and no above-prompt launcher', async () => {
  const { register } = await load(); const f = fixture(); register(f.on); await f.emit('session.start', {surface:'desktop'});
  assert.equal(f.calls[0].command.name, 'ms');
  assert.equal(f.calls.some(c => c.pane), false, 'startup must not open a pane');
  const band = await f.emit('ui.render', { surface: 'desktop', component: 'AbovePrompt', props: {} });
  assert.deepEqual(band, { type: 'engine', ref: 1 });
  for (const tab of ['Home', 'Code', 'Projects', 'Agents', 'Tools', 'Settings', 'Activity', 'Home']) {
    await f.press(`tab-${tab}`); const tree = await f.pane();
    for (const name of ['Home', 'Code', 'Projects', 'Agents', 'Tools']) {
      const button = f.find(tree, `tab-${name}`);
      assert.equal(button.props.variant === 'primary', name === tab); assert.equal(!!button.props.dimColor, name !== tab);
    }
    assert.ok(f.find(tree, 'tab-Settings')); assert.ok(f.find(tree, 'tab-Activity')); assert.ok(f.find(tree, 'login'));
    for (const name of ['General', 'Repositories', 'Current-Repository', 'MCP', 'Accounts']) assert.equal(f.find(tree, `tab-${name}`), undefined);
    assert.equal(f.find(tree, 'more-tools'), undefined);
  }
  assert.deepEqual(await f.emit('ui.render', { surface: 'terminal', component: 'Pane', requestId: 'mainsequence', props: {} }), { type: 'engine', ref: 1 });
  await f.emit('command.run', { command: 'ms' }); assert.equal(f.calls.at(-1).pane.id, 'mainsequence');
});

test('Desktop footer launcher survives pane closure and preserves native controls without changing settings', async () => {
  const saved = { backend: 'https://saved.example', baseDir: '/saved/repos', legacy: { keep: true } };
  const { register } = await load(); const f = fixture({ saved }); register(f.on);
  await f.emit('session.start', { surface: 'desktop' });
  const settingsBefore = JSON.stringify(saved), callsBefore = f.calls.length;
  const footer = () => f.emit('ui.render', { surface: 'desktop', component: 'SessionMode', props: { modes: [] } });
  for (let attempt = 0; attempt < 2; attempt++) {
    const tree = await footer();
    assert.deepEqual(tree.props.children[0], { type: 'engine', ref: 1 });
    assert.match(JSON.stringify(tree), /MainSequence emblem/);
    const launcher = f.find(tree, 'mainsequence-launcher'); assert.ok(launcher);
    launcher.props.onPress(); await flush();
    assert.deepEqual(f.calls.findLast(c => c.pane).pane, { id: 'mainsequence', title: 'MainSequence', focus: true, closeOnEscape: true });
    await f.emit('ui.close', { id: 'mainsequence', origin: { kind: 'person' } });
    assert.ok(f.find(await footer(), 'mainsequence-launcher'));
  }
  assert.deepEqual(await f.emit('ui.render', { surface: 'terminal', component: 'SessionMode', props: { modes: ['focus'] } }), { type: 'engine', ref: 1 });
  // A desktop footer draw may start the session's own startup reads; it never writes settings or opens anything else.
  assert.equal(f.calls.slice(callsBefore).every(c => c.pane || String(c.store || c.storeDelete).startsWith('pane-open:') || ['plugin-version', 'workspace-preferences', 'auth-status', 'mcp-environments', 'mcp-list', 'mcp-catalog', 'mcp-discover', 'read-project-workspace'].includes(c.request?.request.action)), true);
  assert.equal(f.calls.some(savedValue), false);
  assert.equal(JSON.stringify(saved), settingsBefore);
  f.$.ui.open = async () => { throw new Error('private-host-error'); };
  f.find(await footer(), 'mainsequence-launcher').props.onPress(); await flush();
  assert.match(f.calls.at(-1).toast, /could not open/);
  assert.doesNotMatch(f.calls.at(-1).toast, /private-host-error/);
});

test('native forms run structured actions without model APIs; mutating actions require explicit confirmation', async () => {
  const { register } = await load(); const f = fixture(); register(f.on); await f.emit('session.start');
  await f.openWorkspace(); await f.field('backend', 'https://backend.example'); await f.press('auth-status');
  assert.deepEqual(f.calls.find(c => c.request?.request.action === 'auth-status' && c.request.request.check)?.request, { scope: 'devtools', request: { action: 'auth-status', backend: 'https://backend.example', check: true } });
  await f.press('tab-Code'); await f.press('code-open-session'); await f.field('root', '/work/selected');
  const before = f.calls.filter(c => c.request).length;
  await f.press('sync'); assert.equal(f.calls.filter(c => c.request).length, before);
  assert.ok(f.find(await f.pane(), 'tab-Code'), 'navigation stays visible while confirming');
  await f.press('dismiss-confirmation'); assert.equal(f.calls.filter(c => c.request).length, before);
  await f.press('sync'); await f.press('confirm-action');
  assert.deepEqual(f.calls.find(c => c.request?.request.action === 'sync').request.request, { action: 'sync', backend: 'https://backend.example', root: '/work/selected' });
  assert.equal(f.calls.filter(c => c.request).at(-1).request.request.action, 'status');
  assert.deepEqual(f.calls.filter(c => 'status' in c).map(c => c.status).slice(0, 2), ['MainSequence: 1 running', undefined]);
  await f.press('tab-Activity'); const tree = JSON.stringify(await f.pane());
  assert.doesNotMatch(tree, /private-error-token/); assert.match(tree, /sync completed/);
});

test('Pull image and Run locally call the repository SDK through devtools, and the panel builds nothing itself', async () => {
  const { register } = await load(); const f = fixture({ respond: domain => domain.request.action === 'run-locally'
    ? success('run-locally', { root: '/work/repo', resources: [{ key: 'daily-prices', kind: 'job' }, { key: 'docs-site', kind: 'static_site' }] }) : success(domain.request.action, {}) });
  register(f.on); await f.emit('session.start'); await f.press('tab-Code'); await f.press('code-open-session');
  await f.press('build-docker-env'); await f.press('confirm-action');
  const pull = f.calls.filter(c => c.request).at(-1).request;
  assert.equal(pull.scope, 'devtools'); assert.equal(pull.request.action, 'build-docker-env');
  // No image name, platform or digest is chosen here: the SDK decides the image.
  for (const key of ['image', 'platform', 'expectedDigest']) assert.equal(key in pull.request, false, key);
  await f.press('run-locally');
  const list = f.calls.filter(c => c.request).at(-1).request;
  assert.equal(list.scope, 'devtools'); assert.equal(list.request.action, 'run-locally'); assert.equal('key' in list.request, false);
  const tree = JSON.stringify(await f.pane());
  assert.match(tree, /daily-prices/); assert.match(tree, /Job/); assert.match(tree, /docs-site/); assert.match(tree, /Static site/);
  assert.match(tree, /mainsequence code-repository run-locally KEY/);
  assert.doesNotMatch(tree, /Review Docker build|Review container configuration|Container image|Docker platform/);
});

test('MCP tools register from the shared catalog with devtools\' names, use flattened hook arguments, and confirm each call', async () => {
  const { register } = await load();
  const rows = [{ resource_release_uid: 'release-1', name: 'Project', backend: 'https://backend.example', mcp_connection: { organization_environment_uid: 'env-1', organization_environment_name: 'Research' } }];
  const lookup = { name: 'lookup', inputSchema: { type: 'object', properties: { query: { type: 'string' } } } };
  const f = fixture({ respond: domain => {
    if (domain.request.action === 'mcp-environments') return success('mcp-environments',[{uid:'env-1',name:'Research'}]);
    if (domain.request.action === 'mcp-list') return success('mcp-list', rows);
    if (domain.request.action === 'mcp-catalog') return success('mcp-catalog', catalogData(rows, () => [lookup]));
    if (domain.request.action === 'mcp-tools') return success('mcp-tools', { tools: [lookup] });
    return success(domain.request.action, {});
  } });
  register(f.on); await f.emit('session.start'); await f.press('tab-Tools'); f.find(await f.pane(),'mcp-environment').props.onSelect('env-1'); await flush();
  assert.equal(f.tools.length, 1, 'the shared catalog and the forced read register one tool once');
  assert.equal(f.tools[0].name, devtools.projectToolName('https://backend.example', 'env-1', 'release-1', 'lookup'), 'the name devtools gives it, the same in every host');
  assert.deepEqual(f.tools[0].inputSchema, lookup.inputSchema);
  assert.deepEqual(f.calls.filter(c => c.request?.request.action === 'mcp-catalog').map(c => c.request.request.refresh), [undefined, 'force'], 'the shared catalog first, then a forced read');
  const full = 'mcp__mainsequence__' + f.tools[0].name;
  await f.emit('tool.call', { tool: full, tool_use_id: 'call-1', query: 'hello' });
  const call = f.calls.filter(c => c.request).at(-1).request.request;
  assert.equal(call.action, 'mcp-tool-call'); assert.deepEqual(call.arguments, { query: 'hello' });
  assert.deepEqual([call.backend, call.environmentUid, call.releaseUid, call.tool], ['https://backend.example', 'env-1', 'release-1', 'lookup'], 'the binding devtools returned');
  assert.match((await f.emit('tool.call', { tool: 'mcp__mainsequence__missing' })).deny, /no longer connected/);
});

test('MCP labels and tool descriptions use the release UID when display names are missing', async () => {
  const { register } = await load();
  for (const name of [undefined, '', '   ', null, 17, 'Named project']) {
    const connection = { resource_release_uid: 'release-1', name, backend: 'https://backend.example',
      mcp_connection: { organization_environment_uid: 'env-1', organization_environment_name: 'Research' } };
    const f = fixture({ respond: domain => {
      const action = domain.request.action;
      if (action === 'mcp-environments') return success(action, [{ uid: 'env-1', name: 'Research' }]);
      if (action === 'mcp-discover') return success(action, { count: 1, results: [{ ...connection, name: 'Discovered project' }] });
      if (action === 'mcp-list') return success(action, [connection]);
      if (action === 'mcp-catalog') return success(action, catalogData([connection], () => [{ name: 'lookup', inputSchema: { type: 'object' } }]));
      if (action === 'mcp-tools') return success(action, { tools: [{ name: 'lookup', inputSchema: { type: 'object' } }] });
      return success(action, {});
    } });
    register(f.on); await f.emit('session.start'); await f.press('tab-Tools');
    f.find(await f.pane(), 'mcp-environment').props.onSelect('env-1'); await flush();
    const display = name === 'Named project' ? name : 'Unnamed MCP';
    let tree = await f.pane();
    assert.equal(f.find(tree, 'mcp-open-release-1').props.label, display);
    assert.match(JSON.stringify(f.find(tree, 'mcp-connected-release-1')), /1 tools/);
    await f.press('tools-add'); tree = await f.pane();
    assert.match(JSON.stringify(f.find(tree, 'mcp-discovered-release-1')), /Discovered project/);
    assert.equal(f.find(tree, 'mcp-add-release-1'), undefined, 'an already connected release shows a badge, not Connect');
    await f.press('tools-back');
    assert.equal(f.tools.length, 1);
    // devtools labels a tool with the release's name, else its repository's name, else the release UID: the same text in every host.
    assert.equal(f.tools[0].description, `MainSequence ${name === 'Named project' ? name : 'release-1'} [Research]: lookup`);
    const tool = 'mcp__mainsequence__' + f.tools[0].name;
    assert.equal((await f.emit('tool.call', { tool, tool_use_id: 'call-1', query: 'value' })).isError, undefined);
    const request = f.calls.filter(call => call.request?.request.action === 'mcp-tool-call').at(-1).request.request;
    assert.equal(request.releaseUid, 'release-1'); assert.deepEqual(request.arguments, { query: 'value' });
  }
});

test('worker protocol rejects malformed result and cancellation closes the real stream', async () => {
  const { runWorker } = await load(); let closed = 0;
  const child = (async function* () { yield { stream: 'stdout', text: '{wrong}\n' }; return { code: 0 }; })();
  const originalReturn = child.return.bind(child); child.return = async value => { closed++; return originalReturn(value); };
  child.result = Promise.resolve({ code: 0 });
  const $ = { plugin: { root: '/plugin' }, process: { spawn: () => child }, clock: { after: () => ({ cancel() {} }) } };
  const result = await runWorker($, { cwd: '/work', fields: { nodePath: 'node' }, runtimeChoice: { kind: 'node', path: '/fixture/node' } }, { protocolVersion: 1, id: 'x', request: { scope: 'devtools', request: { action: 'status' } } }, {}, () => {});
  assert.equal(result.status, 'failure'); assert.equal(result.effects.state, 'partial-or-uncertain'); assert.equal(closed, 1);
  assert.equal(result.error.code, 'WORKER_PROTOCOL');
});

test('a worker that gives no answer says what failed and what fixes it, never what it wrote to stderr', async () => {
  const { runWorker } = await load();
  const run = async (pieces, exit, nodePath = '/usr/bin/node') => {
    const child = (async function* () { for (const piece of pieces) { if (piece instanceof Error) throw piece; yield piece; } return exit; })();
    child.result = Promise.resolve(exit);
    const $ = { plugin: { root: '/home/me/.claude/plugins/mainsequence' }, process: { spawn: () => child }, clock: { after: () => ({ cancel() {} }) } };
    return runWorker($, { cwd: '/work', fields: { nodePath } }, { protocolVersion: 1, id: 'x', request: { scope: 'devtools', request: { action: 'status' } } }, {}, () => {});
  };
  const secret = 'token=private-value';
  const cases = [
    [[new Error('spawn /opt/node ENOENT')], undefined, 'NODE_NOT_STARTED', /couldn't start Node\.js \("\/usr\/bin\/node"\).*Executable overrides → Node\.js executable.*command -v node/, false],
    [[{ stream: 'stderr', text: `Error: Cannot find module '/Users/me/dist/claudeRunner.js' ${secret}\n` }], { code: 1, signal: null }, 'WORKER_MISSING', /incomplete.*\/home\/me\/\.claude\/plugins\/mainsequence\/dist.*Reinstall MainSequence/, false],
    [[{ stream: 'stderr', text: `SyntaxError: Unexpected token '?' ${secret}\n` }], { code: 1, signal: null }, 'NODE_TOO_OLD', /older than Node 22.*\/usr\/bin\/node --version/, false],
    [[{ stream: 'stderr', text: `${secret}\n` }], { code: 3, signal: null }, 'WORKER_EXITED', /exited with code 3.*v22 or later/, true],
    [[], { code: null, signal: 'SIGKILL' }, 'WORKER_STOPPED', /stopped \(SIGKILL\)/, true],
    [[], { code: 0, signal: null }, 'WORKER_PROTOCOL', /without an answer.*new Code session/, true],
  ];
  for (const [pieces, exit, code, summary, uncertain] of cases) {
    const result = await run(pieces, exit);
    assert.equal(result.status, 'failure', code); assert.equal(result.error.code, code); assert.match(result.summary, summary);
    assert.equal(result.effects?.state === 'partial-or-uncertain', uncertain, `${code}: only a worker that ran may have changed something`);
    assert.doesNotMatch(JSON.stringify(result), /private-value|\/Users\/me/, `${code} keeps the child's stderr private`);
    assert.doesNotMatch(result.summary, /did not report a valid result/);
  }
});

test('a session Desktop moves out of its spare folder runs the worker in its own folder', async () => {
  const { register } = await load();
  // Desktop starts the engine as a spare in a temporary folder: session.start runs there, with no surface.
  const f = fixture({ cwd: '/home/me/.claude/spares/spare-1' }); register(f.on); await f.emit('session.start');
  // The claim moves the engine to the session's folder and Desktop deletes the spare's; nothing announces it.
  f.cwd = '/work/repo';
  await f.pane(); await flush(); await f.pane(); await flush();
  assert.ok(f.spawns.length > 0, 'opening the pane runs startup work');
  assert.deepEqual([...new Set(f.spawns)], ['/work/repo'], 'every worker starts in the session folder, never the spare one');
  assert.doesNotMatch(JSON.stringify(f.calls.filter(call => call.request)), /spare-1/, 'no request names the spare folder');
  assert.doesNotMatch(JSON.stringify(await f.pane()), /spare-1/, 'the pane shows the session folder');
});

test('a worker that cannot start because the session folder is gone says so, not that Node.js is missing', async () => {
  const { runWorker } = await load();
  const child = (async function* () { throw new Error("ENOENT: no such file or directory, posix_spawn '/usr/bin/node'"); })();
  child.result = Promise.resolve(undefined);
  const $ = { plugin: { root: '/plugin' }, process: { spawn: () => child }, clock: { after: () => ({ cancel() {} }) },
    session: { cwd: async () => '/work/deleted-worktree' }, fs: { exists: async path => path !== '/work/deleted-worktree' } };
  const result = await runWorker($, { cwd: '/work/deleted-worktree', fields: { nodePath: '/usr/bin/node' } },
    { protocolVersion: 1, id: 'x', request: { scope: 'devtools', request: { action: 'status' } } }, {}, () => {});
  assert.equal(result.error.code, 'SESSION_FOLDER_MISSING');
  assert.match(result.summary, /This session's folder \(\/work\/deleted-worktree\) no longer exists.*new Code session/);
  assert.doesNotMatch(result.summary, /Node\.js/);
  assert.notEqual(result.effects?.state, 'partial-or-uncertain', 'a worker that never ran changed nothing');
});

test('without Node.js the pane gets MainSequence\'s program once per session, shows the download, and runs every worker through the launcher', async () => {
  const { register } = await load();
  const program = '/fixture/home/Library/Application Support/MainSequenceCLI/programs/mainsequence-claude-v0.4.41-darwin-arm64/mainsequence-claude';
  let release; const wait = new Promise(resolve => { release = resolve; });
  const f = fixture({ prepare: () => ({ stderr: 'MainSequence: downloading MainSequence 0.4.41 for darwin-arm64 from https://github.com/example/releases/download/v0.4.41/mainsequence-claude-v0.4.41-darwin-arm64.tar.xz (once for this version, about 25 MB)…\n', wait, stdout: `program ${program}\n`, code: 0 }) });
  register(f.on); await f.emit('session.start', { surface: 'desktop' });
  await f.pane(); await flush(); await f.pane(); await flush();
  assert.equal(f.prepares.length, 1, 'startup and the pane share one preparation');
  assert.equal(f.spawns.length, 0, 'no worker starts before MainSequence is ready');
  let shown = JSON.stringify(await f.pane());
  assert.match(shown, /Downloading MainSequence for this machine \(once for this version\)/);
  assert.doesNotMatch(shown, /github\.com|darwin-arm64/, 'the launcher\'s own words stay private');
  release(); await settle();
  shown = JSON.stringify(await f.pane());
  assert.doesNotMatch(shown, /Downloading MainSequence/);
  assert.ok(f.spawns.length > 0, 'startup work ran');
  await f.press('tab-Settings'); await f.press('toggle-runtime');
  assert.match(JSON.stringify(await f.pane()), /Runs on.*MainSequence program .*mainsequence-claude-v0\.4\.41-darwin-arm64\/mainsequence-claude/, 'Settings names what MainSequence runs on');
  await f.press('tab-Projects'); await settle();
  assert.equal(f.prepares.length, 1, 'later work does not prepare again');
});

test('a machine with Node.js 22+ runs the worker on it: Settings names it and nothing is downloaded', async () => {
  const { register } = await load();
  const f = fixture({ prepare: () => ({ stdout: 'node /opt/homebrew/bin/node\n', code: 0 }) });
  register(f.on); await f.emit('session.start', { surface: 'desktop' });
  await f.pane(); await settle();
  assert.doesNotMatch(JSON.stringify(await f.pane()), /Downloading/);
  await f.press('tab-Settings'); await f.press('toggle-runtime');
  assert.match(JSON.stringify(await f.pane()), /Runs on.*Node\.js \/opt\/homebrew\/bin\/node/);
});

test('MainSequence that could not get ready is named in the header with Try again, and nothing runs until it is', async () => {
  const { register } = await load();
  let prepared = { stderr: 'MainSequence: could not download MainSequence from https://github.com/example/releases/download/v0.4.41/mainsequence-claude-v0.4.41-linux-x64.tar.xz. Check the connection, or install Node.js 22 or newer.\n', code: 127 };
  const f = fixture({ prepare: () => prepared }); register(f.on); await f.emit('session.start', { surface: 'desktop' });
  await f.pane(); await settle();
  let tree = await f.pane(), shown = JSON.stringify(tree);
  assert.match(shown, /MainSequence could not download its program for this machine\. Check the connection and try again, or install Node\.js 22 or newer/);
  assert.doesNotMatch(shown, /github\.com|linux-x64/);
  assert.ok(f.find(tree, 'runtime-retry'));
  assert.equal(f.spawns.length, 0, 'no worker starts');
  assert.equal(f.prepares.length, 1, 'a failed preparation is not retried behind the person\'s back');
  prepared = { stdout: 'program /fixture/program\n', code: 0 };
  await f.press('runtime-retry'); await settle();
  tree = await f.pane();
  assert.equal(f.find(tree, 'runtime-retry'), undefined);
  assert.doesNotMatch(JSON.stringify(tree), /could not download/);
  assert.equal(f.prepares.length, 2);
  assert.ok(f.spawns.length > 0, 'Try again runs the startup work');
});

test('a Node.js executable set in Settings runs the worker as is; empty or the old default "node" goes through the launcher', async () => {
  const { runWorker } = await load();
  const run = async nodePath => {
    const argvs = [];
    const $ = { plugin: { root: '/plugin' }, ui: { invalidate() {} }, clock: { after: () => ({ cancel() {} }) }, process: { spawn: input => {
      argvs.push(input.argv);
      const prepare = input.argv[2] === '--prepare';
      const child = (async function* () {
        yield { stream: 'stdout', text: prepare ? 'program /found/mainsequence-claude\n' : JSON.stringify({ type: 'result', id: 'x', result: success('status', {}) }) + '\n' };
        return { code: 0, signal: null };
      })();
      child.result = Promise.resolve({ code: 0, signal: null }); return child;
    } } };
    const state = { cwd: '/work', fields: { nodePath } };
    const result = await runWorker($, state, { protocolVersion: 1, id: 'x', request: { scope: 'devtools', request: { action: 'status' } } }, {}, () => {});
    assert.equal(result.status, 'success');
    return { argvs, state };
  };
  assert.deepEqual((await run('/custom/node')).argvs, [['/custom/node', '/plugin/dist/claudeRunner.js']]);
  for (const automatic of ['', 'node']) {
    const { argvs, state } = await run(automatic);
    assert.deepEqual(argvs, [['/bin/sh', '/plugin/runtime/mainsequence-run.sh', '--prepare', '/plugin/dist/claudeRunner.js'], ['/bin/sh', '/plugin/runtime/mainsequence-run.sh', '/plugin/dist/claudeRunner.js']]);
    assert.deepEqual(state.runtimeChoice, { kind: 'program', path: '/found/mainsequence-claude' });
  }
});

test('a launcher that can no longer get MainSequence ready during work says why in the header, never in its own words', async () => {
  const { runWorker } = await load();
  const child = (async function* () { yield { stream: 'stderr', text: 'MainSequence: the downloaded MainSequence program did not match its pinned SHA-256 and was discarded.\n' }; return { code: 127, signal: null }; })();
  child.result = Promise.resolve({ code: 127, signal: null });
  const $ = { plugin: { root: '/plugin' }, ui: { invalidate() {} }, process: { spawn: () => child }, clock: { after: () => ({ cancel() {} }) },
    session: { cwd: async () => '/work' }, fs: { exists: async () => true } };
  const state = { cwd: '/work', fields: { nodePath: '' }, runtimeChoice: { kind: 'program', path: '/gone/mainsequence-claude' } };
  const result = await runWorker($, state, { protocolVersion: 1, id: 'x', request: { scope: 'devtools', request: { action: 'status' } } }, {}, () => {});
  assert.equal(result.error.code, 'RUNTIME_UNAVAILABLE');
  assert.match(result.summary, /did not match its pinned checksum.*Try again/);
  assert.doesNotMatch(result.summary, /MainSequence: |SHA-256/);
  assert.equal(state.runtimeProblem, result.summary, 'the header shows it with Try again');
  assert.equal(state.runtimeChoice, null);
});

test('each launcher failure maps to a fixed message that never repeats the launcher\'s words', async () => {
  const { runtimeProblem } = await import(pathToFileURL(path.resolve(__dirname, '../manifests/claude/hooks/model.mjs')).href);
  const cases = [
    ['MainSequence: the downloaded MainSequence program did not match its pinned SHA-256 and was discarded.', /did not match its pinned checksum/],
    ['MainSequence: neither curl nor wget is available to download MainSequence.', /could not download its program/],
    ['MainSequence: this machine (Linux riscv64) has no Node.js 22 or newer, and MainSequence has no program for it. Install Node.js 22 or newer.', /has no program for the machine.*Install Node\.js 22 or newer/],
    ['MainSequence: this machine has no Node.js 22 or newer, and this build of the plugin comes without MainSequence\'s program. Install Node.js 22 or newer.', /comes without its program.*marketplace/],
    ['MainSequence: the downloaded MainSequence program does not run on this machine. Install Node.js 22 or newer.', /program does not run on the machine/],
    ['MainSequence: MAINSEQUENCE_NODE is /secret/path/node, which is not Node.js 22 or newer.', /MAINSEQUENCE_NODE does not point to Node\.js 22/],
    ['MainSequence: could not unpack the downloaded MainSequence program.', /could not unpack/],
    ['', /could not get ready/],
  ];
  for (const [stderr, message] of cases) {
    const text = runtimeProblem(stderr);
    assert.match(text, message, stderr); assert.doesNotMatch(text, /secret|riscv64|MainSequence: /);
  }
});

test('older bundled engines show a guard instead of running worker operations', async () => {
  const { register } = await load(); const f = fixture({ version: '2.1.285' }); register(f.on); await f.emit('session.start');
  assert.match(JSON.stringify(await f.pane()), /Update Claude Desktop/); assert.equal(f.calls.filter(c => c.request).length, 0);
});

test('repositories list remote and local copies as rows; setup opens a detail whose branch comes from the API', async () => {
  const { register } = await load(); let cloned = false;
  const f = fixture({ respond: domain => {
    const action = domain.request.action;
    if (action === 'repositories') return success(action, [{ uid: 'repo-1', code_repository_name: 'Real project', branches: [{ uid: 'branch-1', repository_branch: 'develop' }] },
      { uid: 'repo-2', code_repository_name: 'Local project', branches: [{ uid: 'branch-2', repository_branch: 'main' }, { uid: 'branch-3', repository_branch: 'next' }] }]);
    if (action === 'workspace-profile') return success(action, { organization: 'acme' });
    if (action === 'local-repositories') return success(action, [{ name: 'Local project', path: '/repos/acme/projects/Local project-repo-2', repositoryUid: 'repo-2', isGitRepository: true },
      ...(cloned ? [{ name: 'Real project', path: '/repos/acme/projects/Real project-repo-1', repositoryUid: 'repo-1', isGitRepository: true }] : [])]);
    if (action === 'setup') cloned = true;
    return success(action, {});
  } });
  register(f.on); await f.emit('session.start'); await f.openWorkspace(); await f.field('baseDir', '/repos'); await f.press('tab-Code');
  let tree = await f.pane();
  assert.ok(f.find(tree, 'code-session'), 'the session folder is listed first');
  assert.ok(f.find(tree, 'setup-repository-repo-1')); assert.equal(f.find(tree, 'open-repository-repo-1'), undefined);
  assert.ok(f.find(tree, 'open-repository-repo-2')); assert.match(JSON.stringify(f.find(tree, 'repository-repo-2')), /Local/);
  await f.press('code-filter-local'); tree = await f.pane(); assert.equal(f.find(tree, 'repository-repo-1'), undefined); assert.ok(f.find(tree, 'repository-repo-2'));
  await f.press('code-filter-all'); await f.press('setup-repository-repo-1');
  const choice = f.find(await f.pane(), 'repository-branch'); assert.equal(choice.props.value, 'develop');
  assert.equal(f.find(await f.pane(), 'setup').props.variant, 'primary');
  await f.press('setup'); await f.press('confirm-action');
  assert.equal(f.calls.find(c => c.request?.request.action === 'setup').request.request.branch, 'develop');
  tree = await f.pane(); assert.ok(f.find(tree, 'sync'), 'after setup the detail shows the local repository');
  assert.equal(f.calls.filter(c => c.request?.request.action === 'status').at(-1).request.request.root, '/repos/acme/projects/Real project-repo-1');
  await f.press('code-back'); assert.ok(f.find(await f.pane(), 'open-repository-repo-1'));
});

function checkoutFixture(stores, options = {}) {
  let picked = '';
  const identities = { '/work/repo': 'repo-1', '/elsewhere/ontology': 'repo-2', ...(options.identities || {}) };
  const f = fixture({ stores, respond: domain => {
    const q = domain.request, action = q.action;
    if (action === 'repositories') return success(action, [
      { uid: 'repo-1', code_repository_name: 'Pricing', code_repository_type: 'python', branches: [{ uid: 'b-1', repository_branch: 'main' }, { uid: 'b-2', repository_branch: 'develop' }] },
      { uid: 'repo-2', code_repository_name: 'Ontology', branches: [{ uid: 'b-3', repository_branch: 'main' }] },
      { uid: 'repo-3', code_repository_name: 'Backend', branches: [{ uid: 'b-4', repository_branch: 'main' }] }]);
    if (action === 'workspace-profile') return success(action, { organization: 'acme' });
    if (action === 'local-repositories') return success(action, { organizationRoot: '/repos/acme/code-repositories', items: [] });
    if (action === 'existing-folders') return success(action, { existing: q.paths.filter(folder => !(options.gone || []).includes(folder)) });
    if (action === 'identify-folder') {
      const uid = identities[q.root];
      return success(action, uid ? { root: q.root, matched: true, repositoryUid: uid, repositoryName: 'fixture', branch: 'feature/x', registeredBranch: 'main' } : { root: q.root, matched: false, reason: 'No repository matches.' });
    }
    if (action === 'status') return success(action, { project: { root: q.root, branch: 'feature/x', commit: 'abc1234', projectType: 'python' }, capabilities: [] });
    if (action === 'pick-folder') return success(action, { path: picked, cancelled: false });
    return success(action, {});
  } });
  f.pick = value => { picked = value; };
  f.requests = action => f.calls.filter(c => c.request?.request.action === action).map(c => c.request.request);
  return f;
}

test('checkouts anywhere on disk are matched by Git identity: the session folder stands for its repository and opened folders are remembered', async () => {
  const { register } = await load(); const stores = new Map(), backend = 'https://api.main-sequence.app';
  let f = checkoutFixture(stores); register(f.on); await f.emit('session.start');
  await f.openWorkspace(); await f.field('baseDir', '/repos'); await f.press('tab-Code');
  // The session folder is not under the repositories folder; the platform names its repository.
  const asked = f.requests('identify-folder');
  assert.equal(asked.length, 1); assert.equal(asked[0].root, '/work/repo'); assert.equal(asked[0].backend, backend);
  assert.deepEqual(asked[0].branches, ['main', 'develop'], 'registered branch names, most common first');
  let tree = await f.pane();
  assert.match(JSON.stringify(f.find(tree, 'code-session')), /Pricing.*This session.*Local/);
  assert.equal(f.find(tree, 'repository-repo-1'), undefined, 'the session row stands for its repository');
  assert.deepEqual(stores.get('repository-folders'), { [backend]: { 'repo-1': '/work/repo' } });
  await f.press('code-open-session');
  assert.equal(f.requests('status').at(-1).root, '/work/repo');
  assert.match(JSON.stringify(await f.pane()), /"Pricing"/, 'the detail names the repository');
  assert.equal(f.requests('identify-folder').length, 1, 'a known folder is not asked about again');

  // A repository with no known copy says where the pane looked and offers the folder you already have.
  await f.press('code-back');
  assert.equal(f.find(await f.pane(), 'setup-repository-repo-2').props.label, 'Set up');
  await f.press('setup-repository-repo-2'); tree = await f.pane();
  const page = JSON.stringify(tree);
  assert.match(page, /No copy found in \/repos\/acme\/code-repositories, in this session's folder or in folders you opened here\./);
  assert.equal(f.find(tree, 'setup').props.label, 'Set up locally');
  f.pick('/elsewhere/ontology'); await f.press('code-use-folder');
  assert.equal(f.requests('pick-folder').at(-1).purpose, 'repository');
  tree = await f.pane();
  assert.ok(f.find(tree, 'sync'), 'the chosen checkout opens as a local repository');
  assert.match(JSON.stringify(tree), /"Ontology"/);
  assert.equal(f.calls.some(c => c.toast), false, 'no mismatch to report');
  assert.deepEqual(stores.get('repository-folders'), { [backend]: { 'repo-1': '/work/repo', 'repo-2': '/elsewhere/ontology' } });
  await f.press('code-back'); tree = await f.pane();
  assert.match(JSON.stringify(f.find(tree, 'repository-repo-2')), /Local/);
  await f.press('open-repository-repo-2'); assert.equal(f.requests('status').at(-1).root, '/elsewhere/ontology');

  // A folder of another repository, or of none, is opened and the mismatch is explained.
  await f.press('code-back'); await f.press('setup-repository-repo-3');
  f.pick('/elsewhere/ontology'); await f.press('code-use-folder');
  assert.equal(f.calls.filter(c => c.toast).at(-1).toast, 'That folder is a checkout of Ontology, not Backend.');
  await f.press('code-back'); await f.press('setup-repository-repo-3');
  f.pick('/elsewhere/notes'); await f.press('code-use-folder');
  assert.match(f.calls.filter(c => c.toast).at(-1).toast, /could not be matched to Backend/);
  await f.press('code-back'); assert.ok(f.find(await f.pane(), 'setup-repository-repo-3'));

  // After a restart the saved folders are checked, not identified again; a folder that is gone is forgotten.
  f = checkoutFixture(stores, { gone: ['/elsewhere/ontology'] }); register(f.on); await f.emit('session.start');
  await f.openWorkspace(); await f.field('baseDir', '/repos'); await f.press('tab-Code');
  assert.deepEqual(f.requests('existing-folders').map(q => q.paths), [['/work/repo', '/elsewhere/ontology']]);
  assert.equal(f.requests('identify-folder').length, 0);
  tree = await f.pane();
  assert.match(JSON.stringify(f.find(tree, 'code-session')), /Pricing/);
  assert.ok(f.find(tree, 'setup-repository-repo-2'), 'the forgotten folder no longer marks Ontology as local');
  assert.deepEqual(stores.get('repository-folders'), { [backend]: { 'repo-1': '/work/repo' } });
});

test('setup always targets the repository whose page is open, even after the session folder was checked elsewhere', async () => {
  const { register } = await load(); const f = checkoutFixture(new Map()); register(f.on); await f.emit('session.start');
  await f.openWorkspace(); await f.field('baseDir', '/repos'); await f.press('tab-Code');
  await f.press('setup-repository-repo-2');
  // Checking this session's folder from Home names its repository (Pricing) as the operation target.
  await f.press('tab-Home'); await f.press('home-status');
  assert.equal(f.requests('status').at(-1).root, '/work/repo');
  await f.press('tab-Code'); await f.press('setup');
  const planned = f.requests('setup-plan'); assert.equal(planned.length, 1);
  assert.deepEqual([planned[0].repositoryUid, planned[0].branch, planned[0].baseDir, planned[0].install], ['repo-2', 'main', '/repos', false]);
  assert.match(f.find(await f.pane(), 'confirm-action') && JSON.stringify(await f.pane()), /"\/repos\/acme\/code-repositories\/planned-repo-2"/, 'the confirmation shows the whole path');
  assert.equal(f.requests('setup').length, 0, 'nothing runs before the person confirms');
  await f.press('confirm-action');
  const clone = f.requests('setup').at(-1);
  assert.equal(clone.repositoryUid, 'repo-2'); assert.equal(clone.branch, 'main'); assert.equal(clone.baseDir, '/repos');
});

test('canonical folders named after a branch UID by earlier tools count as local copies of their repository', async () => {
  const { register } = await load(); const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const branchFolder = `/repos/acme/projects/alpacaconnectors-${uid(21)}`, unknownFolder = `/repos/acme/projects/scratch-${uid(99)}`;
  const f = fixture({ respond: domain => {
    const q = domain.request, action = q.action;
    if (action === 'repositories') return success(action, [{ uid: uid(1), code_repository_name: 'alpaca-connectors', branches: [{ uid: uid(21), repository_branch: 'main' }] },
      { uid: uid(2), code_repository_name: 'Ontology', branches: [{ uid: uid(22), repository_branch: 'main' }] }]);
    if (action === 'workspace-profile') return success(action, { organization: 'acme' });
    // devtools' scan matches repository UIDs only, so neither folder carries one.
    if (action === 'local-repositories') return success(action, { organizationRoot: '/repos/acme/projects', items: [
      { name: `alpacaconnectors-${uid(21)}`, path: branchFolder, isGitRepository: true }, { name: `scratch-${uid(99)}`, path: unknownFolder, isGitRepository: true }] });
    if (action === 'identify-folder') return success(action, { root: q.root, matched: false });
    return success(action, {});
  } });
  register(f.on); await f.emit('session.start'); await f.openWorkspace(); await f.field('baseDir', '/repos'); await f.press('tab-Code');
  const tree = await f.pane();
  assert.match(JSON.stringify(f.find(tree, `repository-${uid(1)}`)), /Local/);
  await f.press(`open-repository-${uid(1)}`);
  assert.equal(f.calls.filter(c => c.request?.request.action === 'status').at(-1).request.request.root, branchFolder);
  await f.press('code-back');
  assert.equal(f.find(await f.pane(), `local-${branchFolder}`), undefined, 'not listed twice');
  assert.ok(f.find(await f.pane(), `local-${unknownFolder}`), 'a UUID that names no listed repository or branch stays a plain local folder');
  assert.ok(f.find(await f.pane(), `setup-repository-${uid(2)}`));
  assert.deepEqual(f.calls.filter(c => c.request?.request.action === 'identify-folder').map(c => c.request.request.root), ['/work/repo'], 'only the unknown session folder is asked about');
});

test('a session folder the platform does not recognize stays a plain folder and is asked about once', async () => {
  const { register } = await load(); const stores = new Map();
  const f = checkoutFixture(stores, { identities: { '/work/repo': '' } }); register(f.on); await f.emit('session.start');
  await f.openWorkspace(); await f.field('baseDir', '/repos'); await f.press('tab-Code');
  let tree = await f.pane();
  assert.match(JSON.stringify(f.find(tree, 'code-session')), /"repo".*This session/);
  for (const uid of ['repo-1', 'repo-2', 'repo-3']) assert.ok(f.find(tree, `setup-repository-${uid}`));
  await f.press('code-open-session'); await f.press('code-back'); await f.press('list-repositories');
  assert.equal(f.requests('identify-folder').length, 1);
  assert.equal(stores.has('repository-folders'), false);
  await f.press('code-filter-local'); assert.equal(f.find(await f.pane(), 'code-session'), undefined);
});

test('SDK update is unavailable unless fresh status explicitly supports and offers an update', async () => {
  const { register } = await load(); let supported = false;
  const f = fixture({ respond: domain => success(domain.request.action, { updateAvailable: true, updateSupported: supported }) });
  register(f.on); await f.emit('session.start'); await f.press('tab-Code'); await f.press('code-open-session');
  assert.equal(f.find(await f.pane(), 'update-sdk'), undefined); await f.press('sdk-status');
  assert.equal(f.find(await f.pane(), 'update-sdk'), undefined); supported = true; await f.press('sdk-status');
  assert.ok(f.find(await f.pane(), 'update-sdk')); await f.field('root', '/different');
  assert.equal(f.find(await f.pane(), 'update-sdk'), undefined);
});

const failure = (action, summary) => ({ schemaVersion: 1, action, status: 'failure', summary, error: { code: 'PROCESS_FAILED', message: summary } });
function pluginFixture(version, update = () => success('plugin-update', { running: '0.4.21', previous: '0.4.21', installed: '0.4.22', status: 'restart_required' })) {
  return fixture({ respond: ({ request: q }) => q.action === 'plugin-version' ? success(q.action, { running: '0.4.21', installed: '0.4.21', updateSupported: true, ...version() })
    : q.action === 'plugin-update' ? update() : success(q.action, {}) });
}
async function startPlugin(f) {
  const { register } = await load(); register(f.on); await f.emit('session.start', { surface: 'desktop' });
  for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
}
const pluginCalls = (f, action) => f.calls.filter(c => c.request?.request.action === action).length;

test('the header names the running version and installs a published update only after confirmation', async () => {
  const f = pluginFixture(() => ({ latest: '0.4.22', status: 'update_available' })); await startPlugin(f);
  let tree = await f.pane();
  assert.match(JSON.stringify(tree), /v0\.4\.21/);
  assert.equal(f.find(tree, 'plugin-update').props.label, 'Update to 0.4.22');
  await f.press('plugin-update');
  assert.equal(pluginCalls(f, 'plugin-update'), 0);
  assert.match(JSON.stringify(await f.pane()), /installs MainSequence 0\.4\.22\. This session keeps 0\.4\.21 until you start a new Code session/);
  await f.press('confirm-action');
  tree = await f.pane();
  assert.equal(pluginCalls(f, 'plugin-update'), 1); assert.equal(f.find(tree, 'plugin-update'), undefined);
  assert.match(JSON.stringify(tree), /0\.4\.22 installed · start a new Code session/);
  await f.press('tab-Activity'); assert.match(JSON.stringify(await f.pane()), /Update MainSequence plugin/);
});

test("without Claude's updater, or when it fails, the header shows the manual update steps", async () => {
  const unsupported = pluginFixture(() => ({ installed: null, latest: '0.4.22', status: 'update_available', updateSupported: false })); await startPlugin(unsupported);
  await unsupported.press('plugin-update');
  let tree = await unsupported.pane();
  assert.equal(unsupported.find(tree, 'confirm-action'), undefined); assert.equal(pluginCalls(unsupported, 'plugin-update'), 0);
  assert.match(JSON.stringify(tree), /refresh the mainsequence-desktop marketplace/);
  await unsupported.press('plugin-help-dismiss');
  assert.doesNotMatch(JSON.stringify(await unsupported.pane()), /refresh the mainsequence-desktop marketplace/);
  const failed = pluginFixture(() => ({ latest: '0.4.22', status: 'update_available' }), () => failure('plugin-update', 'Claude could not update MainSequence.'));
  await startPlugin(failed); await failed.press('plugin-update'); await failed.press('confirm-action');
  tree = await failed.pane();
  assert.match(JSON.stringify(tree), /Claude could not update MainSequence\..*refresh the mainsequence-desktop marketplace/);
  assert.ok(failed.find(tree, 'plugin-update'), 'the published update is still offered');
});

test('an unreachable catalog keeps the version with a manual check, and a later pane open re-checks', async () => {
  let reachable = false;
  const f = pluginFixture(() => reachable ? { latest: '0.4.21', status: 'current' } : { latest: null, status: 'unknown' }); await startPlugin(f);
  let tree = await f.pane();
  assert.match(JSON.stringify(tree), /v0\.4\.21/); assert.ok(f.find(tree, 'plugin-check'));
  reachable = true; await f.press('plugin-check');
  tree = await f.pane();
  assert.match(JSON.stringify(tree), /● Up to date/); assert.equal(f.find(tree, 'plugin-check'), undefined);
  await f.emit('command.run', { command: 'ms' }); await flush();
  assert.equal(pluginCalls(f, 'plugin-version'), 2, 'a pane open soon after the check does not repeat it');
  f.$.clock.now = async () => 1000 + 7 * 3_600_000;
  await f.emit('command.run', { command: 'ms' }); await flush();
  assert.equal(pluginCalls(f, 'plugin-version'), 3);
});


test('MainSequence login, renewal and logout remain available without touching Claude credentials or provider config', async () => {
  const { register } = await load(); let signedIn = false;
  const original = { CLAUDE_CODE_OAUTH_TOKEN: 'fixture-claude', ANTHROPIC_API_KEY: 'fixture-api', ANTHROPIC_BASE_URL: 'https://provider.example', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/existing' };
  const saved = { backend: 'https://backend.example', baseDir: '/repos', provider: { url: 'https://provider.example' }, claudeExecutable: '/old/unused' };
  const f = fixture({ env: original, saved, respond: domain => {
    if (domain.request.action === 'login') signedIn = true;
    if (domain.request.action === 'logout') signedIn = false;
    return success(domain.request.action, domain.request.action === 'auth-status' ? { authenticated: signedIn, username: 'fixture@example.test' } : {});
  } });
  f.$.env.set = f.$.fs.read = f.$.process.run = async () => assert.fail('Claude credential APIs must never be used');
  register(f.on); await f.emit('session.start'); await f.pane(); await flush();
  await f.press('login'); assert.match(JSON.stringify(await f.pane()), /fixture@example.test/);
  await f.press('tab-Settings'); await f.press('toggle-connection-actions'); await f.press('refresh-token');
  await f.press('logout'); await f.press('confirm-action'); assert.ok(f.find(await f.pane(), 'login')); assert.ok(f.find(await f.pane(), 'settings-login'));
  assert.equal(f.find(await f.pane(), 'save-settings'), undefined, 'settings are shared as they change, with no Save step');
  await f.openWorkspace(); await f.field('commandCenterUrl', 'https://cc.example'); await f.fire(800); const stored = f.calls.find(c => c.store === 'settings').value;
  assert.deepEqual(stored.provider, saved.provider); assert.equal(stored.claudeExecutable, saved.claudeExecutable); assert.equal(stored.commandCenterUrl, 'https://cc.example');
  for (const event of ['turn.start','turn.step','turn.complete','session.measure','classic.StopFailure']) assert.equal(f.hooks.some(h => h.event === event), false, event);
  await f.emit('session.end'); assert.deepEqual(Object.fromEntries(f.env), {HOME:'/fixture/home',...original});
  assert.ok(f.calls.filter(c => c.request).every(c => c.request.scope !== 'accounts'));
  assert.deepEqual(f.calls.filter(c => c.request?.request.action === 'login').map(c => c.request.scope), ['devtools']);
});

test('a first sign-in from Claude says the other MainSequence tools stay signed in', async () => {
  const { register } = await load();
  const f = fixture({ saved: { backend: 'https://backend.example', baseDir: '/repos' }, respond: domain =>
    success(domain.request.action, domain.request.action === 'auth-status' ? { authenticated: false, clientSignInRequired: true, username: 'Zoë' } : {}) });
  register(f.on); await f.emit('session.start'); await f.pane(); await flush();
  const first = /Claude has not signed in to MainSequence yet\. Sign in once from here; your other MainSequence tools stay signed in\./;
  assert.match(JSON.stringify(await f.pane()), first); assert.ok(f.find(await f.pane(), 'step-login'));
  assert.doesNotMatch(JSON.stringify(await f.pane()), /Signed in as|session ended/);
  await f.press('tab-Settings');
  assert.match(JSON.stringify(await f.pane()), first); assert.ok(f.find(await f.pane(), 'settings-login'));
});

test('Activity has useful empty state navigation, real operation results and collapsed details', async () => {
  const { register } = await load(); const f=fixture(); register(f.on); await f.emit('session.start');
  await f.press('tab-Activity'); assert.match(JSON.stringify(await f.pane()), /No activity yet/);
  await f.press('activity-mcp'); assert.ok(f.find(await f.pane(),'mcp-environments'));
  await f.press('tab-Settings'); await f.press('auth-status'); await f.press('tab-Activity');
  let tree=await f.pane(); assert.match(JSON.stringify(tree),/Check MainSequence connection/); assert.match(JSON.stringify(tree),/Completed/);
  assert.doesNotMatch(JSON.stringify(tree),/"type":"Code"/);
  await f.press('toggle-activity-' + f.calls.findLast(c=>c.request?.request.action==='auth-status').id); assert.match(JSON.stringify(await f.pane()),/"type":"Code"/);
});

test('startup reads existing MainSequence session without saving or rotating credentials', async () => {
  const {register}=await load(); const f=fixture({ respond: domain => success(domain.request.action, domain.request.action==='workspace-preferences' ? {backend:'https://saved.example',baseDir:'/existing/repos'} : {backend:'https://saved.example',authenticated:true,username:'saved@example.test'}) });
  register(f.on); await f.emit('session.start',{surface:'desktop'});
  for(const timer of f.timers.filter(t=>t.ms===0))timer.callback(); await flush();
  assert.match(JSON.stringify(await f.pane()),/saved@example.test/); await f.openWorkspace(); const tree=await f.pane();
  assert.equal(f.find(tree,'field-backend').props.value,'https://saved.example');
  assert.equal(f.find(tree,'field-baseDir').props.value,'/existing/repos');
  assert.equal(f.calls.some(savedValue),false);
  // The step card reads the onboarding checklist once at startup.
  assert.deepEqual(f.calls.filter(c=>c.request).map(c=>c.request.request.action),['plugin-version','workspace-preferences','auth-status','onboarding']);
  assert.equal(f.calls.find(c=>c.request?.request.action==='auth-status').request.request.check,false);
});

test('late repository results cannot restore a previous backend selection', async () => {
  const {register}=await load();const f=fixture();register(f.on);await f.emit('session.start');
  await f.openWorkspace(); await f.field('backend','https://old.example');
  const originalSpawn=f.$.process.spawn;let finish;
  f.$.process.spawn=input=>{ if (input.argv[2] === '--prepare') return originalSpawn(input);
    const envelope=JSON.parse(input.input);
    if(envelope.request.request.action!=='repositories')return originalSpawn(input);
    const gate=new Promise(resolve=>{finish=resolve});
    const stream=(async function*(){await gate;yield{stream:'stdout',text:JSON.stringify({type:'result',id:envelope.id,result:success('repositories',[{uid:'old',code_repository_name:'Old backend repository',branches:[]}])})+'\n'};})();
    stream.result=Promise.resolve({code:0});return stream;
  };
  await f.press('tab-Code');await f.openWorkspace();await f.field('backend','https://new.example');finish();await flush();
  f.$.process.spawn=originalSpawn;await f.press('tab-Code');
  assert.doesNotMatch(JSON.stringify(await f.pane()),/Old backend repository/);
});


test('actual defaults are editable before initialization and usable without saving even when login fails',async()=>{
 const {register}=await load();
 const f=fixture({respond:domain=>domain.request.action==='workspace-preferences'?success('workspace-preferences',{backend:'https://api.main-sequence.app',baseDir:'/fixture/home/mainsequence'}):{schemaVersion:1,action:domain.request.action,status:'failure',summary:'No saved session'}});
 register(f.on);await f.emit('session.start',{surface:'desktop'});await f.openWorkspace();
 let tree=await f.pane();assert.equal(f.find(tree,'field-backend').props.value,'https://api.main-sequence.app');assert.equal(f.find(tree,'field-backend').props.placeholder,'');assert.equal(f.find(tree,'field-baseDir').props.value,'/fixture/home/mainsequence');
 for(const timer of f.timers.filter(t=>t.ms===0))timer.callback();await flush();
 await f.press('auth-status');assert.equal(f.calls.filter(c=>c.request).at(-1).request.request.backend,'https://api.main-sequence.app');
 assert.equal(f.calls.some(savedValue),false);
});
test('saved and user-edited settings win over late defaults, with unknown saved fields retained',async()=>{
 const {register}=await load();const saved={backend:'https://existing.example',baseDir:'/existing',provider:{name:'keep'}};
 const f=fixture({saved,respond:d=>success(d.request.action,{backend:'https://discovered.example',baseDir:'/discovered'})});register(f.on);await f.emit('session.start',{surface:'desktop'});await f.openWorkspace();
 await f.field('baseDir','/edited');for(const timer of f.timers.filter(t=>t.ms===0))timer.callback();await flush();
 const tree=await f.pane();assert.equal(f.find(tree,'field-backend').props.value,saved.backend);assert.equal(f.find(tree,'field-baseDir').props.value,'/edited');
 assert.equal(f.calls.some(savedValue),false,'an edit settles before it is shared');await f.fire(800);
 const stored=f.calls.find(c=>c.store==='settings').value;assert.deepEqual(stored.provider,saved.provider);assert.equal(stored.baseDir,'/edited');assert.equal(stored.backend,saved.backend);
});
test('environment selection scopes tools and denies stale calls, including changes while awaiting confirmation',async()=>{
 const {register}=await load();let asks=0;let approve;
 const f=fixture({respond:d=>{
  const q=d.request;
  const rows=[{backend:'https://api.main-sequence.app',resource_release_uid:'release-'+q.environmentUid,name:'Same project',mcp_connection:{organization_environment_uid:q.environmentUid,organization_environment_name:q.environmentUid==='research'?'Research':'Production'}}];
  if(q.action==='mcp-environments')return success(q.action,[{uid:'research',name:'Research'},{uid:'production',name:'Production',isProduction:true}]);
  if(q.action==='mcp-list')return success(q.action,rows);
  if(q.action==='mcp-catalog')return success(q.action,catalogData(rows,()=>[{name:'lookup',inputSchema:{type:'object'}}]));
  if(q.action==='mcp-tools')return success(q.action,{tools:[{name:'lookup',inputSchema:{type:'object'}}]});
  return success(q.action,{count:0,results:[]});
 }});register(f.on);await f.emit('session.start');await f.press('tab-Tools');
 assert.equal(f.tools.length,0);
 f.find(await f.pane(),'mcp-environment').props.onSelect('research');await flush();
 const old='mcp__mainsequence__'+f.tools[0].name;
 assert.match(f.tools[0].description,/Research/);
 f.$.ui.ask=()=>{asks++;return new Promise(resolve=>{approve=resolve})};
 const pending=f.emit('tool.call',{tool:old,query:'hello'});await flush();
 f.find(await f.pane(),'mcp-environment').props.onSelect('production');await flush();approve('Run tool');
 assert.match((await pending).deny,/environment changed/);assert.match((await f.emit('tool.call',{tool:old})).deny,/no longer connected/);assert.equal(asks,1);
 assert.equal(f.calls.some(c=>c.request&&['mcp-call','mcp-tool-call'].includes(c.request.request.action)),false);
 assert.ok(f.calls.filter(c=>c.request&&['mcp-list','mcp-discover','mcp-tools','mcp-catalog'].includes(c.request.request.action)).every(c=>c.request.request.environmentUid));
 assert.equal(f.calls.some(c=>c.request?.request.action==='mcp-remove'),false);
 assert.equal(f.calls.filter(c=>c.store==='mcp-environments').at(-1).value['https://api.main-sequence.app'],'production');
});

test('saved MCP environment restores only its tools in a new session without changing General settings',async()=>{
 const {register}=await load();const backend='https://saved.example';
 const f=fixture({saved:{backend,baseDir:'/saved',provider:{keep:true}},environments:{[backend]:'research','https://other.example':'production'},respond:d=>{
  const q=d.request;
  if(q.action==='workspace-preferences')return success(q.action,{backend:'https://default.example',baseDir:'/default'});
  const rows=[{backend,resource_release_uid:'r',name:'Project',mcp_connection:{organization_environment_uid:'research',organization_environment_name:'Research'}}];
  if(q.action==='mcp-environments')return success(q.action,[{uid:'research',name:'Research'}]);
  if(q.action==='mcp-list')return success(q.action,rows);
  if(q.action==='mcp-catalog')return success(q.action,catalogData(rows,()=>[{name:'lookup',inputSchema:{type:'object'}}]));
  if(q.action==='mcp-tools')return success(q.action,{tools:[{name:'lookup',inputSchema:{type:'object'}}]});
  return success(q.action,{});
 }});register(f.on);await f.emit('session.start',{surface:'desktop'});for(const timer of f.timers.filter(t=>t.ms===0))timer.callback();await flush();
 assert.equal(f.tools.length,1);assert.match(f.tools[0].description,/Research/);assert.equal(f.calls.some(c=>c.store),false);
 await f.openWorkspace();assert.equal(f.find(await f.pane(),'field-backend').props.value,backend);
});

test('a folder chosen during startup survives preferences resolution without saving', async () => {
  const { register } = await load();
  const f = fixture({ respond: d => success(d.request.action, d.request.action === 'pick-folder'
    ? { path: '/chosen/repos' } : { backend: 'https://default.example', baseDir: '/default/repos' }) });
  register(f.on); await f.emit('session.start', { surface: 'desktop' }); await f.openWorkspace();
  await f.press('pick-base');
  for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback();
  await flush();
  assert.equal(f.find(await f.pane(), 'field-baseDir').props.value, '/chosen/repos');
  assert.equal(f.calls.some(savedValue), false);
});

test('Settings keeps Workspace folded under Advanced and still shows a folder that could not be saved', async () => {
  const { register } = await load();
  const f = fixture({ respond: d => d.request.action === 'workspace-folder' ? failure('workspace-folder', 'The settings file is read-only.')
    : success(d.request.action, d.request.action === 'pick-folder' ? { path: '/chosen/repos' } : { backend: 'https://default.example', baseDir: '/default/repos' }) });
  register(f.on); await f.emit('session.start', { surface: 'desktop' }); await f.press('tab-Settings');
  let tree = await f.pane();
  assert.ok(f.find(tree, 'settings-login') || f.find(tree, 'auth-status'), 'the account card comes first');
  assert.ok(f.find(tree, 'toggle-workspace'), 'Workspace is a section of Advanced');
  for (const key of ['field-baseDir', 'field-backend', 'field-commandCenterUrl', 'pick-base']) assert.equal(f.find(tree, key), undefined, `${key} stays folded`);
  assert.doesNotMatch(JSON.stringify(tree), /"Workspace"/, 'no separate Workspace card');
  await f.openWorkspace(); await f.press('pick-base'); await f.press('toggle-workspace');
  await f.fire(800, 300); await flush();
  tree = await f.pane();
  assert.equal(f.find(tree, 'field-baseDir'), undefined);
  assert.match(JSON.stringify(tree), /could not be saved for Codex and the mainsequence CLI: The settings file is read-only/);
});

test('late tool registration cannot replace the current environment tool map', async () => {
  const { register } = await load();
  const f = fixture({ respond: d => {
    const q = d.request;
    const rows = [{ backend: 'https://api.main-sequence.app', resource_release_uid: 'r', name: 'Project', mcp_connection: { organization_environment_uid: q.environmentUid, organization_environment_name: q.environmentUid === 'a' ? 'A' : 'B' } }];
    if (q.action === 'mcp-environments') return success(q.action, [{ uid: 'a', name: 'A' }, { uid: 'b', name: 'B' }]);
    if (q.action === 'mcp-list') return success(q.action, rows);
    if (q.action === 'mcp-catalog') return success(q.action, catalogData(rows, () => [{ name: 'lookup', inputSchema: { type: 'object' } }]));
    if (q.action === 'mcp-tools') return success(q.action, { tools: [{ name: 'lookup', inputSchema: { type: 'object' } }] });
    return success(q.action, {});
  } });
  const registerTool = f.$.tool.register;
  let finish;
  f.$.tool.register = async spec => {
    const result = await registerTool(spec);
    if (spec.description.includes('[A]')) await new Promise(resolve => { finish = resolve; });
    return result;
  };
  register(f.on); await f.emit('session.start'); await f.press('tab-Tools');
  f.find(await f.pane(), 'mcp-environment').props.onSelect('a'); await flush();
  f.find(await f.pane(), 'mcp-environment').props.onSelect('b'); await flush();
  finish(); await flush();
  assert.match((await f.emit('tool.call', { tool: 'mcp__mainsequence__' + f.tools[0].name })).deny, /no longer connected/);
  assert.equal((await f.emit('tool.call', { tool: 'mcp__mainsequence__' + f.tools[1].name })).isError, undefined);
  assert.equal(f.calls.filter(c => c.request?.request.action === 'mcp-tool-call').at(-1).request.request.environmentUid, 'b');
});

const agentId = n => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const agentEnvironment=agentId(1), agentUid=agentId(2), agentSession=agentId(3), agentTask=agentId(4), secondUid=agentId(6), secondSession=agentId(7);
async function agentFixture(options={}) {
  const account='agent-user@example.test';
  const agent={uid:agentUid,name:'Research assistant',description:'Explain portfolio risk',environmentUid:agentEnvironment,environmentName:'Research',repositoryBranch:'develop',runtimeState:'current',runtimeReleaseUid:agentId(5),responseKinds:['message','task'],skills:[{name:'Risk',description:'Explain exposure',examples:['Explain exposure']}],...options.agent};
  const agents=[agent,...(options.twoAgents?[{...agent,uid:secondUid,name:'CRM assistant',description:'Private CRM description'}]:[])];
  const f=fixture({...options,ask:options.ask||'Send',respond:domain=>{
    const r=domain.request, selected=agents.find(a=>a.uid===r.agentUid)||agent;
    const override=options.respond?.(r); if(override)return override;
    if(r.action==='workspace-preferences')return success(r.action,{backend:'https://platform.example',baseDir:'/repos'});
    if(r.action==='auth-status')return success(r.action,{authenticated:true,username:account});
    if(r.action==='mcp-environments')return success(r.action,[{uid:agentEnvironment,name:'Research'},{uid:agentId(9),name:'Production'}]);
    if(r.action==='mcp-list'||r.action==='mcp-discover')return success(r.action,[]);
    if(r.action==='agents-list')return success(r.action,{account,results:r.environmentUid===agentEnvironment?agents:[],count:r.environmentUid===agentEnvironment?agents.length:0});
    if(r.action==='agent-get')return success(r.action,{account,agent:selected});
    if(r.action==='agent-session')return success(r.action,{account,agent:selected,sessionUid:r.sessionUid|| (r.agentUid===secondUid?secondSession:agentSession)});
    if(r.action==='agent-readiness')return success(r.action,{account,agentUid:r.agentUid,sessionUid:r.sessionUid,ready:true});
    if(r.action==='agent-send')return success(r.action,{account,agent:selected,sessionUid:r.sessionUid,responseKind:r.responseKind,...(r.responseKind==='task'?{taskUid:agentTask,status:'working',terminal:false}:{message:`Reply from ${selected.name}`})});
    if(r.action.startsWith('agent-task-'))return success(r.action,{account,agent:selected,sessionUid:agentSession,responseKind:'task',taskUid:agentTask,status:'working',terminal:false});
    return success(r.action,{});
  }});
  const {register}=await load();register(f.on);await f.emit('session.start',{surface:'desktop'});
  f.timers.find(t=>t.ms===0).callback();await flush();await f.press('tab-Agents');
  f.find(await f.pane(),'mcp-environment').props.onSelect(agentEnvironment);await flush();
  f.agent=agent; f.tool=kind=>'mcp__mainsequence__'+f.tools.findLast(t=>t.name.startsWith(`ms_agent_${kind}_`)).name;
  f.startTalk=async(uid=agentUid)=>{await f.press(`agent-talk-${uid}`);await flush();};
  f.send=(message='My own question',uid=agentUid)=>f.emit('command.run',{command:'ms',args:`agent ${uid} ${message}`,origin:{kind:'composer'}});
  return f;
}
function delayRequest(f,action,uid) {
 const original=f.$.process.spawn;let release;
 f.$.process.spawn=input=>{ if (input.argv[2] === '--prepare') return original(input);
  const envelope=JSON.parse(input.input),r=envelope.request.request;
  if(r.action!==action || (uid&&r.agentUid!==uid))return original(input);
  const gate=new Promise(resolve=>{release=resolve}), child=original(input);
  const stream=(async function*(){await gate;for await(const chunk of child)yield chunk;})();stream.result=child.result;return stream;
 };
 return ()=>{assert.ok(release,'request started');release();};
}
const iconImage = pose => ({ source: `<svg xmlns="http://www.w3.org/2000/svg"><text>${pose}</text></svg>`, stillSource: `<svg xmlns="http://www.w3.org/2000/svg"><text>${pose}-still</text></svg>`, animated: true });
const iconResponse = r => r.action === 'agent-icons' ? success(r.action, { environmentUid: r.environmentUid, account: 'agent-user@example.test',
  icons: Object.fromEntries(r.agentUids.map(uid => [uid, { images: { idle: iconImage('idle'), ...(r.includePoses ? { thinking: iconImage('thinking'), error: iconImage('error') } : {}) }, toolPoses: {}, posesLoaded: r.includePoses }])) }) : undefined;
const svgNodes = tree => !tree || typeof tree !== 'object' ? [] : [...(tree.type === 'Svg' ? [tree] : []), ...(tree.props?.children || []).flatMap(svgNodes)];

test('agent icons appear in list, details, composer activity and historical command output with shared caching', async () => {
 const f = await agentFixture({ respond: iconResponse });
 assert.ok(svgNodes(await f.pane()).some(node => node.props.width === 20 && node.props.source.includes('idle')));
 await f.press(`agent-details-${agentUid}`);
 assert.ok(svgNodes(await f.pane()).some(node => node.props.width === 32));
 await f.press('agents-back'); await f.startTalk();
 const mediaCalls = f.calls.filter(call => call.request?.request.action === 'agent-icons').length;
 await f.startTalk(); assert.equal(f.calls.filter(call => call.request?.request.action === 'agent-icons').length, mediaCalls);
 const finish = delayRequest(f, 'agent-send'), pending = f.send(); await flush();
 let footer = await f.emit('ui.render', { component: 'AbovePrompt', surface: 'desktop', props: {} });
 assert.ok(svgNodes(footer).some(node => node.props.source.includes('thinking') && node.props.isInteractive === false));
 const row = await f.emit('ui.render', { component: 'ToolUse', surface: 'desktop', props: { tool: f.tool('send'), isRunning: true } });
 assert.ok(svgNodes(row).some(node => node.props.source.includes('thinking')));
 finish(); const reply = await pending;
 const historical = await f.emit('ui.render', { component: 'CommandOutput', surface: 'desktop', props: { command: 'ms', text: reply.text } });
 assert.ok(svgNodes(historical).some(node => node.props.source.includes('idle-still') && !node.props.isInteractive));
 const prefixed = await f.emit('ui.render', { component: 'CommandOutput', surface: 'desktop', props: { command: 'ms', text: `mainsequence: ${reply.text}` } });
 assert.ok(svgNodes(prefixed).some(node => node.props.source.includes('idle-still')));
 assert.equal((await f.emit('ui.render', { component: 'CommandOutput', surface: 'desktop', props: { command: 'ms', text: `other-plugin: ${reply.text}` } })).type, 'engine');
 assert.equal((await f.emit('ui.render', { component: 'CommandOutput', surface: 'desktop', props: { command: 'other', text: reply.text } })).type, 'engine');
 assert.doesNotMatch(JSON.stringify(await f.emit('ui.render', { component: 'ToolUse', surface: 'terminal', props: { tool: f.tool('send'), isRunning: true } })), /idle|thinking/);
 await f.press('tab-Activity'); assert.doesNotMatch(JSON.stringify(await f.pane()), /agent-icons|idle-still|thinking-still/);
});

test('media avoids text truncation, is never persisted and cannot survive an environment change', async () => {
 const longSource = `<svg xmlns="http://www.w3.org/2000/svg"><!--${'x'.repeat(20000)}--></svg>`;
 const f = await agentFixture({ respond: r => {
   const result = iconResponse(r); if (result) for (const icon of Object.values(result.data.icons)) icon.images.idle.source = longSource;
   return result;
 } });
 assert.ok(svgNodes(await f.pane()).some(node => node.props.source === longSource));
 assert.doesNotMatch(JSON.stringify([...f.stores.values()]), /<svg|data:image/);
 const finish = delayRequest(f, 'agent-icons'); await f.press('agents-refresh');
 f.find(await f.pane(), 'mcp-environment').props.onSelect(agentId(9)); await flush(); finish(); await flush();
 assert.equal(svgNodes(await f.pane()).filter(node => node.props.source === longSource).length, 0);
 assert.equal(f.find(await f.emit('ui.render', { component: 'AbovePrompt', surface: 'desktop', props: {} }), 'agent-chat-activity'), undefined);
});

test('icon delivery failure leaves Talk and direct messaging available', async () => {
 const f = await agentFixture({ respond: r => r.action === 'agent-icons' ? { ...success(r.action), status: 'failure', summary: 'Optional media unavailable' } : undefined });
 await f.startTalk(); assert.match((await f.send()).text, /Reply from Research/);
 assert.ok(f.find(await f.pane(), `agent-talk-${agentUid}`));
});

test('failed media revalidation retains a displayed icon', async () => {
 let unavailable = false;
 const f = await agentFixture({ respond: r => {
   const result = iconResponse(r);
   if (unavailable && result) for (const icon of Object.values(result.data.icons)) icon.images.idle = null;
   return result;
 } });
 unavailable = true; await f.press('agents-refresh');
 assert.ok(svgNodes(await f.pane()).some(node => node.props.source.includes('<text>idle</text>')));
});

test('agent icons are re-checked every ten minutes while Agents is shown, with the held ETag, and only changed ones are redrawn', async () => {
 // The backend's icon for the agent: a tag and an image. The fixture answers a held tag with "unchanged".
 let tag = '"tag-one"', image = iconImage('one');
 const media = [];
 const f = await agentFixture({ respond: r => {
   if (r.action !== 'agent-icons') return undefined;
   media.push(r);
   return success(r.action, { environmentUid: r.environmentUid, account: 'agent-user@example.test', icons: Object.fromEntries(r.agentUids.map(uid =>
     r.known?.[uid] === tag ? [uid, { images: {}, toolPoses: {}, etag: tag, unchanged: true, posesLoaded: false }]
       : [uid, { images: { idle: image, ...(r.includePoses ? { thinking: iconImage('one-thinking') } : {}) }, toolPoses: {}, etag: tag, posesLoaded: r.includePoses }])) });
 } });
 const shown = async () => svgNodes(await f.pane()).find(node => node.props.width === 20)?.props.source;
 assert.ok((await shown()).includes('<text>one</text>'));
 assert.equal(media.length, 1); assert.equal(media[0].known, undefined, 'the first read holds no tag'); assert.equal(media[0].refresh, undefined);
 const poll = () => f.timers.filter(t => t.ms === 600000 && !t.cancelled);
 const tick = async () => { f.now += 600000; poll()[0].callback(); await flush(); };
 const track = timer => { const cancel = timer.cancel; timer.cancel = () => { timer.cancelled = true; cancel(); }; return timer; };
 assert.equal(poll().length, 1, 'one re-check timer while the Agents list is shown'); track(poll()[0]);
 // Unchanged: the held tag goes out, the drawn icon stays, nothing is redrawn from an empty record.
 await tick();
 assert.equal(media.length, 2); assert.deepEqual(media[1].known, { [agentUid]: '"tag-one"' }); assert.equal(media[1].includePoses, false);
 assert.ok((await shown()).includes('<text>one</text>'));
 // Changed in Command Center: the next re-check gets the new image and tag, and the pane redraws it.
 tag = '"tag-two"'; image = iconImage('two');
 await tick();
 assert.deepEqual(media[2].known, { [agentUid]: '"tag-one"' });
 assert.ok((await shown()).includes('<text>two</text>'));
 await tick();
 assert.deepEqual(media[3].known, { [agentUid]: '"tag-two"' }, 'the new tag is held from then on');
 assert.ok((await shown()).includes('<text>two</text>'));
 // A failed re-check keeps the drawn icon and its tag.
 const unavailable = f.$.process.spawn; f.$.process.spawn = input => { if (input.argv[2] === '--prepare') return unavailable(input); const envelope = JSON.parse(input.input); if (envelope.request.request.action !== 'agent-icons') return unavailable(input);
   const line = JSON.stringify({ type: 'result', id: envelope.id, result: { schemaVersion: 1, action: 'agent-icons', status: 'failure', summary: 'Optional media unavailable' } }) + '\n';
   const stream = (async function* () { yield { stream: 'stdout', text: line }; return { code: 0, signal: null }; })(); stream.result = Promise.resolve({ code: 0, signal: null }); return stream; };
 await tick(); assert.ok((await shown()).includes('<text>two</text>')); f.$.process.spawn = unavailable;
 // The timer follows the section and the pane: another section or a closed pane stops it; Agents brings it back.
 await f.press('tab-Tools'); assert.equal(poll().length, 0, 'no re-check off the Agents section');
 await f.press('tab-Agents'); assert.equal(poll().length, 1); track(poll()[0]);
 await f.emit('ui.close', { id: 'mainsequence', origin: { kind: 'person' } }); assert.equal(poll().length, 0, 'no re-check while the pane is closed');
 await f.pane(); assert.equal(poll().length, 1, 'reopening the pane on Agents resumes it'); track(poll()[0]);
 // Refresh re-lists and re-checks at once, regardless of age; Details loads poses without a tag.
 const before = media.length; await f.press('agents-refresh');
 assert.ok(media.length > before); assert.deepEqual(media.at(-1).known, { [agentUid]: '"tag-two"' }); assert.equal(media.at(-1).refresh, true, 'Refresh reads past the shared cache');
 await f.press(`agent-details-${agentUid}`); assert.equal(media.at(-1).includePoses, true); assert.equal(media.at(-1).known, undefined);
 assert.ok(svgNodes(await f.pane()).some(node => node.props.width === 32 && node.props.source.includes('<text>two</text>')));
 // No tag or image is persisted, and an environment change ends the re-check.
 assert.doesNotMatch(JSON.stringify([...f.stores.values()]), /tag-two|<svg/);
 await f.press('agents-back'); f.find(await f.pane(), 'mcp-environment').props.onSelect(agentId(9)); await flush();
 assert.equal(poll().length, 0, 'an environment without agents has nothing to re-check');
});

test('Talk resolves a session and prefills an editable draft with no auto-send or introduction',async()=>{
 const f=await agentFixture({draft:'What is the exposure?'});
 assert.doesNotMatch(JSON.stringify(await f.pane()),/Explain portfolio risk/);
 await f.press(`agent-details-${agentUid}`);assert.match(JSON.stringify(await f.pane()),/Explain portfolio risk/);await f.press('agents-back');
 await f.startTalk();assert.equal(f.draft,'/ms @research-assistant What is the exposure?');
 assert.equal(f.calls.filter(c=>c.submitted||c.suggested).length,0);
 assert.equal(f.calls.filter(c=>c.request?.request.action==='agent-send').length,0);
 const opened=f.calls.find(c=>c.request?.request.action==='agent-session').request.request;
 assert.match(opened.handleId,/^claude_[a-f0-9]+_.*_default$/);assert.equal(opened.expectedAccount,'agent-user@example.test');assert.equal(opened.parentSessionUid,undefined);
 await f.startTalk();assert.equal(f.draft,'/ms @research-assistant What is the exposure?');assert.equal(f.calls.filter(c=>c.request?.request.action==='agent-session').length,1);
 f.$.ui.ask=async()=>{throw new Error('Explicit user submission must not ask twice')};
 assert.match((await f.send('Only my message')).text,/Reply from Research/);
 const sent=f.calls.find(c=>c.request?.request.action==='agent-send').request.request;
 assert.equal(sent.message,'Only my message');assert.equal(sent.sessionUid,agentSession);assert.equal(sent.handleId,undefined);
 assert.equal(f.tools.some(t=>t.name.includes('introduce')),false);
});
test('draft retargeting keeps its text; unrelated slash commands and refused filling are preserved',async()=>{
 const f=await agentFixture({twoAgents:true,draft:'Keep\nall my text'});await f.startTalk();await f.startTalk(secondUid);
 assert.equal(f.draft,'/ms @crm-assistant Keep\nall my text');
 f.draft='/review something';await f.startTalk();assert.equal(f.draft,'/review something');
 const blocked=await agentFixture({refuseFill:true,draft:'Keep this'});await blocked.startTalk();assert.equal(blocked.draft,'Keep this');assert.match(blocked.calls.at(-1).toast,/could not fill/);
 assert.equal(blocked.calls.some(c=>c.submitted),false);
});
test('preparation and waiting affect only the correct card; changing selection keeps the original request valid',async()=>{
 const f=await agentFixture({twoAgents:true});const finishOpen=delayRequest(f,'agent-session',agentUid);
 await f.startTalk();let tree=await f.pane();assert.match(JSON.stringify(f.find(tree,`agent-status-${agentUid}`)),/Opening session/);assert.equal(f.find(tree,`agent-status-${secondUid}`),undefined);assert.equal(f.find(tree,`agent-talk-${agentUid}`).props.label,'Talk');assert.equal(f.find(tree,`agent-talk-${secondUid}`).props.label,'Talk');
 await f.startTalk(secondUid);finishOpen();await flush();assert.equal(f.draft,'/ms @crm-assistant ');
 await f.startTalk(agentUid);const finish=delayRequest(f,'agent-send',agentUid);const pending=f.send('Wait for this');await flush();
 await f.startTalk(secondUid);tree=await f.pane();assert.match(JSON.stringify(f.find(tree,`agent-${agentUid}`)),/Waiting for agent/);assert.doesNotMatch(JSON.stringify(f.find(tree,`agent-${secondUid}`)),/Waiting for agent/);
 assert.match((await f.send('Other agent',secondUid)).text,/CRM assistant/);finish();assert.match((await pending).text,/Research assistant/);
 const saved=Object.values(f.stores.get('agent-conversations-session-1'));assert.equal(saved.length,2);assert.deepEqual(new Set(saved.map(x=>x.sessionUid)),new Set([agentSession,secondSession]));
});
test('model tools still require approval and keep task operations scoped to their own conversation',async()=>{
 const f=await agentFixture({twoAgents:true});await f.startTalk();const send=f.tool('send'),wait=f.tool('wait');
 f.$.ui.ask=async()=> 'Go back';assert.match((await f.emit('tool.call',{tool:send,message:'Analyze A',responseKind:'task'})).deny,/cancelled/);
 f.$.ui.ask=async()=> 'Send';await f.emit('tool.call',{tool:send,message:'Analyze A',responseKind:'task'});
 await f.startTalk(secondUid);
 assert.match((await f.emit('tool.call',{tool:wait,taskUid:agentId(99)})).deny,/this conversation/);
 await f.emit('tool.call',{tool:wait,taskUid:agentTask,afterSequence:2});assert.equal(f.calls.filter(c=>c.request).at(-1).request.request.agentUid,agentUid);
});
test('environment and host-session changes invalidate old prepared commands and tool approvals',async()=>{
 const f=await agentFixture();await f.startTalk();const tool=f.tool('send');let approve;
 f.$.ui.ask=()=>new Promise(resolve=>{approve=resolve});const pending=f.emit('tool.call',{tool,message:'Hello',responseKind:'message'});await flush();
 f.find(await f.pane(),'mcp-environment').props.onSelect(agentId(9));await flush();approve('Send');assert.match((await pending).deny,/changed/);
 assert.match((await f.send()).text,/no longer active/);assert.equal(f.calls.filter(c=>c.request?.request.action==='agent-send').length,0);
 const other=await agentFixture();await other.startTalk();other.hostSessionId='new-host-chat';assert.match((await other.send()).text,/no longer active/);
});
test('uncertain sends survive reload and never replay, but the existing session can be resolved',async()=>{
 const stores=new Map(),respond=r=>r.action==='agent-send'?{schemaVersion:1,action:r.action,status:'failure',summary:'Connection interrupted',effects:{state:'partial-or-uncertain'}}:null;
 const f=await agentFixture({stores,respond});await f.startTalk();await f.send();assert.match((await f.send('Retry')).text,/uncertain/);
 const reopened=await agentFixture({stores,respond});await reopened.startTalk();assert.match((await reopened.send('Again')).text,/uncertain/);
 assert.equal(reopened.calls.filter(c=>c.request?.request.action==='agent-send').length,0);assert.equal(reopened.calls.filter(c=>c.request?.request.action==='agent-session').length,1);
 assert.doesNotMatch(JSON.stringify([...stores]),/My own question|accessToken|refreshToken/);
});
test('reload resumes each agent session and deterministic handles recover the original default mapping',async()=>{
 const stores=new Map(),first=await agentFixture({stores,twoAgents:true,hostSessionId:agentId(80)});await first.startTalk();await first.startTalk(secondUid);
 const reopened=await agentFixture({stores,twoAgents:true,hostSessionId:agentId(80)});await reopened.startTalk();await reopened.startTalk(secondUid);
 assert.deepEqual(reopened.calls.filter(c=>c.request?.request.action==='agent-session').map(c=>c.request.request.sessionUid),[agentSession,secondSession]);
 const recovered=await agentFixture({hostSessionId:agentId(80)});await recovered.startTalk();
 const handle=f=>f.calls.find(c=>c.request?.request.action==='agent-session').request.request.handleId;
 assert.equal(handle(first),handle(recovered));assert.ok(handle(first).includes(agentId(80)));
 const another=await agentFixture({hostSessionId:agentId(81)});await another.startTalk();assert.notEqual(handle(first),handle(another));
});
test('a late response cannot overwrite an explicitly restarted agent conversation',async()=>{
 const f=await agentFixture();await f.startTalk();const finish=delayRequest(f,'agent-send',agentUid);const pending=f.send();await flush();
 await f.press(`agent-details-${agentUid}`);await f.press('agent-new-conversation');await f.press('confirm-action');
 const replacement=JSON.stringify(f.stores.get('agent-conversations-session-1'));finish();await pending;assert.equal(JSON.stringify(f.stores.get('agent-conversations-session-1')),replacement);
 const handles=f.calls.filter(c=>c.request?.request.action==='agent-session').map(c=>c.request.request.handleId);assert.notEqual(handles[0],handles[1]);
});
test('empty, invalid and non-text commands never send; direct plugin commands require confirmation',async()=>{
 const f=await agentFixture();await f.startTalk();await f.send('');await f.emit('command.run',{command:'ms',args:'agent wrong text'});
 assert.match((await f.emit('prompt.submit',{text:`/ms agent ${agentUid} question`,attachments:[{type:'image'}]})).drop,/text only/);
 f.$.ui.ask=async()=> 'Go back';assert.match((await f.emit('command.run',{command:'ms',args:`agent ${agentUid} text`,origin:{kind:'plugin',name:'other'}})).text,/cancelled/);
 assert.equal(f.calls.filter(c=>c.request?.request.action==='agent-send').length,0);
});
test('duplicate submissions to the same agent are refused while its request is pending',async()=>{
 const f=await agentFixture();await f.startTalk();const finish=delayRequest(f,'agent-send');const pending=f.send();await flush();
 assert.match((await f.send()).text,/already running/);finish();await pending;assert.equal(f.calls.filter(c=>c.request?.request.action==='agent-send').length,1);
});
test('failed resolution and tool registration can retry without any message or introduction',async()=>{
 const f=await agentFixture();const register=f.$.tool.register;f.$.tool.register=async()=>{throw new Error('host not ready')};await f.startTalk();assert.match(JSON.stringify(await f.pane()),/needs attention/);
 f.$.tool.register=register;await f.startTalk();assert.equal(f.draft,'/ms @research-assistant ');assert.equal(f.calls.filter(c=>c.submitted||c.request?.request.action==='agent-send').length,0);
 const unavailable=await agentFixture({respond:r=>r.action==='agent-session'?{schemaVersion:1,action:r.action,status:'failure',summary:'Model configuration required'}:null});await unavailable.startTalk();
 assert.equal(unavailable.draft,'');assert.match(unavailable.calls.at(-1).toast,/Model configuration/);
});


test('returning to an agent that is still opening makes it the final selection without duplicate allocation', async () => {
 const f=await agentFixture({twoAgents:true}); const finish=delayRequest(f,'agent-session',agentUid);
 await f.startTalk(); await f.startTalk(secondUid); await f.startTalk(agentUid); finish(); await flush();
 assert.equal(f.draft,'/ms @research-assistant ');
 assert.match(JSON.stringify(f.find(await f.pane(),`agent-status-${agentUid}`)),/Agent ready/);
 assert.equal(f.calls.filter(c=>c.request?.request.action==='agent-session'&&c.request.request.agentUid===agentUid).length,1);
 const message='  Keep leading spaces\nand a second line  '; await f.send(message);
 assert.equal(f.calls.filter(c=>c.request?.request.action==='agent-send').at(-1).request.request.message,message);
});

test('Talk preserves the current draft while readiness waits, then fills once without submission',async()=>{
 const f=await agentFixture({draft:'Keep my question',twoAgents:true});const finish=delayRequest(f,'agent-readiness',agentUid);
 await f.startTalk();assert.equal(f.draft,'Keep my question');
 assert.match(JSON.stringify(f.find(await f.pane(),`agent-status-${agentUid}`)),/Checking agent/);
 assert.equal(f.find(await f.pane(),`agent-status-${secondUid}`),undefined);
 assert.equal(f.calls.some(c=>c.filled||c.submitted||c.request?.request.action==='agent-send'),false);
 assert.match((await f.send()).text,/still being prepared|no longer active/);
 f.draft='Keep my edited question';finish();await flush();
 assert.equal(f.draft,'/ms @research-assistant Keep my edited question');
 assert.equal(f.calls.filter(c=>c.filled).length,1);assert.equal(f.calls.some(c=>c.submitted),false);
});
test('late ready cannot replace another selected agent; resumed Talk checks again',async()=>{
 const f=await agentFixture({twoAgents:true});const finish=delayRequest(f,'agent-readiness',agentUid);
 await f.startTalk();await f.startTalk(secondUid);finish();await flush();
 assert.equal(f.draft,'/ms @crm-assistant ');
 await f.startTalk(secondUid);
 assert.equal(f.calls.filter(c=>c.request?.request.action==='agent-readiness'&&c.request.request.agentUid===secondUid).length,2);
 await f.send('Only my text',secondUid);
 assert.equal(f.calls.findLast(c=>c.request?.request.action==='agent-send').request.request.waitForReady,true);
});
test('readiness failure and cancellation preserve drafts and never make them sendable',async()=>{
 const failure=await agentFixture({draft:'Untouched',respond:r=>r.action==='agent-readiness'?{schemaVersion:1,action:r.action,status:'failure',summary:'Agent unavailable. No message was sent.'}:null});
 await failure.startTalk();assert.equal(failure.draft,'Untouched');assert.ok(failure.find(await failure.pane(),`agent-prepare-retry-${agentUid}`));
 assert.equal(failure.calls.some(c=>c.filled||c.submitted),false);
 const f=await agentFixture({draft:'Keep cancelled draft'});const finish=delayRequest(f,'agent-readiness');await f.startTalk();
 await f.press(`agent-prepare-cancel-${agentUid}`);finish();await flush();
 assert.equal(f.draft,'Keep cancelled draft');assert.equal(f.calls.some(c=>c.filled||c.submitted),false);
 assert.match(JSON.stringify(await f.pane()),/preparation cancelled/);
});
test('environment change during readiness never fills a stale draft',async()=>{
 const f=await agentFixture({draft:'Unchanged'});const finish=delayRequest(f,'agent-readiness');await f.startTalk();
 f.find(await f.pane(),'mcp-environment').props.onSelect(agentId(9));await flush();finish();await flush();
 assert.equal(f.draft,'Unchanged');assert.equal(f.calls.some(c=>c.filled||c.submitted),false);
});

test('session renewal belongs to Settings and never appears in Code or Projects',async()=>{
 const f=await agentFixture();await f.press('tab-Settings');
 await f.press('toggle-connection-actions');assert.ok(f.find(await f.pane(),'refresh-token'));
 for(const tab of ['Code','Projects','Home']){await f.press(`tab-${tab}`);assert.equal(f.find(await f.pane(),'refresh-token'),undefined);}
 await f.press('tab-Settings');assert.ok(f.find(await f.pane(),'refresh-token'));
});

test('agent defaults appear beneath the name without exposing or changing provider configuration',async()=>{
 const f=await agentFixture({agent:{defaults:{provider:'anthropic',model:'claude-sonnet-test',thinking:'high'}}});
 assert.match(JSON.stringify(f.find(await f.pane(),`agent-defaults-${agentUid}`)),/anthropic · claude-sonnet-test · high/);
 await f.press(`agent-details-${agentUid}`);
 assert.match(JSON.stringify(f.find(await f.pane(),`agent-defaults-${agentUid}`)),/claude-sonnet-test · high/);
 const missing=await agentFixture();assert.equal(missing.find(await missing.pane(),`agent-defaults-${agentUid}`),undefined,'absent defaults draw nothing');
 assert.doesNotMatch(JSON.stringify(await missing.pane()),/Not configured/);
 assert.equal(f.calls.some(c=>c.request?.request.action==='agent-send'||c.request?.request.action==='agent-session'),false);
});

test('opening the named workspace attaches both saved memberships, retries failures, and ignores unrelated sessions',async()=>{
  const {register}=await load(); const {workspaceBinding}=await import('../manifests/claude/hooks/workspace.mjs');
  const w={root:'/repos/project/Ontology',backend:'https://fixture.example',projectUid:projectId(1),environmentUid:projectId(2),name:'Ontology',repositories:[
    {repositoryUid:projectId(3),branchUid:projectId(4),name:'Ontology',branch:'main',path:'/repos/project/repositories/Ontology'},
    {repositoryUid:projectId(7),branchUid:projectId(8),name:'OntologyBackend',branch:'main',path:'/repos/project/repositories/OntologyBackend'}]};
  const stores=new Map([[`project-workspace:${w.root}`,workspaceBinding(w)]]);let fail=true;
  const f=fixture({cwd:w.root,stores,respond:({request:q})=>success(q.action,q.action==='read-project-workspace'?w:{}),commandResult:spec=>({text:fail&&spec.args.endsWith('OntologyBackend')?'Path was not found.':`Added ${spec.args} as a working directory for this session`})});
  register(f.on);await f.emit('session.start',{surface:'desktop'});for(const timer of f.timers.filter(t=>t.ms===0))timer.callback();await flush();
  assert.deepEqual(f.calls.filter(c=>c.runCommand).map(c=>c.runCommand.args),w.repositories.map(r=>r.path));
  assert.ok(f.find(await f.pane(),'workspace-attach-retry'));fail=false;await f.press('workspace-attach-retry');
  assert.equal(f.calls.filter(c=>c.runCommand).length,3);assert.equal(f.calls.filter(c=>c.runCommand).at(-1).runCommand.args,w.repositories[1].path);
  assert.equal(f.find(await f.pane(),'workspace-attach-retry'),undefined);assert.match(JSON.stringify(await f.pane()),/Ontology: 2 repository checkouts attached/);
  assert.match(JSON.stringify(f.find(await f.pane(),'section-content')),/Ontology: 2 repository checkouts attached/,'Home keeps the result');
  await f.press('tab-Settings');assert.doesNotMatch(JSON.stringify(await f.pane()),/repository checkouts attached/,'other views do not repeat it');await f.press('tab-Home');
  assert.equal(f.calls.some(c=>c.submitted),false);
  const unrelated=fixture({stores});register(unrelated.on);await unrelated.emit('session.start',{surface:'desktop'});for(const timer of unrelated.timers.filter(t=>t.ms===0))timer.callback();await flush();
  assert.equal(unrelated.calls.some(c=>c.runCommand),false);
});
test('attachment rejects covered descendants and unconfirmed native command results',async()=>{
  const {attachProjectRepositories}=await load();
  const w={root:'/p/Ontology',backend:'https://fixture.example',projectUid:'p',environmentUid:'e',name:'Ontology',repositories:[{path:'/p/repos/ontology',name:'Ontology',branch:'main'}]};
  for(const text of ['', 'Path /p/repos/ontology was not found.', '/p/repos/ontology is inside the current working directory /p']) {
    const attached=new Set();await assert.rejects(attachProjectRepositories({command:{run:async()=>({text})}},w,attached,()=>true,()=>{}),/could not attach/);assert.equal(attached.size,0);
  }
});
test('changed workspace membership is never automatically attached',async()=>{
  const {register}=await load(),{workspaceBinding}=await import('../manifests/claude/hooks/workspace.mjs');
  const w={root:'/p/Ontology',backend:'https://fixture.example',projectUid:'p',environmentUid:'e',name:'Ontology',repositories:[{path:'/p/repos/ontology',name:'Ontology',branch:'main',repositoryUid:'r',branchUid:'b'}]};
  const stores=new Map([[`project-workspace:${w.root}`,workspaceBinding(w)]]);
  const f=fixture({cwd:w.root,stores,respond:({request:q})=>success(q.action,q.action==='read-project-workspace'?{...w,repositories:[{...w.repositories[0],path:'/p/repos/other'}]}:{})});
  register(f.on);await f.emit('session.start',{surface:'desktop'});for(const timer of f.timers.filter(t=>t.ms===0))timer.callback();await flush();
  assert.equal(f.calls.some(c=>c.runCommand),false);assert.match(JSON.stringify(await f.pane()),/membership changed/);
});

test('Home shows next steps until sign-in, environment and folder are settled, then session status on request', async () => {
  const { register } = await load(); let signedIn = false;
  const f = fixture({ env: { HOME: '' }, respond: d => {
    const q = d.request;
    if (q.action === 'workspace-preferences') return success(q.action, { backend: 'https://api.main-sequence.app' });
    if (q.action === 'login') signedIn = true;
    if (q.action === 'auth-status') return success(q.action, { authenticated: signedIn, username: 'home@example.test' });
    if (q.action === 'mcp-environments') return success(q.action, [{ uid: 'env-1', name: 'Research' }]);
    if (q.action === 'status') return success(q.action, { project: { root: '/work/repo', branch: 'main', commit: 'abcdef1234', projectType: 'python' }, capabilities: [] });
    if (q.action === 'sdk-status') return success(q.action, { installed: '1.8.2', latest: '1.9.0', updateAvailable: true, updateSupported: true });
    if (q.action === 'pick-folder') return success(q.action, { path: '/chosen' });
    return success(q.action, { count: 0, results: [] });
  } });
  register(f.on); await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
  let tree = await f.pane(); assert.ok(f.find(tree, 'step-login')); assert.ok(f.find(tree, 'step-folder')); assert.equal(f.find(tree, 'step-row-environment'), undefined);
  assert.ok(f.find(tree, 'login'), 'header offers sign-in'); assert.equal(f.find(tree, 'mcp-environment'), undefined);
  await f.press('step-login'); tree = await f.pane(); assert.equal(f.find(tree, 'step-login'), undefined); assert.ok(f.find(tree, 'step-row-environment'));
  assert.match(JSON.stringify(tree), /home@example.test/);
  // Signing in loads the environments: the step asks for a choice, with no Load button.
  assert.equal(f.find(tree, 'step-environments'), undefined); f.find(tree, 'mcp-environment').props.onSelect('env-1'); await flush();
  await f.press('step-folder'); tree = await f.pane(); assert.equal(f.find(tree, 'step-row-environment'), undefined); assert.equal(f.find(tree, 'step-folder'), undefined);
  assert.equal(f.find(tree, 'step-login'), undefined);
  assert.equal(f.calls.some(c => c.request?.request.action === 'status'), false, 'status is not spawned until requested');
  await f.press('home-status'); tree = await f.pane();
  assert.match(JSON.stringify(tree), /"Branch".*"main"/); assert.match(JSON.stringify(tree), /1\.8\.2 → 1\.9\.0 available/); assert.ok(f.find(tree, 'home-update-sdk'));
  assert.match(JSON.stringify(f.find(tree, 'tab-Activity')), /Activity/);
  assert.ok(f.find(tree, 'recent-' + f.calls.find(c => c.request?.request.action === 'status').id));
});

test('the header blocks Projects, Agents and Tools until an environment is chosen, without hiding navigation', async () => {
  const { register } = await load();
  const f = fixture({ respond: d => success(d.request.action, d.request.action === 'auth-status' ? { authenticated: true, username: 'u' } : d.request.action === 'mcp-environments' ? [{ uid: 'env-1', name: 'Research' }] : {}) });
  register(f.on); await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
  for (const tab of ['Projects', 'Agents', 'Tools']) {
    await f.press(`tab-${tab}`); const tree = await f.pane();
    assert.match(JSON.stringify(tree), /Choose an organization environment/); assert.ok(f.find(tree, 'tab-Home'));
    assert.equal(f.find(tree, 'tools-add'), undefined); assert.equal(f.find(tree, 'field-agentSearch'), undefined); assert.equal(f.find(tree, 'field-projectSearch'), undefined);
  }
  f.find(await f.pane(), 'mcp-environment').props.onSelect('env-1'); await flush();
  const tree = await f.pane(); assert.doesNotMatch(JSON.stringify(tree), /Choose an organization environment/); assert.ok(f.find(tree, 'tools-add'));
});

test('Tools lists connections as rows, adds MCPs through search with confirmation, and keeps the explorer under Advanced', async () => {
  const { register } = await load(); const connected = [];
  const f = fixture({ respond: d => {
    const q = d.request;
    const rows = () => connected.map(uid => ({ resource_release_uid: uid, name: `MCP ${uid}`, backend: 'https://api.main-sequence.app', mcp_connection: { organization_environment_uid: 'env-1', organization_environment_name: 'Research' } }));
    const lookup = { name: 'lookup', description: 'Find things', inputSchema: { type: 'object' } };
    if (q.action === 'mcp-environments') return success(q.action, [{ uid: 'env-1', name: 'Research' }]);
    if (q.action === 'mcp-list') return success(q.action, rows());
    if (q.action === 'mcp-catalog') return success(q.action, catalogData(rows(), () => [lookup]));
    if (q.action === 'mcp-discover') return success(q.action, { count: 2, results: ['r1', 'r2'].map(uid => ({ resource_release_uid: uid, name: `MCP ${uid}`, mcp_connection: { organization_environment_uid: 'env-1' } })) });
    if (q.action === 'mcp-add') connected.push(q.releaseUid);
    if (q.action === 'mcp-remove') connected.splice(connected.indexOf(q.releaseUid), 1);
    if (q.action === 'mcp-tools') return success(q.action, { tools: [lookup] });
    return success(q.action, {});
  } });
  register(f.on); await f.emit('session.start'); await f.press('tab-Tools'); f.find(await f.pane(), 'mcp-environment').props.onSelect('env-1'); await flush();
  let tree = await f.pane(); assert.match(JSON.stringify(tree), /No MCPs connected/); assert.equal(f.find(tree, 'mcp-call'), undefined);
  await f.press('tools-add'); tree = await f.pane(); assert.ok(f.find(tree, 'mcp-add-r1')); assert.ok(f.find(tree, 'mcp-add-r2'));
  await f.press('mcp-add-r2'); assert.equal(f.calls.some(c => c.request?.request.action === 'mcp-add'), false);
  assert.match(JSON.stringify(await f.pane()), /Connect MCP r2 in Research/);
  await f.press('confirm-action');
  assert.equal(f.calls.find(c => c.request?.request.action === 'mcp-add').request.request.releaseUid, 'r2');
  assert.equal(f.tools.length, 1, 'tools register after connecting');
  tree = await f.pane(); assert.equal(f.find(tree, 'mcp-add-r2'), undefined); assert.ok(f.find(tree, 'mcp-add-r1'));
  await f.press('tools-back'); tree = await f.pane(); assert.ok(f.find(tree, 'mcp-connected-r2')); assert.match(JSON.stringify(f.find(tree, 'mcp-connected-r2')), /1 tools/);
  await f.press('mcp-open-r2'); tree = await f.pane(); assert.ok(f.find(tree, 'tool-lookup')); assert.equal(f.find(tree, 'mcp-call'), undefined);
  await f.press('toggle-tools-advanced'); tree = await f.pane(); assert.ok(f.find(tree, 'mcp-call')); assert.ok(f.find(tree, 'mcp-register'));
  await f.press('tools-back'); await f.press('mcp-remove-r2'); await f.press('confirm-action');
  assert.equal(f.calls.find(c => c.request?.request.action === 'mcp-remove').request.request.releaseUid, 'r2');
  assert.match(JSON.stringify(await f.pane()), /No MCPs connected/);
});

test('/ms @handle <message> names the receiving agent, bare and keyword forms are refused, and example questions prefill the draft', async () => {
  const f = await agentFixture({ draft: 'Keep this' }); await f.startTalk(); assert.equal(f.draft, '/ms @research-assistant Keep this');
  assert.match((await f.emit('command.run', { command: 'ms', args: 'What is my exposure?', origin: { kind: 'composer' } })).text, /\/ms @research-assistant <message>/, 'a bare message names the prepared handles');
  assert.match((await f.emit('command.run', { command: 'ms', args: '@research-assistant What is my exposure?', origin: { kind: 'composer' } })).text, /Reply from Research/);
  assert.equal(f.calls.filter(c => c.request?.request.action === 'agent-send').at(-1).request.request.message, 'What is my exposure?');
  assert.match((await f.emit('command.run', { command: 'ms', args: 'agent not-a-uid hello', origin: { kind: 'composer' } })).text, /Name the agent/);
  assert.equal(f.calls.filter(c => c.request?.request.action === 'agent-send').length, 1);
  await f.press(`agent-details-${agentUid}`); await f.press(`agent-example-${agentUid}-0`);
  assert.equal(f.draft, '/ms @research-assistant Explain exposure'); assert.equal(f.calls.some(c => c.submitted), false);
  const band = await f.emit('ui.render', { surface: 'desktop', component: 'AbovePrompt', props: {} });
  assert.ok(f.find(band, 'agent-switch')); f.find(band, 'agent-switch').props.onPress(); await flush();
  assert.equal(f.calls.at(-1).pane.focus, true); assert.equal(f.find(await f.pane(), `agent-talk-${agentUid}`).props.variant, 'primary');
  const taskOnly = await agentFixture({ agent: { responseKinds: ['task'] } }); await taskOnly.startTalk(); assert.equal(taskOnly.draft, '/ms task @research-assistant ');
  assert.equal((await taskOnly.emit('command.run', { command: 'ms', args: 'task @research-assistant Analyze', origin: { kind: 'composer' } })).text.includes('Task'), true);
  const fresh = await agentFixture(); assert.match((await fresh.emit('command.run', { command: 'ms', args: '@research-assistant hello', origin: { kind: 'composer' } })).text, /choose Talk/);
  assert.equal(fresh.calls.some(c => c.request?.request.action === 'agent-send'), false);
});

test('restored panes initialize without session.start and repeated startup never opens the pane', async () => {
  const { register } = await load(); const f = fixture(); register(f.on);
  assert.match(JSON.stringify(await f.pane()), /Loading MainSequence/);
  await flush();
  assert.ok(f.find(await f.pane(), 'tab-Home'));
  await f.emit('session.start', {surface:'desktop'});
  await f.emit('session.start', {surface:'desktop'});
  assert.equal(f.calls.filter(c => c.command).length, 1);
  assert.equal(f.calls.some(c => c.pane), false);
});

test('render faults show a retry screen and recover without replaying actions', async () => {
  const { register } = await load(); const f = fixture(); register(f.on); await f.emit('session.start');
  await f.press('tab-Tools');
  const requests = f.calls.filter(c => c.request).length;
  await f.emit('ui.fault', {surface:'desktop', component:'Pane', requestId:'mainsequence', phase:'draw', element:'Svg'});
  assert.ok(f.find(await f.pane(), 'retry-pane'));
  await f.press('retry-pane');
  assert.ok(f.find(await f.pane(), 'mcp-environments'));
  assert.equal(f.calls.filter(c => c.request).length, requests);
  const resolve = f.$.ui.resolve;
  f.$.ui.resolve = () => ({...resolve(), Svg() { throw new Error('private-render-error'); }});
  assert.ok(f.find(await f.pane(), 'retry-pane'));
  assert.doesNotMatch(JSON.stringify(await f.pane()), /private-render-error/);
  f.$.ui.resolve = resolve;
  await f.press('retry-pane');
  assert.ok(f.find(await f.pane(), 'tab-Tools'));
});

test('failed startup can be retried without leaving an empty pane', async () => {
  const { register } = await load(); const f = fixture(); register(f.on);
  const get = f.$.store.get;
  f.$.store.get = async () => { throw new Error('private-store-error'); };
  await f.emit('session.start', {surface:'desktop'});
  assert.ok(f.find(await f.pane(), 'retry-pane'));
  f.$.store.get = get;
  await f.press('retry-pane');
  assert.ok(f.find(await f.pane(), 'tab-Home'));
  assert.equal(f.calls.some(c => c.pane), false);
});

async function setupFixture() {
  const { register } = await load();
  const f = fixture({ respond: d => success(d.request.action,
    d.request.action === 'repositories' ? ['a', 'b'].map(uid => ({uid, code_repository_name: `Repo ${uid}`, branches:[{repository_branch:'main'},{repository_branch:'develop'}]}))
      : d.request.action === 'local-repositories' ? [] : d.request.action === 'setup' ? {root:'/repos/a'} : {}) });
  register(f.on); await f.emit('session.start'); await f.openWorkspace(); await f.field('baseDir', '/repos'); await f.press('tab-Code');
  await f.press('setup-repository-a');
  f.find(await f.pane(), 'repository-branch').props.onSelect('main'); await flush();
  const original = f.$.process.spawn;
  let finish;
  f.$.process.spawn = input => { if (input.argv[2] === '--prepare') return original(input);
    const envelope = JSON.parse(input.input);
    if (envelope.request.request.action !== 'setup') return original(input);
    f.calls.push(envelope);
    let done; const result = new Promise(resolve => { done = resolve; });
    let complete; const gate = new Promise(resolve => { complete = resolve; });
    const stream = (async function* () {
      yield {stream:'stdout', text:JSON.stringify({type:'progress', id:envelope.id, message:'Cloning Repo a…'})+'\n'};
      const answer = await gate;
      yield {stream:'stdout', text:JSON.stringify({type:'result', id:envelope.id, result:answer})+'\n'};
      done({code:0,signal:null}); return {code:0,signal:null};
    })();
    stream.result = result;
    finish = complete;
    stream.return = async () => { done({code:null,signal:'SIGTERM'}); complete({schemaVersion:1,action:'setup',status:'cancelled',summary:'Setup cancelled.'}); return {done:true}; };
    return stream;
  };
  f.finishSetup = answer => finish(answer);
  return f;
}

test('setup displays streamed progress, prevents duplicates, and retains target-specific status across navigation', async () => {
  const f = await setupFixture();
  // Retain the callback too: a stale click must not bypass the operation guard.
  const setup = f.find(await f.pane(), 'setup').props.onPress;
  await f.press('setup'); await f.press('confirm-action');
  let tree = await f.pane();
  assert.match(JSON.stringify(tree), /Setting up Repo a…/); assert.match(JSON.stringify(tree), /Cloning Repo a/);
  assert.ok(JSON.stringify(tree).includes('"/repos/acme/code-repositories/planned-a"'), 'the folder stays on screen while it runs');
  assert.equal(f.find(tree, 'setup'), undefined, 'the choices give way to the running setup');
  setup(); await flush(); assert.equal(f.find(await f.pane(), 'confirm-action'), undefined);
  assert.equal(f.calls.filter(c => c.request?.request.action === 'setup').length, 1);
  await f.press('tab-Settings'); assert.match(JSON.stringify(await f.pane()), /Setting up Repo a · main: Cloning Repo a/);
  await f.press('tab-Code'); await f.press('code-back'); await f.press('setup-repository-b');
  tree = await f.pane(); assert.doesNotMatch(JSON.stringify(f.find(tree, 'setup')), /Setting up…/);
  assert.match(JSON.stringify(tree), /Setting up Repo a · main/, 'another repository still shows the running setup in the header');
  await f.press('code-back'); await f.press('setup-repository-a');
  assert.match(JSON.stringify(await f.pane()), /Setting up Repo a…/); assert.match(JSON.stringify(await f.pane()), /Cloning Repo a/);
  f.finishSetup(success('setup',{root:'/repos/a'})); await flush();
  tree = await f.pane(); assert.match(JSON.stringify(tree), /Setup completed/);
  assert.ok(f.find(tree, 'setup-open')); assert.equal(f.find(tree, 'cancel-setup'), undefined);
});

test('setup failure and cancellation release controls and never retry the operation automatically', async () => {
  for (const cancelled of [false, true]) {
    const f = await setupFixture(); await f.press('toggle-setup-install'); await f.press('setup');
    assert.match(JSON.stringify(await f.pane()), /Installed after cloning/);
    await f.press('confirm-action');
    assert.equal(f.calls.find(c => c.request?.request.action === 'setup').request.request.install, true);
    if (cancelled) await f.press('cancel-setup');
    else {
      f.finishSetup({schemaVersion:1,action:'setup',status:'failure',summary:'Dependency installation failed.',effects:{state:'partial-or-uncertain',message:'The cloned folder remains.'}});
      await flush();
    }
    const tree = await f.pane();
    assert.match(JSON.stringify(tree), cancelled ? /Setup cancelled/ : /The cloned folder remains/);
    assert.equal(!!f.find(tree, 'setup').props.disabled, false);
    assert.equal(f.calls.filter(c => c.request?.request.action === 'setup').length, 1);
  }
});

test('MCP rows show repository names and route by exact release without environment suffixes', async () => {
  const { register } = await load();
  const connections = ['BackofficeBackend', 'alpaca-connectors'].map((name, i) => ({
    resource_release_uid: `release-${i}`, name: 'app', display_name: name,
    backend: 'https://backend.example', mcp_connection: { organization_environment_uid: 'env', organization_environment_name: 'Production' },
  }));
  const f = fixture({ respond: domain => {
    const q = domain.request;
    return success(q.action, q.action === 'mcp-environments' ? [{ uid: 'env', name: 'Production' }]
      : ['mcp-discover', 'mcp-list'].includes(q.action) ? connections
      : q.action === 'mcp-tools' ? { tools: [{ name: 'lookup', inputSchema: { type: 'object' } }] } : {});
  } });
  register(f.on); await f.emit('session.start'); await f.press('tab-Tools');
  f.find(await f.pane(), 'mcp-environment').props.onSelect('env'); await flush();
  let tree = await f.pane();
  assert.deepEqual(connections.map(c => f.find(tree, `mcp-open-${c.resource_release_uid}`).props.label), ['BackofficeBackend', 'alpaca-connectors']);
  await f.press('tools-add'); tree = await f.pane();
  for (const c of connections) assert.match(JSON.stringify(f.find(tree, `mcp-discovered-${c.resource_release_uid}`)), new RegExp(c.display_name));
  assert.doesNotMatch(JSON.stringify(tree), /Production ·|· Production|"app"/);
  await f.press('tools-back'); await f.press('mcp-open-release-0');
  assert.equal(f.calls.filter(call => call.request?.request.action === 'mcp-tools').at(-1).request.request.releaseUid, 'release-0');
});

test('a backend blip during an MCP refresh keeps the remembered name and the earlier tools; a removed MCP loses its tools', async () => {
  const { register } = await load();
  const connected = ['crm', 'other']; let degraded = false;
  const labels = { crm: 'MainSequenceCRMAPI', other: 'alpaca-connectors' };
  const row = (uid, named = true) => ({ backend: 'https://api.main-sequence.app', resource_release_uid: uid, ...(named ? { display_name: labels[uid] } : {}), mcp_connection: { organization_environment_uid: 'env', organization_environment_name: 'Production' } });
  const tools = r => [{ name: `lookup_${r.resource_release_uid}`, inputSchema: { type: 'object' } }];
  const f = fixture({ respond: d => {
    const q = d.request;
    if (q.action === 'mcp-environments') return success(q.action, [{ uid: 'env', name: 'Production' }]);
    // The name is an optional backend lookup: while the backend restarts the listing comes back without it.
    if (q.action === 'mcp-list') return success(q.action, connected.map(uid => row(uid, !degraded)));
    // devtools' shared catalog keeps a connection's earlier tools and stored name while its catalog cannot be read, and names it.
    if (q.action === 'mcp-catalog') return success(q.action, catalogData(connected.map(uid => row(uid)), tools, degraded ? { unavailable: connected.map(uid => labels[uid]), retained: connected.length } : {}));
    if (q.action === 'mcp-tools') return degraded ? { schemaVersion: 1, action: q.action, status: 'failure', summary: 'The backend could not be reached.' }
      : success(q.action, { tools: tools({ resource_release_uid: q.releaseUid }) });
    if (q.action === 'mcp-remove') connected.splice(connected.indexOf(q.releaseUid), 1);
    if (q.action === 'mcp-tool-call') return success(q.action, { content: [{ type: 'text', text: 'ok' }] });
    return success(q.action, {});
  } });
  register(f.on); await f.emit('session.start'); await f.press('tab-Tools');
  f.find(await f.pane(), 'mcp-environment').props.onSelect('env'); await flush();
  assert.equal(f.tools.length, 2);
  const crmTool = 'mcp__mainsequence__' + f.tools.find(tool => tool.description.includes('MainSequenceCRMAPI')).name;
  const otherTool = 'mcp__mainsequence__' + f.tools.find(tool => tool.description.includes('alpaca-connectors')).name;
  degraded = true;
  await f.press('mcp-remove-other'); await f.press('confirm-action');
  assert.equal(f.calls.find(c => c.request?.request.action === 'mcp-remove').request.request.releaseUid, 'other');
  let tree = await f.pane();
  assert.equal(f.find(tree, 'mcp-open-crm').props.label, 'MainSequenceCRMAPI', 'the last resolved name stays while the lookup is unavailable');
  assert.doesNotMatch(JSON.stringify(tree), /Unnamed MCP/);
  assert.equal(f.find(tree, 'mcp-connected-other'), undefined);
  assert.match(JSON.stringify(tree), /MainSequenceCRMAPI could not be read now; its earlier tools stay registered/);
  assert.equal((await f.emit('tool.call', { tool: crmTool, tool_use_id: 'call-1' })).isError, undefined, 'the remaining MCP keeps its earlier tools');
  assert.equal(f.calls.filter(c => c.request?.request.action === 'mcp-tool-call').at(-1).request.request.releaseUid, 'crm');
  assert.match((await f.emit('tool.call', { tool: otherTool, tool_use_id: 'call-2' })).deny, /no longer connected/, 'the removed MCP loses its tools');
  assert.equal(new Set(f.tools.map(tool => tool.name)).size, 2, 'nothing was re-registered under a different name');
  // The next successful refresh re-reads the catalog and clears the warning.
  degraded = false;
  await f.press('mcp-open-crm'); await f.press('toggle-tools-advanced'); await f.press('mcp-register'); await f.press('tools-back');
  tree = await f.pane();
  assert.doesNotMatch(JSON.stringify(tree), /could not be read/);
  assert.equal(f.find(tree, 'mcp-open-crm').props.label, 'MainSequenceCRMAPI');
  assert.equal((await f.emit('tool.call', { tool: crmTool, tool_use_id: 'call-3' })).isError, undefined);
});

test('a failed MCP listing during a refresh keeps the current environment tools and reports the failure', async () => {
  const { register } = await load(); let listingFails = false;
  const f = fixture({ respond: d => {
    const q = d.request;
    if (q.action === 'mcp-environments') return success(q.action, [{ uid: 'env', name: 'Production' }]);
    const rows = [{ backend: 'https://api.main-sequence.app', resource_release_uid: 'crm', display_name: 'MainSequenceCRMAPI', mcp_connection: { organization_environment_uid: 'env', organization_environment_name: 'Production' } }];
    if (q.action === 'mcp-list') return listingFails ? { schemaVersion: 1, action: q.action, status: 'failure', summary: 'The backend could not be reached.' } : success(q.action, rows);
    if (q.action === 'mcp-catalog') return success(q.action, catalogData(rows, () => [{ name: 'lookup', inputSchema: { type: 'object' } }]));
    if (q.action === 'mcp-tools') return success(q.action, { tools: [{ name: 'lookup', inputSchema: { type: 'object' } }] });
    if (q.action === 'mcp-tool-call') return success(q.action, { content: [{ type: 'text', text: 'ok' }] });
    return success(q.action, {});
  } });
  register(f.on); await f.emit('session.start'); await f.press('tab-Tools');
  f.find(await f.pane(), 'mcp-environment').props.onSelect('env'); await flush();
  const tool = 'mcp__mainsequence__' + f.tools[0].name;
  listingFails = true;
  await f.press('mcp-open-crm'); await f.press('toggle-tools-advanced'); await f.press('mcp-register');
  assert.match(JSON.stringify(await f.pane()), /could not be reached/);
  assert.equal((await f.emit('tool.call', { tool, tool_use_id: 'call-1' })).isError, undefined, 'tools registered before the failed listing still work');
});

test('slow MCP tool reads cannot block discovery or replace another selected MCP catalog', async () => {
  const { register } = await load();
  const f = fixture({respond: d => {
    const q = d.request;
    const connections = ['a','b'].map(uid => ({backend:'https://api.main-sequence.app',resource_release_uid:uid,name:`MCP ${uid}`,mcp_connection:{organization_environment_uid:'env',organization_environment_name:'Research'}}));
    return success(q.action, q.action === 'mcp-environments' ? [{uid:'env',name:'Research'}]
      : ['mcp-list','mcp-discover'].includes(q.action) ? connections
        : q.action === 'mcp-catalog' ? catalogData(connections, row => [{name:`lookup_${row.resource_release_uid}`,inputSchema:{type:'object'}}])
        : q.action === 'mcp-tools' ? {tools:[{name:`lookup_${q.releaseUid}`,inputSchema:{type:'object'}}]} : {});
  }});
  register(f.on); await f.emit('session.start'); await f.press('tab-Tools');
  // Oldest pending catalog request (the two mcp-catalog reads of a registration, then each mcp-tools detail read) is released first.
  const original = f.$.process.spawn, gates = [];
  f.$.process.spawn = input => { if (input.argv[2] === '--prepare') return original(input);
    const envelope = JSON.parse(input.input);
    if (!['mcp-tools', 'mcp-catalog'].includes(envelope.request.request.action)) return original(input);
    let release; const gate = new Promise(resolve => { release = resolve; }); gates.push(release);
    const child = original(input);
    const stream = (async function*(){ await gate; for await (const chunk of child) yield chunk; })(); stream.result = child.result; return stream;
  };
  const finish = () => { assert.ok(gates.length, 'request started'); gates.shift()(); };
  f.find(await f.pane(), 'mcp-environment').props.onSelect('env'); await flush();
  await f.press('tools-add');
  assert.ok(f.find(await f.pane(), 'mcp-discovered-a'), 'directory loads while tool registration waits');
  finish(); await flush(); finish(); await flush();
  await f.press('tools-back'); await f.press('mcp-open-a');
  await f.press('tools-back'); await f.press('mcp-open-b');
  finish(); await flush();
  let tree = await f.pane(); assert.equal(f.find(tree, 'tool-lookup_a'), undefined, 'late A tools are not displayed for B');
  finish(); await flush();
  tree = await f.pane(); assert.ok(f.find(tree, 'tool-lookup_b'));
});

test('large MCP catalogs list every tool and page the direct-call selector within the native limit', async () => {
  const { register } = await load();
  const f = fixture({respond: d => {
    const q = d.request;
    const rows = [{resource_release_uid:'release',name:'CRM',backend:'https://api.main-sequence.app',mcp_connection:{organization_environment_uid:'env',organization_environment_name:'Production'}}];
    const tools = Array.from({length:130}, (_, i) => ({name:`crm_tool_${i}`,description:`Tool ${i}`,inputSchema:{type:'object'}}));
    return success(q.action, q.action === 'mcp-environments' ? [{uid:'env',name:'Production'}]
      : ['mcp-list','mcp-discover'].includes(q.action) ? rows
      : q.action === 'mcp-catalog' ? catalogData(rows, () => tools)
      : q.action === 'mcp-tools' ? {tools} : {});
  }});
  register(f.on); await f.emit('session.start'); await f.press('tab-Tools');
  f.find(await f.pane(), 'mcp-environment').props.onSelect('env'); await flush();
  assert.equal(f.tools.length, 80, 'registration keeps its existing cap');
  await f.press('mcp-open-release'); await f.press('toggle-tools-advanced');
  let tree = await f.pane(); assert.ok(f.find(tree, 'tool-crm_tool_129'), 'every tool is listed as a row');
  assert.ok(f.find(tree, 'mcp-tool').props.options.length <= 64); assert.match(JSON.stringify(tree), /1–63 of 130/);
  await f.press('mcp-tool-next'); await f.press('mcp-tool-next');
  f.find(await f.pane(), 'mcp-tool').props.onSelect('crm_tool_129'); await flush();
  await f.press('mcp-tool-previous');
  tree = await f.pane(); assert.equal(f.find(tree, 'mcp-tool').props.value, 'crm_tool_129'); assert.equal(f.find(tree, 'field-mcpTool').props.value, 'crm_tool_129');
});

test('paged native selectors retain every catalog entry, selection and valid bounds', async () => {
  const { selectPage } = await import(pathToFileURL(path.resolve(__dirname, '../manifests/claude/hooks/model.mjs')).href);
  for (const count of [0, 1, 63, 64, 65, 70, 130]) {
    const options = Array.from({length:count}, (_, i) => ({value:`item-${i}`,label:`Item ${i}`}));
    const seen = [];
    for (let page = 0; page < Math.ceil(count/63); page++) {
      const result = selectPage(options, 'item-0', page);
      assert.ok(result.entries.length <= 63);
      assert.equal(result.selected.value, 'item-0');
      seen.push(...result.entries);
    }
    assert.deepEqual(seen, options);
    assert.equal(selectPage(options, '', 100).page, Math.max(0, Math.ceil(count/63)-1));
  }
  assert.equal(selectPage([{value:'a'},{value:'a'},{value:null}], '', 0).total, 1);
});

test('pressing Agents during startup keeps the signed-in account, the saved environment and agent icons', async () => {
  const { register } = await load(); const backend = 'https://api.main-sequence.app';
  const f = fixture({ environments: { [backend]: agentEnvironment }, respond: r => {
    const q = r.request;
    if (q.action === 'workspace-preferences') return success(q.action, { backend, baseDir: '/repos' });
    if (q.action === 'auth-status') return success(q.action, { authenticated: true, username: 'agent-user@example.test' });
    if (q.action === 'mcp-environments') return success(q.action, [{ uid: agentEnvironment, name: 'Research' }]);
    if (q.action === 'mcp-list' || q.action === 'mcp-discover') return success(q.action, []);
    if (q.action === 'agents-list') return success(q.action, { account: 'agent-user@example.test', results: [{ uid: agentUid, name: 'Research assistant', environmentUid: agentEnvironment, environmentName: 'Research', runtimeState: 'current', runtimeReleaseUid: agentId(5), responseKinds: ['message'], skills: [] }], count: 1 });
    return iconResponse({ ...q, agentUids: q.agentUids || [] }) || success(q.action, {});
  } });
  register(f.on); await f.emit('session.start', { surface: 'desktop' });
  const finishAuth = delayRequest(f, 'auth-status');
  f.timers.find(t => t.ms === 0).callback();
  // Preferences resolve, the sign-in check is still in flight, and the person opens Agents.
  await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve));
  await f.press('tab-Agents');
  finishAuth(); await flush(); await flush();
  const tree = await f.pane();
  assert.match(JSON.stringify(tree), /agent-user@example.test/, 'signed-in account survives the environment change');
  assert.equal(f.find(tree, 'login'), undefined);
  assert.equal(f.find(tree, 'mcp-environment').props.value, agentEnvironment);
  assert.ok(f.find(tree, `agent-${agentUid}`)); assert.ok(f.find(tree, `agent-icon-${agentUid}-20`), 'icon drawn in the list');
  assert.equal(f.calls.filter(c => c.request?.request.action === 'agents-list').length, 1, 'agents load once');
  assert.equal(f.calls.filter(c => c.request?.request.action === 'mcp-environments').length, 1, 'environments load once');
  assert.equal(f.calls.filter(c => c.request?.request.action === 'agent-icons').length, 1, 'icons load once');
});

test('registered tool results reach Claude as content blocks, forwarding the blocks the worker shaped and never a bare object', async () => {
  const { register, toolResult } = await load();
  // The worker answers mcp-tool-call with devtools' projectToolResult (ADR 0004): the remote blocks, then a JSON
  // block with summary, effects, error and structuredContent. The hook converts blocks and nothing else.
  const shaped = devtools.projectToolResult;
  const blocks = toolResult({ schemaVersion: 1, action: 'mcp-tool-call', status: 'success', summary: 'The MCP tool completed.',
    data: shaped({ schemaVersion: 1, action: 'mcp-call', status: 'success', summary: 'The MCP tool completed.',
      data: { content: [{ type: 'text', text: 'Found 2 contacts' }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }], isError: false, structuredContent: { count: 2 } } }) });
  assert.ok(Array.isArray(blocks.result)); assert.deepEqual(blocks.result[0], { type: 'text', text: 'Found 2 contacts' });
  assert.deepEqual(blocks.result[1], { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }, 'MCP images become Messages API images');
  const other = toolResult({ schemaVersion: 1, action: 'mcp-tool-call', status: 'success', summary: 'ok', data: shaped({ schemaVersion: 1, action: 'mcp-call', status: 'success', summary: 'ok', data: { content: [
    { type: 'resource_link', uri: 'file:///report.pdf', name: 'report' }, { type: 'audio', data: 'BBBB', mimeType: 'audio/wav' },
    { type: 'resource', resource: { uri: 'mem://x', blob: 'CCCC', mimeType: 'application/pdf' } }, { type: 'image', data: 'DDDD', mimeType: 'image/svg+xml' }] } }) });
  assert.deepEqual(other.result.map(b => b.type), ['text', 'text', 'text', 'text'], 'non-API blocks become text');
  assert.match(other.result[0].text, /report\.pdf/); assert.doesNotMatch(JSON.stringify(other.result), /BBBB|CCCC|DDDD/, 'binary payloads are not inlined as text');
  assert.match(blocks.result[2].text, /"count":2/); assert.equal(blocks.isError, undefined);
  const failure = { schemaVersion: 1, action: 'mcp-call', status: 'failure', summary: 'The MCP tool reported an error.', error: { code: 'API_ERROR', message: 'boom' },
    data: { content: [{ type: 'text', text: 'missing uid' }], isError: true } };
  const failed = toolResult({ ...failure, action: 'mcp-tool-call', data: shaped(failure) });
  assert.equal(failed.isError, true); assert.equal(failed.result[0].text, 'missing uid'); assert.match(failed.result[1].text, /API_ERROR/);
  // The host's own tools and a worker that failed before shaping anything still answer with one JSON text block.
  const plain = toolResult({ schemaVersion: 1, action: 'agent-send', status: 'success', summary: 'Sent.', data: { message: 'Reply', accessToken: 'secret-token' } });
  assert.deepEqual(plain.result.map(b => b.type), ['text']); assert.match(plain.result[0].text, /Reply/); assert.doesNotMatch(plain.result[0].text, /secret-token/);
  const stopped = toolResult({ schemaVersion: 1, action: 'mcp-tool-call', status: 'failure', summary: 'The operation timed out.', error: { code: 'PROCESS_TIMEOUT', message: 'The operation timed out.' } });
  assert.equal(stopped.isError, true); assert.match(stopped.result[0].text, /PROCESS_TIMEOUT/);
  // Through the hooks: an MCP tool call and an agent send both answer with blocks.
  const rows = [{ resource_release_uid: 'release-1', name: 'Project', backend: 'https://backend.example', mcp_connection: { organization_environment_uid: 'env-1', organization_environment_name: 'Research' } }];
  const f = fixture({ respond: domain => {
    const q = domain.request;
    if (q.action === 'mcp-environments') return success(q.action, [{ uid: 'env-1', name: 'Research' }]);
    if (q.action === 'mcp-list') return success(q.action, rows);
    if (q.action === 'mcp-catalog') return success(q.action, catalogData(rows, () => [{ name: 'lookup', inputSchema: { type: 'object' } }]));
    if (q.action === 'mcp-tool-call') return success(q.action, { content: [{ type: 'text', text: 'hello back' }] });
    return success(q.action, {});
  } });
  register(f.on); await f.emit('session.start'); await f.press('tab-Tools'); f.find(await f.pane(), 'mcp-environment').props.onSelect('env-1'); await flush();
  const answer = await f.emit('tool.call', { tool: 'mcp__mainsequence__' + f.tools[0].name, tool_use_id: 'call-1', query: 'hi' });
  assert.deepEqual(answer, { result: [{ type: 'text', text: 'hello back' }] });
  const agents = await agentFixture(); await agents.startTalk();
  const sent = await agents.emit('tool.call', { tool: agents.tool('send'), message: 'Hi', responseKind: 'message' });
  assert.ok(Array.isArray(sent.result)); assert.equal(sent.result[0].type, 'text'); assert.match(sent.result[0].text, /Reply from Research assistant/); assert.match(sent.result[0].text, /"agentName":"Research assistant"/);
});

test('an uncertain delivery can be released by the person for the next send without replaying anything', async () => {
  const f = await agentFixture({ respond: r => r.action === 'agent-send' ? { schemaVersion: 1, action: r.action, status: 'failure', summary: 'Timed out.', effects: { state: 'partial-or-uncertain', message: 'The message may have reached the agent.' } } : null });
  await f.startTalk(); await f.send('@research-assistant First');
  let tree = await f.pane(); assert.ok(f.find(tree, `agent-resend-${agentUid}`)); assert.match((await f.send('@research-assistant Again')).text, /uncertain/);
  await f.press(`agent-resend-${agentUid}`);
  tree = await f.pane(); assert.equal(f.find(tree, `agent-resend-${agentUid}`), undefined);
  assert.equal(f.stores.get('agent-conversations-session-1')[Object.keys(f.stores.get('agent-conversations-session-1'))[0]].uncertain, false);
  assert.equal(f.calls.filter(c => c.request?.request.action === 'agent-send').length, 1, 'releasing sends nothing');
  assert.doesNotMatch((await f.send('@research-assistant Third')).text, /uncertain/);
  assert.equal(f.calls.filter(c => c.request?.request.action === 'agent-send').length, 2);
});

test('a conversation stays addressed to the agent after each reply until the person ends it', async () => {
  const f = await agentFixture(); await f.startTalk(); assert.equal(f.draft, '/ms @research-assistant ');
  f.draft = ''; // the composer empties when the command is submitted
  assert.match((await f.send('@research-assistant First question')).text, /Reply from Research/);
  assert.equal(f.draft, '/ms @research-assistant ', 'the empty composer is re-addressed after the reply');
  f.draft = 'Typed while waiting';
  await f.send('@research-assistant Second'); assert.equal(f.draft, 'Typed while waiting', 'queued text is never replaced');
  f.draft = '/ms @research-assistant ';
  const band = await f.emit('ui.render', { surface: 'desktop', component: 'AbovePrompt', props: {} });
  assert.ok(f.find(band, 'agent-end')); f.find(band, 'agent-end').props.onPress(); await flush();
  assert.equal(f.draft, '', 'ending clears a bare prefix');
  assert.deepEqual(await f.emit('ui.render', { surface: 'desktop', component: 'AbovePrompt', props: {} }), { type: 'engine', ref: 1 }, 'the band disappears');
  await f.send('@research-assistant Third'); assert.equal(f.draft, '', 'no refill after End');
  assert.equal(f.calls.filter(c => c.request?.request.action === 'agent-send').length, 3, 'End never resends or blocks explicit sends');
  await f.startTalk(); assert.equal(f.draft, '/ms @research-assistant '); f.draft = '';
  await f.send('@research-assistant Fourth'); assert.equal(f.draft, '/ms @research-assistant ', 'Talk resumes the sticky conversation');
  const model = await agentFixture(); await model.startTalk(); model.draft = '';
  await model.emit('command.run', { command: 'ms', args: `agent ${agentUid} From a plugin`, origin: { kind: 'plugin', name: 'other' } });
  assert.equal(model.draft, '', 'only composer submissions keep the prefix');
});

test('an agent without an idle icon never costs the other agents in its batch their icons, before or after Refresh', async () => {
  const uids = [agentId(2), agentId(6), agentId(7), agentId(8), agentId(10)];
  const agents = uids.map((uid, i) => ({ uid, name: `Agent ${i}`, environmentUid: agentEnvironment, environmentName: 'Research', runtimeState: 'current', runtimeReleaseUid: agentId(5), responseKinds: ['message'], skills: [] }));
  const f = fixture({ respond: r => {
    const q = r.request;
    if (q.action === 'auth-status') return success(q.action, { authenticated: true, username: 'agent-user@example.test' });
    if (q.action === 'mcp-environments') return success(q.action, [{ uid: agentEnvironment, name: 'Research' }]);
    if (q.action === 'mcp-list' || q.action === 'mcp-discover') return success(q.action, []);
    if (q.action === 'agents-list') return success(q.action, { account: 'agent-user@example.test', results: agents, count: agents.length });
    // Real backend shape: agent 1 has a projection without an idle asset; agents 3 and 4 have icons.
    if (q.action === 'agent-icons') return success(q.action, { environmentUid: q.environmentUid, account: 'agent-user@example.test', icons: Object.fromEntries(q.agentUids.flatMap(uid =>
      uid === uids[1] ? [[uid, { rendering: 'color', toolPoses: {}, images: { idle: null }, posesLoaded: false }]]
        : [uids[3], uids[4]].includes(uid) ? [[uid, { rendering: 'color', toolPoses: {}, images: { idle: iconImage('idle') }, posesLoaded: false }]] : [])) });
    return success(q.action, {});
  } });
  const { register } = await load(); register(f.on); await f.emit('session.start', { surface: 'desktop' });
  f.timers.find(t => t.ms === 0).callback(); await flush();
  await f.press('tab-Agents'); f.find(await f.pane(), 'mcp-environment').props.onSelect(agentEnvironment); await flush(); await flush();
  let tree = await f.pane();
  for (const uid of [uids[3], uids[4]]) assert.ok(f.find(tree, `agent-icon-${uid}-20`), `icon for ${uid}`);
  for (const uid of [uids[0], uids[1], uids[2]]) assert.equal(f.find(tree, `agent-icon-${uid}-20`), undefined);
  const lists = f.calls.filter(c => c.request?.request.action === 'agents-list').length;
  await f.press('agents-refresh'); await flush(); await flush();
  assert.equal(f.calls.filter(c => c.request?.request.action === 'agents-list').length, lists + 1, 'Refresh reloads the list');
  tree = await f.pane();
  for (const uid of [uids[3], uids[4]]) assert.ok(f.find(tree, `agent-icon-${uid}-20`), `icon for ${uid} after Refresh`);
});

function reloadFixture(options = {}) {
  const backend = 'https://api.main-sequence.app';
  return fixture({ ...options, environments: { [backend]: 'env-1' }, respond: d => {
    const q = d.request;
    if (q.action === 'workspace-preferences') return success(q.action, { backend, baseDir: '/repos' });
    if (q.action === 'auth-status') return success(q.action, { authenticated: true, username: 'reload@example.test' });
    if (q.action === 'mcp-environments') return success(q.action, [{ uid: 'env-1', name: 'Production' }]);
    const rows = [{ resource_release_uid: 'release-1', name: 'BackofficeBackend', backend, mcp_connection: { organization_environment_uid: 'env-1', organization_environment_name: 'Production' } }];
    if (q.action === 'mcp-list') return success(q.action, rows);
    if (q.action === 'mcp-catalog') return success(q.action, catalogData(rows, () => [{ name: 'get_current_user', inputSchema: { type: 'object' } }]));
    if (q.action === 'mcp-tools') return success(q.action, { tools: [{ name: 'get_current_user', inputSchema: { type: 'object' } }] });
    if (q.action === 'mcp-tool-call') return success(q.action, { content: [{ type: 'text', text: '{"user_uid":"u-1"}' }] });
    return success(q.action, {});
  } });
}

test('an SDK-hosted start or reload with no surface still initializes from the desktop surfaces or the first footer render', async () => {
  const { register } = await load();
  // session.start names no surface, but the session already draws on the desktop.
  const a = reloadFixture({ surfaces: ['desktop'] }); register(a.on); await a.emit('session.start', { surface: null });
  for (const t of a.timers.filter(t => t.ms === 0)) t.callback(); await flush(); await flush();
  assert.ok(a.calls.some(c => c.request?.request.action === 'auth-status'), 'session checked'); assert.equal(a.tools.length, 1, 'MCP tools re-registered');
  assert.match(JSON.stringify(await a.pane()), /reload@example.test/); assert.equal(a.calls.some(c => c.pane), false, 'the pane is not opened');
  // Neither session.start nor surfaces() reveal the desktop: the footer render does.
  const b = reloadFixture({ surfaces: [] }); register(b.on); await b.emit('session.start', { surface: null });
  assert.equal(b.calls.some(c => c.request), false, 'nothing runs before a desktop draw');
  await b.emit('ui.render', { surface: 'desktop', component: 'SessionMode', props: { modes: [] } }); await flush(); await flush();
  assert.ok(b.calls.some(c => c.request?.request.action === 'auth-status')); assert.equal(b.tools.length, 1, 'footer render registers MCP tools');
  await b.emit('ui.render', { surface: 'desktop', component: 'SessionMode', props: { modes: [] } }); await flush();
  assert.equal(b.calls.filter(c => c.request?.request.action === 'workspace-preferences').length, 1, 'startup runs once');
  // A terminal or headless start never spawns workers.
  const c = reloadFixture({ surfaces: [] }); register(c.on); await c.emit('session.start', { surface: null });
  await c.emit('ui.render', { surface: 'terminal', component: 'SessionMode', props: { modes: [] } }); await flush();
  assert.equal(c.calls.some(x => x.request), false);
});

test('a model call to a MainSequence tool right after a reload waits for registration instead of refusing', async () => {
  const { register } = await load();
  const first = reloadFixture({ surfaces: ['desktop'] }); register(first.on); await first.emit('session.start', { surface: null });
  for (const t of first.timers.filter(t => t.ms === 0)) t.callback(); await flush(); await flush();
  const name = 'mcp__mainsequence__' + first.tools[0].name;
  // The reloaded instance: the engine's catalog still names the tool; nothing has run yet.
  const f = reloadFixture({ surfaces: [] }); register(f.on); await f.emit('session.start', { surface: null });
  assert.equal(f.tools.length, 0);
  const answer = await f.emit('tool.call', { tool: name, tool_use_id: 'after-reload' });
  assert.deepEqual(answer, { result: [{ type: 'text', text: '{"user_uid":"u-1"}' }] });
  assert.equal(f.calls.filter(c => c.request?.request.action === 'mcp-tool-call').length, 1);
  assert.match((await f.emit('tool.call', { tool: 'mcp__mainsequence__ms_unknown_0' })).deny, /no longer connected/, 'an unknown name is still refused');
});

// Deployments: the Code card, the run detail with its logs, hidden runs, polling and the model tool.
const deployId = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const deployRepo = deployId(30), deployBranch = deployId(31), deployRun = deployId(40), ownedRun = deployId(41), hiddenRun = deployId(42);
function workflowFixtureEntry(state = 'succeeded') {
  const failed = state === 'failed', running = state === 'running';
  const step = (key, operation, resourceKey, stepState, startedAt, finishedAt, extra = {}) => ({ id: key, key, operation, resourceKey, state: stepState, reason: '', needs: [], deploymentRunUid: null,
    startedAt, finishedAt, durationMs: startedAt && finishedAt ? Date.parse(finishedAt) - Date.parse(startedAt) : null, error: '', ...extra });
  return { kind: 'workflow_run', uid: deployRun, state, reason: '', workflowPath: '.mainsequence/workflows/crm-api.yaml', repositoryUid: deployRepo, repositoryName: 'Real project',
    branchUid: deployBranch, branchName: 'main', commit: 'abc1234', createdAt: '2026-10-21T08:00:00.000Z', startedAt: '2026-10-21T08:00:00.000Z',
    finishedAt: running ? null : '2026-10-21T08:06:00.000Z', durationMs: running ? 120000 : 360000, error: failed ? 'Migration failed.' : '',
    steps: [step('image', 'prepare_image', 'crm', 'succeeded', '2026-10-21T08:00:10.000Z', '2026-10-21T08:02:30.000Z', { deploymentRunUid: ownedRun }),
      step('migrate', 'run_job', 'migrate-crm', failed ? 'failed' : running ? 'running' : 'succeeded', '2026-10-21T08:02:31.000Z', running || failed ? (failed ? '2026-10-21T08:03:00.000Z' : null) : '2026-10-21T08:04:00.000Z', { needs: ['image'], error: failed ? 'exit status 1' : '' }),
      step('deploy_api', 'deploy', 'crm', failed ? 'blocked' : running ? 'pending' : 'succeeded', failed || running ? null : '2026-10-21T08:04:01.000Z', failed || running ? null : '2026-10-21T08:06:00.000Z', { needs: ['migrate'], deploymentRunUid: ownedRun, reason: failed ? 'prerequisite_not_successful' : '' })],
    deploymentRuns: [{ uid: ownedRun, targetLabel: 'FastAPI', targetType: 'resource_release', state: failed ? 'failed' : running ? 'queued' : 'succeeded', workflowStepKeys: ['image', 'deploy_api'], createdAt: '2026-10-21T08:00:05.000Z', startedAt: '2026-10-21T08:00:10.000Z', finishedAt: running ? null : '2026-10-21T08:06:00.000Z' }] };
}
function deployFixture(options = {}) {
  const backend = 'https://api.main-sequence.app';
  const state = { latest: workflowFixtureEntry(options.state || 'succeeded'), hidden: false, logs: {} };
  const f = fixture({ ...options, environments: options.noEnvironment ? undefined : { [backend]: 'env-1' }, respond: d => {
    const q = d.request, override = options.respond?.(q, state);
    if (override) return override;
    if (q.action === 'workspace-preferences') return success(q.action, { backend, baseDir: '/repos' });
    if (q.action === 'auth-status') return success(q.action, { authenticated: true, username: 'deploy@example.test' });
    if (q.action === 'mcp-environments') return success(q.action, [{ uid: 'env-1', name: 'Research' }]);
    if (q.action === 'mcp-list' || q.action === 'mcp-discover') return success(q.action, []);
    if (q.action === 'repositories') return success(q.action, [{ uid: deployRepo, code_repository_name: 'Real project', branches: [{ uid: deployBranch, repository_branch: 'main' }, { uid: deployId(32), repository_branch: 'develop' }] }]);
    if (q.action === 'workspace-profile') return success(q.action, { organization: 'acme' });
    if (q.action === 'local-repositories') return success(q.action, [{ name: 'Real project', path: '/work/repo', repositoryUid: deployRepo, isGitRepository: true }]);
    if (q.action === 'status') return success(q.action, { project: { root: '/work/repo', branch: 'main', commit: 'abc1234def', projectType: 'python' }, capabilities: [] });
    if (q.action === 'deployment-history') return success(q.action, { environmentUid: q.environmentUid, branchUid: q.codeRepositoryBranchUid || null, count: 1, limit: q.limit, offset: q.offset, now: '2026-10-21T08:02:00.000Z', results: q.codeRepositoryBranchUid && q.codeRepositoryBranchUid !== deployBranch ? [] : [state.latest] });
    // Like the platform: a workflow run's uid answers 404 on the deployment-run endpoint.
    if (q.action === 'deployment-run') return state.hidden || q.runUid === hiddenRun || (q.kind === 'deployment_run' && q.runUid === deployRun) ? { ...success(q.action, { hidden: true, uid: q.runUid, kind: q.kind, now: '2026-10-21T08:02:00.000Z' }), summary: "You can't see this deployment. A deployment is shown to the people who can see its release or Job." }
      : success(q.action, { hidden: false, uid: q.runUid, kind: q.kind, run: state.latest, now: '2026-10-21T08:02:00.000Z' });
    if (q.action === 'deployment-logs') {
      const page = q.cursor === 'cursor-2' ? { entries: [{ sequence: 2, timestamp: '2026-10-21T08:00:12.500Z', stepUid: null, source: 'orchestrator', stream: 'stdout', level: 'info', text: 'Second page line' }], nextCursor: null, complete: true }
        : { entries: [{ sequence: 0, timestamp: '2026-10-21T08:00:11.000Z', stepUid: null, source: 'orchestrator', stream: 'stdout', level: 'info', text: 'Resolving revision' }, { sequence: 1, timestamp: null, stepUid: null, source: 'build', stream: 'stdout', level: 'info', text: 'Building image' }], nextCursor: 'cursor-2', complete: false };
      return success(q.action, { hidden: false, runUid: q.runUid, stepUid: q.stepUid || null, cursor: q.cursor || null, now: '2026-10-21T08:02:00.000Z', ...page });
    }
    return success(q.action, {});
  } });
  f.deploy = state;
  f.start = async () => { await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await flush(); await flush(); };
  f.openCodeDetail = async () => { await f.press('tab-Code'); await flush(); await f.press('code-open-session'); await flush(); };
  return f;
}
const deployRequests = (f, action) => f.calls.filter(c => c.request?.request.action === action).map(c => c.request.request);

test('the Code detail shows the branch’s latest run with its state colour and progress rail, succeeded and failed', async () => {
  const { register } = await load();
  for (const outcome of ['succeeded', 'failed']) {
    const f = deployFixture({ state: outcome }); register(f.on); await f.start(); await f.openCodeDetail();
    const latest = deployRequests(f, 'deployment-history');
    assert.equal(latest.length, 1, 'one latest-run read for the branch'); assert.equal(latest[0].codeRepositoryBranchUid, deployBranch); assert.equal(latest[0].limit, 1); assert.equal(latest[0].environmentUid, 'env-1');
    const tree = await f.pane(), card = JSON.stringify(tree);
    assert.ok(f.find(tree, `deploy-open-${deployRun}`), 'the latest run opens its detail'); assert.ok(f.find(tree, 'deploy-all'));
    assert.match(card, outcome === 'succeeded' ? /"● Succeeded"/ : /"! Failed"/);
    assert.match(card, /Real project · main · abc1234/); assert.match(card, /Started 2026-10-21/);
    const rail = f.find(tree, `deploy-rail-${deployRun}`); assert.ok(rail, 'progress rail');
    const glyphs = rail.props.children.filter(child => child.type === 'Text' && child.props.key?.startsWith('deploy-rail-')).map(child => child.props.children[0]);
    assert.deepEqual(glyphs, outcome === 'succeeded' ? ['●', '●', '●'] : ['●', '!', '○'], 'glyphs in plan order');
    assert.match(card, outcome === 'succeeded' ? /3\/3 steps/ : /1\/3 steps/);
    assert.equal(f.timers.some(t => t.ms === 10000 || t.ms === 30000), false, 'a finished run is never polled');
    assert.doesNotMatch(JSON.stringify(f.find(tree, 'tab-Activity')), /running/, 'remote runs never count as running operations');
    await f.press('tab-Home'); const home = await f.pane();
    assert.ok(f.find(home, 'home-deploy-view'), 'Home shows the session branch’s latest run'); assert.match(JSON.stringify(f.find(home, 'home-deploy')), outcome === 'succeeded' ? /Succeeded · Workflow run/ : /Failed · Workflow run/);
    assert.equal(deployRequests(f, 'deployment-history').length, 1, 'Home reuses the loaded latest run');
  }
});

test('opening a run selects its first failed step, shows the timeline and step rows, and pages logs by cursor', async () => {
  const { register } = await load(); const f = deployFixture({ state: 'failed' }); register(f.on); await f.start(); await f.openCodeDetail();
  await f.press(`deploy-open-${deployRun}`); await flush();
  const read = deployRequests(f, 'deployment-run'); assert.equal(read.length, 1); assert.equal(read[0].runUid, deployRun); assert.equal(read[0].kind, 'workflow_run');
  let tree = await f.pane(); let text = JSON.stringify(tree);
  const timeline = f.find(tree, 'deploy-timeline')?.props.children[0]; assert.equal(timeline?.type, 'Svg', 'the Svg timeline is drawn');
  assert.match(timeline.props.source, /^<svg /); assert.ok(timeline.props.source.length < 8000); assert.equal(timeline.props.width, 360); assert.equal((timeline.props.source.match(/<rect/g) || []).length, 2, 'two timed bars'); assert.equal((timeline.props.source.match(/<circle/g) || []).length, 1, 'one marker for the step that never ran');
  for (const key of ['image', 'migrate', 'deploy_api']) assert.ok(f.find(tree, `deploy-step-${key}`), `row for ${key}`);
  assert.equal(f.find(tree, 'deploy-step-migrate').props.plain, undefined, 'the failed step is selected'); assert.equal(f.find(tree, 'deploy-step-image').props.plain, true);
  assert.match(text, /Step migrate/); assert.match(text, /exit status 1/); assert.match(text, /Job run logs are shown in Command Center/);
  assert.equal(deployRequests(f, 'deployment-logs').length, 0, 'a job step has no deployment logs to read');
  assert.ok(f.find(tree, `deploy-open-${ownedRun}`), 'owned deployments are listed'); assert.match(text, /prerequisite not successful/);
  await f.press('deploy-step-image'); await flush();
  let logs = deployRequests(f, 'deployment-logs'); assert.equal(logs.length, 1); assert.equal(logs[0].runUid, ownedRun); assert.equal(logs[0].cursor, undefined); assert.equal(logs[0].limit, 200);
  tree = await f.pane(); const block = f.find(tree, 'deploy-logs')?.props.children[0]; assert.equal(block?.type, 'Code', 'logs draw in a Code block'); assert.equal(block.props.language, 'text');
  assert.match(block.props.source, /^\d\d:\d\d:\d\d\.000 Resolving revision\n {12} Building image$/, 'chronological HH:MM:SS.mmm lines; a missing timestamp keeps the column');
  assert.equal(f.find(tree, 'deploy-logs-older').props.disabled, true); assert.equal(f.find(tree, 'deploy-logs-newer').props.disabled, undefined);
  await f.press('deploy-logs-newer'); logs = deployRequests(f, 'deployment-logs'); assert.equal(logs.at(-1).cursor, 'cursor-2');
  const logSource = async () => f.find(await f.pane(), 'deploy-logs').props.children[0].props.source;
  tree = await f.pane(); assert.match(await logSource(), /Second page line/); assert.equal(f.find(tree, 'deploy-logs-newer').props.disabled, true);
  await f.press('deploy-logs-older'); logs = deployRequests(f, 'deployment-logs'); assert.equal(logs.at(-1).cursor, undefined, 'Older returns to the first page');
  assert.match(await logSource(), /Resolving revision/);
  await f.press('deploy-back'); tree = await f.pane(); assert.ok(f.find(tree, `deploy-open-${deployRun}`), 'Back returns to the Code detail'); assert.ok(f.find(tree, 'sync'));
});

test('a run the reader cannot see is described without asserting that it exists', async () => {
  const { register } = await load(); const f = deployFixture(); register(f.on); await f.start(); await f.openCodeDetail();
  await f.press(`deploy-open-${deployRun}`); await flush();
  await f.press(`deploy-open-${ownedRun}`); await flush();
  f.deploy.hidden = true; await f.press('deploy-back'); await flush();
  const text = JSON.stringify(await f.pane());
  assert.match(text, /You can't see this deployment\. A deployment is shown to the people who can see its release or Job\./);
  assert.doesNotMatch(text, /not found|does not exist|no such/i);
  assert.equal(f.find(await f.pane(), 'deploy-timeline'), undefined);
});

test('an active run is refreshed every 10 s while shown, the list every 30 s, and polling stops when it finishes or the section changes', async () => {
  const { register } = await load(); const f = deployFixture({ state: 'running' }); register(f.on);
  const cancelled = [], every = f.$.clock.every;
  f.$.clock.every = (ms, callback) => { const timer = every(ms, callback); timer.cancel = () => { cancelled.push(timer); }; return timer; };
  await f.start(); await f.openCodeDetail();
  const mark = f.calls.length;
  const polls = () => f.timers.filter(t => (t.ms === 10000 || t.ms === 30000) && !cancelled.includes(t));
  assert.deepEqual(polls().map(t => t.ms), [10000], 'the active latest run on the Code card is polled');
  await f.press(`deploy-open-${deployRun}`); await flush();
  assert.deepEqual(polls().map(t => t.ms), [10000], 'the open detail is polled once');
  const before = deployRequests(f, 'deployment-run').length;
  polls()[0].callback(); await flush(); await flush();
  assert.equal(deployRequests(f, 'deployment-run').length, before + 1, 'a tick re-reads the run');
  f.deploy.latest = workflowFixtureEntry('succeeded'); polls()[0].callback(); await flush(); await flush();
  assert.deepEqual(polls(), [], 'polling stops once the run has finished');
  assert.match(JSON.stringify(await f.pane()), /"● Succeeded"/);
  f.deploy.latest = workflowFixtureEntry('running'); await f.press('deploy-back'); await flush(); await f.press('deploy-refresh'); await flush();
  assert.deepEqual(polls().map(t => t.ms), [10000]);
  await f.press('tab-Tools'); assert.deepEqual(polls(), [], 'leaving the section cancels the timer');
  await f.press('tab-Code'); await flush(); assert.deepEqual(polls().map(t => t.ms), [10000], 'returning resumes it');
  await f.emit('ui.close', { id: 'mainsequence', origin: { kind: 'person' } }); assert.deepEqual(polls(), [], 'a closed pane polls nothing');
  await f.pane(); await flush(); assert.deepEqual(polls().map(t => t.ms), [10000], 'a draw of the reopened pane resumes it');
  await f.press('deploy-all'); await flush();
  assert.deepEqual(polls().map(t => t.ms), [30000], 'the list polls every 30 s while an entry is active');
  assert.ok(f.find(await f.pane(), `deploy-row-${deployRun}`));
  { const listed = JSON.stringify(await f.pane()); assert.ok(listed.indexOf('"deploy-refresh"') > 0 && listed.indexOf('"deploy-refresh"') < listed.indexOf(`deploy-row-${deployRun}`), 'Refresh is beside the heading, above the list'); }
  f.deploy.latest = workflowFixtureEntry('failed'); polls()[0].callback(); await flush(); await flush();
  assert.deepEqual(polls(), [], 'a settled list stops polling');
  await f.emit('session.end'); assert.deepEqual(polls(), []);
  assert.ok(f.calls.slice(mark).some(c => c.request?.request.action.startsWith('deployment-')), 'deployment reads ran');
  assert.equal(f.calls.slice(mark).some(c => c.status), false, 'the status line and Activity never count remote runs or their reads');
  assert.equal(f.calls.slice(mark).some(c => c.request && !c.request.request.action.startsWith('deployment-')), false, 'only deployment reads ran');
});

test('ms_deployment_status reads the branch’s latest run and the failed step’s log tail, and is denied without an environment', async () => {
  const { register } = await load(); const f = deployFixture({ state: 'failed' }); register(f.on); await f.start();
  const spec = f.registered.find(t => t.name === 'ms_deployment_status'); assert.ok(spec, 'registered with the environment'); assert.match(spec.description, /Research/);
  assert.deepEqual(Object.keys(spec.inputSchema.properties).sort(), ['branch', 'logs', 'repository', 'runUid']);
  assert.equal(f.registered.filter(t => t.name === 'ms_deployment_status').length, 1, 'registered once per environment selection');
  const asks = f.$.ui.ask; f.$.ui.ask = async () => assert.fail('a read-only tool needs no confirmation');
  const answer = await f.emit('tool.call', { tool: 'mcp__mainsequence__ms_deployment_status', tool_use_id: 'deploy-1', repository: 'real project', branch: 'main', logs: true });
  f.$.ui.ask = asks;
  assert.equal(answer.isError, undefined); assert.equal(answer.result[0].type, 'text');
  assert.match(answer.result[0].text, /Environment: Research/); assert.match(answer.result[0].text, /Real project · main · abc1234/); assert.match(answer.result[0].text, /Workflow run .*crm-api\.yaml — Failed/);
  assert.match(answer.result[0].text, /! migrate \(run_job · migrate-crm\) — failed/); assert.match(answer.result[0].text, /○ deploy_api .* — blocked/); assert.match(answer.result[0].text, /needs migrate/);
  assert.match(answer.result[1].text, /^Logs: Job run logs are shown in Command Center/);
  assert.equal(deployRequests(f, 'deployment-history').at(-1).codeRepositoryBranchUid, deployBranch);
  f.deploy.latest = { ...workflowFixtureEntry('failed'), steps: workflowFixtureEntry('failed').steps.map(step => step.key === 'deploy_api' ? { ...step, state: 'failed', error: 'rollout refused' } : { ...step, state: 'succeeded', error: '' }) };
  const withLogs = await f.emit('tool.call', { tool: 'mcp__mainsequence__ms_deployment_status', tool_use_id: 'deploy-2', runUid: deployRun, logs: true });
  assert.match(withLogs.result[1].text, /^Logs of deploy_api \(first failed step\) · last 3 of 3 lines:\n/); assert.match(withLogs.result[1].text, /Resolving revision\n.*Building image\n.*Second page line$/);
  assert.deepEqual(deployRequests(f, 'deployment-logs').slice(-2).map(q => [q.runUid, q.cursor]), [[ownedRun, undefined], [ownedRun, 'cursor-2']], 'the tail follows next_cursor');
  const byRun = deployRequests(f, 'deployment-run'); assert.deepEqual(byRun.slice(-2).map(q => q.kind), ['deployment_run', 'workflow_run'], 'a uid is tried as a deployment, then as a workflow run');
  const hidden = await f.emit('tool.call', { tool: 'mcp__mainsequence__ms_deployment_status', tool_use_id: 'deploy-3', runUid: hiddenRun });
  assert.equal(hidden.result.length, 1); assert.match(hidden.result[0].text, /You can't see this deployment/); assert.doesNotMatch(hidden.result[0].text, /not found|does not exist/i);
  assert.match((await f.emit('tool.call', { tool: 'mcp__mainsequence__ms_deployment_status', tool_use_id: 'deploy-4', repository: 'Unknown' })).result[0].text, /No MainSequence repository named Unknown/);
  assert.match((await f.emit('tool.call', { tool: 'mcp__mainsequence__ms_deployment_status', tool_use_id: 'deploy-5', repository: 'Real project', branch: 'nope' })).result[0].text, /main, develop/);
  const none = deployFixture({ noEnvironment: true }); register(none.on); await none.start();
  assert.equal(none.registered.some(t => t.name === 'ms_deployment_status'), false, 'no registration without an environment');
  assert.match((await none.emit('tool.call', { tool: 'mcp__mainsequence__ms_deployment_status', tool_use_id: 'deploy-6' })).deny, /Choose a MainSequence organization environment/);
  assert.equal(none.calls.some(c => c.request?.request.action.startsWith('deployment-')), false);
});

// One MainSequence across Claude sessions: sessions in different folders over one plugin store.
const settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
async function sessions(respond) {
  const { register } = await load(); const stores = new Map();
  return Promise.all(['a', 'b'].map(async name => {
    const s = fixture({ stores, respond, hostSessionId: `session-${name}`, cwd: `/work/${name}` });
    register(s.on); await s.emit('session.start', { surface: 'desktop' });
    for (const timer of s.timers.filter(t => t.ms === 0)) timer.callback(); await settle();
    return s;
  }));
}
/** Switching to a session in Desktop draws it again, after what the other session did. */
const switchTo = async s => { s.now += 5000; await s.pane(); await settle(); return s.pane(); };
function sharedRespond(d) {
  const q = d.request;
  if (q.action === 'auth-status') return success(q.action, { authenticated: true, username: 'shared@example.test' });
  if (q.action === 'mcp-environments') return success(q.action, [{ uid: 'research', name: 'Research' }, { uid: 'production', name: 'Production' }]);
  const rows = [{ backend: 'https://api.main-sequence.app', resource_release_uid: `release-${q.environmentUid}`, name: 'CRM',
    mcp_connection: { organization_environment_uid: q.environmentUid, organization_environment_name: q.environmentUid === 'production' ? 'Production' : 'Research' } }];
  if (q.action === 'mcp-list') return success(q.action, rows);
  if (q.action === 'mcp-catalog') return success(q.action, catalogData(rows, () => [{ name: 'lookup', inputSchema: { type: 'object' } }]));
  return success(q.action, { count: 0, results: [] });
}

test('an environment and section chosen in one session are what every other session shows, and back', async () => {
  const [a, b] = await sessions(sharedRespond);
  await a.press('tab-Tools'); a.find(await a.pane(), 'mcp-environment').props.onSelect('production'); await settle(); await a.fire(300);
  assert.equal(a.stores.get('mcp-environments')['https://api.main-sequence.app'], 'production');
  assert.equal(b.tools.length, 0);
  let tree = await switchTo(b);
  assert.equal(b.find(tree, 'tab-Tools').props.variant, 'primary');
  assert.equal(b.find(tree, 'mcp-environment').props.value, 'production');
  assert.match(b.tools.at(-1).description, /Production/, 'the other session registers the chosen environment\'s tools');
  b.find(tree, 'mcp-environment').props.onSelect('research'); await settle();
  tree = await switchTo(a);
  assert.equal(a.find(tree, 'mcp-environment').props.value, 'research');
  assert.match(a.tools.at(-1).description, /Research/);
  const stale = `mcp__mainsequence__${a.tools.find(tool => /Production/.test(tool.description)).name}`;
  assert.match((await a.emit('tool.call', { tool: stale })).deny, /no longer connected/, 'the previous environment\'s tools are refused');
});

test('a backend in the background session follows before its MainSequence tools run', async () => {
  const [a, b] = await sessions(sharedRespond);
  await a.press('tab-Tools'); a.find(await a.pane(), 'mcp-environment').props.onSelect('production'); await settle();
  await b.press('tab-Tools'); b.find(await b.pane(), 'mcp-environment').props.onSelect('production'); await settle();
  const production = `mcp__mainsequence__${b.tools.at(-1).name}`;
  a.find(await a.pane(), 'mcp-environment').props.onSelect('research'); await settle();
  // No draw of b: the person never looked at it. Its model calls the tool it had.
  b.now += 5000;
  assert.match((await b.emit('tool.call', { tool: production })).deny, /no longer connected/);
  assert.equal(b.calls.some(c => c.request?.request.action === 'mcp-tool-call'), false);
  assert.match(b.tools.at(-1).description, /Research/);
});

test('settings changed in one session reach the others with no Save step, and each keeps its own This session card', async () => {
  const [a, b] = await sessions(sharedRespond);
  await a.openWorkspace(); await a.field('commandCenterUrl', 'https://cc.example'); await a.field('baseDir', '/shared/repos');
  assert.equal(a.stores.has('settings'), false, 'typing settles before it is shared');
  await a.fire(800, 300);
  let tree = await switchTo(b); await b.openWorkspace(); tree = await b.pane();
  assert.equal(b.find(tree, 'field-baseDir').props.value, '/shared/repos');
  assert.equal(b.find(tree, 'field-commandCenterUrl').props.value, 'https://cc.example');
  assert.match(JSON.stringify(tree), /Changes apply to every MainSequence session/);
  await b.press('tab-Home'); await b.fire(300);
  tree = await switchTo(a);
  assert.equal(a.find(tree, 'tab-Home').props.variant, 'primary');
  assert.match(JSON.stringify(a.find(tree, 'home-session')), /\/work\/a/);
  assert.doesNotMatch(JSON.stringify(a.find(tree, 'home-session')), /\/work\/b/);
  assert.match(JSON.stringify(b.find(await b.pane(), 'home-session')), /\/work\/b/);
});

test('a session editing a setting keeps its own value until it is shared', async () => {
  const [a, b] = await sessions(sharedRespond);
  await a.openWorkspace(); await a.field('commandCenterUrl', 'https://first.example'); await a.fire(800, 300);
  await switchTo(b); await b.openWorkspace(); await b.field('commandCenterUrl', 'https://typing.example');
  await a.field('commandCenterUrl', 'https://second.example'); await a.fire(800);
  assert.equal(b.find(await switchTo(b), 'field-commandCenterUrl').props.value, 'https://typing.example');
  await b.fire(800);
  assert.equal(b.stores.get('settings').commandCenterUrl, 'https://typing.example');
  assert.equal(a.find(await switchTo(a), 'field-commandCenterUrl').props.value, 'https://typing.example');
});

test('Activity lists every session\'s operations, only the running session can cancel, and a sign-in reaches the others', async () => {
  let signedIn = false;
  const respond = d => { const q = d.request; if (q.action === 'login') signedIn = true;
    return success(q.action, q.action === 'auth-status' ? { authenticated: signedIn, username: 'shared@example.test' } : {}); };
  const [a, b] = await sessions(respond);
  assert.ok(b.find(await b.pane(), 'login'), 'b starts signed out');
  const finish = delayRequest(a, 'login'); await a.press('login'); await a.fire(500);
  const login = a.calls.find(c => c.request?.request.action === 'login');
  await b.press('tab-Activity');
  let tree = await switchTo(b);
  assert.equal(b.find(tree, 'tab-Activity').props.label, '1 running');
  assert.match(JSON.stringify(b.find(tree, `activity-row-${login.id}`)), /Sign in to MainSequence.*Session a/);
  assert.equal(b.find(tree, `cancel-${login.id}`), undefined, 'another session\'s operation has no Cancel');
  await a.press('tab-Activity'); assert.ok(a.find(await a.pane(), `cancel-${login.id}`));
  finish(); await settle(); await a.fire(500);
  tree = await switchTo(b);
  assert.match(JSON.stringify(tree), /shared@example.test/, 'the other session re-reads the machine login');
  assert.match(JSON.stringify(b.find(tree, `activity-row-${login.id}`)), /Completed/);
  assert.doesNotMatch(JSON.stringify([...a.stores]), /private-error-token|accessToken/);
  // Reads draw a session's own screen and stay out of the others' Activity.
  assert.equal(JSON.stringify(a.stores.get('activity:session-a')).includes('Check MainSequence connection'), false);
});

test('a running operation whose session stopped reporting is shown as interrupted', async () => {
  const [a, b] = await sessions(sharedRespond);
  const op = { id: 'session-a-99', title: 'Install dependencies', context: '/work/a', label: 'devtools · install', status: 'running', progress: 'Installing…', startedAt: 1000 };
  a.stores.set('activity:session-a', { at: 1000, session: 'a', operations: [op] });
  await b.press('tab-Activity');
  b.now = 1000 + 120000; let shown = await switchTo(b);
  assert.match(JSON.stringify(b.find(shown, 'activity-row-session-a-99')), /Running/);
  b.now += 120000; shown = await switchTo(b);
  assert.match(JSON.stringify(b.find(shown, 'activity-row-session-a-99')), /Interrupted.*Stopped reporting/);
  assert.equal(b.find(shown, 'tab-Activity').props.label, 'Activity', 'an interrupted operation is not counted as running');
  b.now += 8 * 86400000; await switchTo(b);
  assert.equal(b.stores.has('activity:session-a'), false, 'a week-old session\'s Activity is removed');
});

test('a session ends with nothing left running in the others\' Activity', async () => {
  const [a, b] = await sessions(d => success(d.request.action, d.request.action === 'auth-status' ? { authenticated: false } : {}));
  delayRequest(a, 'login'); await a.press('login');
  await a.emit('session.end');
  const published = a.stores.get('activity:session-a').operations;
  assert.deepEqual(published.map(op => [op.title, op.status]), [['Sign in to MainSequence', 'cancelled']]);
  await b.press('tab-Activity'); assert.doesNotMatch(JSON.stringify(await switchTo(b)), /1 running/);
});

test('a project opened in one session opens in the others, which follow it back to the list', async () => {
  const [a, b] = await sessions(projectRespond);
  await selectFixtureProject(a); await settle(); await a.fire(300);
  let tree = await switchTo(b);
  assert.equal(b.find(tree, 'tab-Projects').props.variant, 'primary');
  assert.ok(b.find(tree, `project-repository-${projectId(3)}`), 'the same project detail');
  await a.press('projects-back'); await a.fire(300);
  tree = await switchTo(b);
  assert.equal(b.find(tree, `project-repository-${projectId(3)}`), undefined);
  assert.ok(b.find(tree, `project-${projectId(1)}`), 'the project list');
});

test('a session reading the store never writes it, and does not re-apply what it shared itself', async () => {
  const [a, b] = await sessions(sharedRespond);
  const writes = () => a.calls.filter(savedValue).length;
  const before = writes();
  for (let i = 0; i < 3; i++) await switchTo(a);
  assert.equal(writes(), before, 'draws only read');
  await a.press('tab-Agents'); await a.fire(300);
  const view = a.calls.filter(c => c.store === 'pane-view').length;
  for (let i = 0; i < 3; i++) await switchTo(a);
  assert.equal(a.calls.filter(c => c.store === 'pane-view').length, view);
  assert.equal(a.calls.filter(c => c.request?.request.action === 'mcp-environments').length, 1, 'its own section is not reloaded from its own write');
  assert.ok(b);
});

function agentsRespond(count) {
  const account = 'agent-user@example.test';
  const agents = Array.from({ length: count }, (_, i) => ({ uid: agentId(20 + i), name: `Agent ${i}`, description: '', environmentUid: agentEnvironment, environmentName: 'Research',
    runtimeState: 'current', runtimeReleaseUid: agentId(5), responseKinds: ['message'], skills: [] }));
  return d => {
    const r = d.request;
    if (r.action === 'auth-status') return success(r.action, { authenticated: true, username: account });
    if (r.action === 'mcp-environments') return success(r.action, [{ uid: agentEnvironment, name: 'Research' }]);
    if (r.action === 'mcp-list' || r.action === 'mcp-discover') return success(r.action, []);
    if (r.action === 'agents-list') return success(r.action, { account, results: agents, count: agents.length });
    return iconResponse(r) || success(r.action, {});
  };
}
const listings = s => s.calls.filter(c => c.request?.request.action === 'agents-list').length;

test('Agents are drawn from a listing any session read in the last ten minutes; an older one is drawn while it is read again; Refresh reads at once', async () => {
  const [a, b] = await sessions(agentsRespond(2));
  await a.press('tab-Agents'); a.find(await a.pane(), 'mcp-environment').props.onSelect(agentEnvironment); await settle(); await a.fire(300);
  assert.equal(listings(a), 1);
  await a.press('tab-Home'); await a.press('tab-Agents'); assert.equal(listings(a), 1, 'pressing Agents again reads nothing');
  await a.fire(300);
  let tree = await switchTo(b);
  assert.ok(b.find(tree, `agent-talk-${agentId(20)}`)); assert.equal(listings(b), 0, 'the other session draws the listing session a read');
  assert.ok(svgNodes(tree).some(node => node.props.width === 20), 'with its icons');
  await b.press('agents-refresh'); await settle(); assert.equal(listings(b), 1, 'Refresh reads the backend');
  assert.equal(b.calls.filter(c => c.request?.request.action === 'agent-icons').at(-1).request.request.refresh, true);
  // A third session ten minutes later: the listing is drawn at once and read again behind it.
  const { register } = await load();
  const c = fixture({ stores: a.stores, respond: agentsRespond(2), hostSessionId: 'session-c', cwd: '/work/c' }); register(c.on);
  await c.emit('session.start', { surface: 'desktop' }); c.now = b.now + 11 * 60000;
  const finish = delayRequest(c, 'agents-list');
  for (const timer of c.timers.filter(t => t.ms === 0)) timer.callback(); await settle();
  tree = await switchTo(c);
  assert.ok(c.find(tree, `agent-talk-${agentId(21)}`)); assert.doesNotMatch(JSON.stringify(tree), /Loading agents from this environment/);
  assert.equal(listings(c), 1); finish(); await settle();
});

test('icons of up to eight agents load in one worker, and the batches run at the same time', async () => {
  const { register } = await load(); const f = fixture({ respond: agentsRespond(12) }); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await settle();
  const original = f.$.process.spawn, batches = []; let release; const gate = new Promise(resolve => { release = resolve; });
  f.$.process.spawn = input => { if (input.argv[2] === '--prepare') return original(input);
    const r = JSON.parse(input.input).request.request; if (r.action !== 'agent-icons') return original(input);
    batches.push(r.agentUids.length); const child = original(input);
    const stream = (async function* () { await gate; for await (const chunk of child) yield chunk; })(); stream.result = child.result; return stream;
  };
  await f.press('tab-Agents'); f.find(await f.pane(), 'mcp-environment').props.onSelect(agentEnvironment); await settle();
  assert.deepEqual(batches, [8, 4], 'both batches are asked for before either answers');
  release(); await settle();
  assert.equal(svgNodes(await f.pane()).filter(node => node.props.width === 20).length, 12);
});

test('an icon the backend failed to deliver is tried again a minute later, not at the next ten-minute check', async () => {
  let unavailable = true;
  const respond = agentsRespond(2), f = fixture({ respond: d => {
    const answer = respond(d); if (d.request.action === 'agent-icons' && unavailable) Object.assign(answer.data.icons[agentId(21)], { images: { idle: null }, failed: true }); return answer;
  } });
  const { register } = await load(); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await settle();
  await f.press('tab-Agents'); f.find(await f.pane(), 'mcp-environment').props.onSelect(agentEnvironment); await settle();
  assert.equal(svgNodes(await f.pane()).filter(node => node.props.width === 20).length, 1);
  const reads = () => f.calls.filter(c => c.request?.request.action === 'agent-icons').length, before = reads();
  unavailable = false; f.now += 60000; await f.fire(60000); await settle();
  assert.equal(reads(), before + 1); assert.deepEqual(f.calls.filter(c => c.request?.request.action === 'agent-icons').at(-1).request.request.agentUids, [agentId(21)]);
  assert.equal(svgNodes(await f.pane()).filter(node => node.props.width === 20).length, 2);
  assert.equal(f.timers.filter(t => t.ms === 60000 && !t.fired && !t.cancelled).length, 0, 'nothing failed, nothing is retried');
});

test('an icon record heavier than Desktop draws, as an older worker cached, is drawn as its still frame everywhere', async () => {
  const heavy = `<svg xmlns="http://www.w3.org/2000/svg"><text>moving</text><!--${'x'.repeat(44000)}--></svg>`, still = '<svg xmlns="http://www.w3.org/2000/svg"><text>still</text></svg>';
  const f = await agentFixture({ respond: r => {
    const result = iconResponse(r); if (result) for (const icon of Object.values(result.data.icons)) icon.images.idle = { source: heavy, stillSource: still, animated: true };
    return result;
  } });
  const drawn = svgNodes(await f.pane()).filter(node => node.props.width === 20);
  assert.equal(drawn.length, 1); assert.equal(drawn[0].props.source, still);
  await f.startTalk();
  const band = await f.emit('ui.render', { component: 'AbovePrompt', surface: 'desktop', props: {} });
  assert.ok(svgNodes(band).every(node => node.props.source.length <= 32768) && svgNodes(band).some(node => node.props.source === still));
  assert.equal(svgNodes(await f.pane()).some(node => node.props.source.length > 32768), false, 'no Svg in the pane is heavier than Desktop draws');
});

test('a login the backend revoked after the startup check called it usable is shown with Sign in, and signing in brings the shared environment back', async () => {
  // The startup check reads the saved login without the backend; the backend refuses a revoked one at the first real request.
  let expired = true, checks = 0;
  const refused = action => ({ schemaVersion: 1, action, status: 'failure', summary: 'The backend refused the saved session for https://api.main-sequence.app: it was revoked or belongs to another backend. Sign in again.',
    error: { code: 'AUTH_REJECTED', message: 'revoked' } });
  const f = fixture({ environments: { 'https://api.main-sequence.app': 'research' }, respond: ({ request: q }) => {
    if (q.action === 'auth-status') { checks++; return q.check && expired ? refused(q.action) : success(q.action, { authenticated: true, username: 'person@example.test' }); }
    if (q.action === 'login') { expired = false; return success(q.action, {}); }
    if (q.action === 'mcp-environments') return expired ? refused(q.action) : success(q.action, [{ uid: 'research', name: 'Research' }, { uid: 'production', name: 'Production' }]);
    return success(q.action, []);
  } });
  const { register } = await load(); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await settle();
  let tree = await f.pane();
  assert.match(JSON.stringify(tree), /it was revoked or belongs to another backend\. Sign in again\./, 'the reason is shown, not an empty selector');
  assert.ok(f.find(tree, 'login'), 'the header offers Sign in'); assert.ok(f.find(tree, 'blocker-login'));
  assert.doesNotMatch(JSON.stringify(f.find(tree, 'login') ? tree.props.children[0] : {}), /person@example\.test/);
  assert.equal(f.calls.filter(c => c.request?.request.action === 'auth-status' && c.request.request.check === true).length, 1, 'the backend is asked once');
  await f.press('login'); await settle();
  tree = await f.pane();
  assert.match(JSON.stringify(tree), /person@example\.test/);
  assert.equal(f.find(tree, 'mcp-environment').props.value, 'research', 'the shared environment is selected again');
  assert.equal(f.calls.filter(c => c.store === 'changed:auth').length, 1, 'the other sessions are told to re-read the login');
});

test('an environment load that fails shows why, with Try again', async () => {
  let down = true;
  const f = fixture({ respond: ({ request: q }) => q.action === 'auth-status' ? success(q.action, { authenticated: true, username: 'person@example.test' })
    : q.action === 'mcp-environments' ? (down ? { schemaVersion: 1, action: q.action, status: 'failure', summary: 'MainSequence could not be reached: the request timed out after 30 s.', error: { code: 'API_ERROR', message: 'timeout' } }
      : success(q.action, [{ uid: 'research', name: 'Research' }])) : success(q.action, []) });
  const { register } = await load(); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await settle();
  await f.press('tab-Tools'); await settle();
  let tree = await f.pane();
  assert.match(JSON.stringify(f.find(tree, 'blocker-environments') ? tree : {}), /could not be reached: the request timed out/);
  assert.equal(f.find(tree, 'blocker-environments').props.label, 'Try again');
  assert.ok(f.find(tree, 'login') === undefined, 'a reachable login is not asked for again');
  down = false; await f.press('blocker-environments'); await settle();
  assert.ok(f.find(await f.pane(), 'mcp-environment'));
});

// The saved login ends at a fixed moment devtools reads from the saved session (`sessionEndsAt`).
const localTime = (...parts) => new Date(2026, 10, ...parts).getTime();
function loginFixture(options = {}) {
  const login = { endsAt: options.endsAt ?? localTime(6, 12, 30) };
  const f = fixture({ stores: options.stores, hostSessionId: options.hostSessionId, environments: { 'https://api.main-sequence.app': 'research' }, respond: ({ request: q }) => {
    const ended = login.endsAt <= f.now, data = { authenticated: !ended, username: 'person@example.test', sessionEndsAt: new Date(login.endsAt).toISOString() };
    if (q.action === 'auth-status') return q.check && ended ? { schemaVersion: 1, action: q.action, status: 'failure', summary: 'The saved session ended. Sign in again.', error: { code: 'NOT_AUTHENTICATED', message: 'ended' } }
      : { ...success(q.action, data), summary: ended ? 'The saved session ended. Sign in again.' : 'The selected session is usable.' };
    if (q.action === 'login') { login.endsAt = f.now + 5 * 86_400_000; return success(q.action, {}); }
    if (q.action === 'mcp-environments') return ended ? { schemaVersion: 1, action: q.action, status: 'failure', summary: 'ended', error: { code: 'AUTH_REJECTED', message: 'ended' } } : success(q.action, [{ uid: 'research', name: 'Research' }]);
    return success(q.action, []);
  } });
  f.now = options.now ?? localTime(5, 15, 0);
  return { f, login };
}
async function startLogin(f) {
  const { register } = await load(); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await settle();
}
const band = f => f.emit('ui.render', { component: 'AbovePrompt', surface: 'desktop', props: {} });
const shown = (f, kind) => f.calls.filter(c => c.toast && c.toast.includes(`MainSequence session ${kind}`));

const opens = f => f.calls.filter(c => c.pane?.id === 'mainsequence').length;
const startup = async f => { await f.emit('session.start', {}); await f.fire(0); await settle(); };

test('a pane left open comes back after a reload or a restart, without taking the keyboard', async () => {
  const { register } = await load(), stores = new Map(), session = hostSessionId => { const f = fixture({ stores, hostSessionId, surfaces: ['desktop'] }); register(f.on); return f; };
  const first = session('session-a'); await startup(first); assert.equal(opens(first), 0, 'nobody opened it yet');
  await first.pane(); await settle();
  await first.emit('ui.close', { id: 'mainsequence', origin: { kind: 'unload' } }); await first.emit('session.end', {}); await settle();
  const again = session('session-a'); await startup(again);
  assert.equal(opens(again), 1); assert.equal(again.calls.find(c => c.pane).pane.focus, undefined);
  await again.pane(); await again.emit('ui.render', { component: 'SessionMode', surface: 'desktop', props: {} }); await again.fire(0); await settle();
  assert.equal(opens(again), 1, 'once');
  const other = session('session-b'); await startup(other); assert.equal(opens(other), 0, 'another session keeps its own choice');
});

test('a pane the person closed stays closed after a reload or a restart', async () => {
  const { register } = await load(), stores = new Map();
  const first = fixture({ stores, surfaces: ['desktop'] }); register(first.on); await startup(first); await first.pane(); await settle();
  await first.emit('ui.close', { id: 'mainsequence', origin: { kind: 'person' } }); await settle();
  const again = fixture({ stores, surfaces: ['desktop'] }); register(again.on); await startup(again);
  assert.equal(opens(again), 0); assert.equal([...stores.keys()].some(key => key.startsWith('pane-open:')), false);
});

test('a session nobody is looking at brings its pane back when it is shown', async () => {
  const { register } = await load(), stores = new Map([['pane-open:session-1', { at: 900 }], ['pane-open:gone', { at: 1000 - 31 * 86400000 }]]);
  const f = fixture({ stores }), placed = [{ isPlaced: false, reason: 'no-surface' }, { isPlaced: true }]; let asked = 0;
  f.$.ui.open = async () => placed[asked++]; register(f.on); await startup(f);
  assert.equal(asked, 0, 'no desktop attached'); assert.equal(stores.has('pane-open:gone'), false, 'old records are dropped');
  const shown = async () => { await f.emit('ui.render', { component: 'SessionMode', surface: 'desktop', props: {} }); await settle(); await f.fire(0); await settle(); };
  await shown(); assert.equal(asked, 1); await shown(); assert.equal(asked, 2); await shown(); assert.equal(asked, 2, 'placed: nothing more to do');
});

test('a locked Linux keyring offers Retry connection, not a browser sign-in, and unlocking it loads the section', async () => {
  let locked = true;
  const refused = action => ({ schemaVersion: 1, action, status: 'failure', summary: 'The Linux Login keyring is locked.', error: { code: 'KEYRING_LOCKED', message: 'The Linux Login keyring is locked.' } });
  const respond = ({ request: q }) => locked && !['workspace-preferences', 'plugin-version'].includes(q.action) ? refused(q.action)
    : success(q.action, q.action === 'auth-status' ? { authenticated: true, username: 'Analyst' } : q.action === 'mcp-environments' ? [{ uid: 'env', name: 'Production' }] : q.action === 'workspace-preferences' ? {} : []);
  const f = fixture({ respond }); await startLogin(f);
  let tree = await f.pane();
  assert.match(JSON.stringify(tree), /Login keyring is locked/); assert.match(JSON.stringify(tree), /Keyring locked/);
  assert.equal(f.find(tree, 'retry-connection').props.label, 'Retry connection');
  assert.equal(f.find(tree, 'login'), undefined); assert.equal(f.find(tree, 'blocker-login'), undefined);
  await f.press('tab-Code'); await settle();
  const sent = action => f.calls.filter(c => c.request?.request.action === action).length;
  assert.equal(sent('repositories'), 0, 'nothing is read while the keyring is locked');
  await f.press('retry-connection'); await settle(); assert.ok(f.find(await f.pane(), 'retry-connection'), 'still locked');
  locked = false; await f.press('retry-connection'); await settle(); tree = await f.pane();
  assert.match(JSON.stringify(tree), /Analyst/); assert.equal(f.find(tree, 'retry-connection'), undefined);
  assert.equal(sent('repositories'), 1); assert.equal(sent('mcp-environments'), 1);
});

test('a keyring that locks during a session is named as soon as a read is refused', async () => {
  let locked = false;
  const f = fixture({ respond: ({ request: q }) => locked ? { schemaVersion: 1, action: q.action, status: 'failure', summary: 'The Linux Login keyring is locked.', error: { code: 'KEYRING_LOCKED', message: 'locked' } }
    : success(q.action, q.action === 'auth-status' ? { authenticated: true, username: 'Analyst' } : []) });
  await startLogin(f); await f.press('tab-Code'); await settle();
  assert.equal(f.find(await f.pane(), 'retry-connection'), undefined);
  locked = true; await f.press('list-repositories'); await settle();
  assert.ok(f.find(await f.pane(), 'retry-connection'));
});

test('a login ending within a day is warned in the pane and above the composer, and is signed out at its end', async () => {
  const { f } = loginFixture();
  await startLogin(f);
  let tree = await f.pane();
  assert.match(JSON.stringify(tree), /Your MainSequence session ends tomorrow at 12:30\. Sign in again to keep working\./);
  assert.equal(f.find(tree, 'renew-login').props.label, 'Sign in again');
  assert.match(JSON.stringify(f.find(await band(f), 'mainsequence-login-band')), /MainSequence session ends tomorrow at 12:30/);
  // One notice: claimed in the shared store, raised after the claim holds. Desktop has no notification channel, so a toast.
  assert.deepEqual(f.stores.get('login-notice'), { key: `soon:${localTime(6, 12, 30)}`, by: 'session-1' });
  await f.fire(1500);
  assert.equal(f.calls.filter(c => c.notify).length, 1); assert.equal(f.calls.find(c => c.notify).title, 'MainSequence');
  assert.equal(shown(f, 'ends tomorrow at 12:30').length, 1);
  // The timer wakes at least every ten minutes; at the end a fresh offline check shows it signed out.
  const wake = f.timers.find(t => t.once && !t.cancelled && !t.fired && t.ms === 600_050);
  assert.ok(wake, 'the login timer waits at most ten minutes');
  f.now = localTime(6, 12, 31); wake.fired = true; wake.callback(); await settle();
  tree = await f.pane();
  assert.ok(f.find(tree, 'login'), 'the header offers Sign in');
  assert.match(JSON.stringify(f.find(tree, 'step-row-login')), /Your MainSequence session ended today at 12:30\./);
  assert.match(JSON.stringify(f.find(await band(f), 'mainsequence-login-band')), /MainSequence session ended today at 12:30/);
  await f.fire(1500);
  assert.equal(shown(f, 'ended today at 12:30').length, 1);
  assert.equal(f.calls.filter(c => c.request?.request.action === 'auth-status' && c.request.request.check === true).length, 0, 'the backend is not asked');
  // Not now hides the band in this session; signing in from it starts a new login and clears it.
  f.find(await band(f), 'login-band-hide').props.onPress(); await settle();
  assert.equal(f.find(await band(f), 'mainsequence-login-band'), undefined);
  await f.press('login'); await settle();
  tree = await f.pane();
  assert.match(JSON.stringify(tree), /person@example\.test/); assert.equal(f.find(tree, 'renew-login'), undefined);
  assert.equal(f.find(await band(f), 'mainsequence-login-band'), undefined);
  await f.press('tab-Settings');
  const account = JSON.stringify(await f.pane()).match(/"(?:Connection verified|Using your saved MainSequence session)[^"]*"/)?.[0];
  assert.equal(account, '"Using your saved MainSequence session · ends on 11 Nov at 12:31"', 'Settings names when the new login ends');
});

test('one session raises the notice for a login; the others show the band without repeating it', async () => {
  const stores = new Map();
  const first = loginFixture({ stores }).f, second = loginFixture({ stores, hostSessionId: 'session-2' }).f;
  await startLogin(first); await startLogin(second);
  await first.fire(1500); await second.fire(1500);
  assert.equal(shown(first, 'ends').length + shown(second, 'ends').length, 1);
  assert.equal(stores.get('login-notice').by, 'session-1');
  for (const f of [first, second]) assert.ok(f.find(await band(f), 'login-band-sign-in'), 'every session shows the band');
});

test('a login that ended before startup shows when it ended and asks nothing of the backend', async () => {
  const { f } = loginFixture({ endsAt: localTime(2, 7, 16) });
  await startLogin(f);
  assert.equal(f.calls.filter(c => c.request?.request.action === 'mcp-environments').length, 0, 'no environment load for a signed-out login');
  await f.press('tab-Tools'); await settle();
  const tree = await f.pane();
  assert.match(JSON.stringify(tree), /Your MainSequence session ended on 2 Nov at 07:16\. Sign in again to see its MCP tools\./);
  assert.equal(f.find(tree, 'blocker-login').props.label, 'Sign in again');
  assert.equal(f.calls.filter(c => c.request?.request.action === 'auth-status' && c.request.request.check === true).length, 0);
  await f.fire(1500);
  assert.equal(shown(f, 'ended on 2 Nov at 07:16').length, 1);
});

// The worker names the page sign-in opened: the pane and the band offer its link, and say when macOS keeps a browser from it.
const signInUrl = 'http://dev-backend.test:8000/auth/cli/authorize/?client_id=mainsequence-claude-desktop-plugin&state=fixture-state';
function signInFixture({ localNetwork = true, copied = true, url = signInUrl, page = {} } = {}) {
  const { f } = loginFixture({ endsAt: localTime(2, 7, 16) });
  const original = f.$.process.spawn, copies = [], login = { cancelled: false };
  f.$.ui.copy = async args => { copies.push(args); return copied ? { isCopied: true } : { isCopied: false, reason: 'no clipboard' }; };
  f.$.process.spawn = input => { if (input.argv[2] === '--prepare') return original(input);
    const envelope = JSON.parse(input.input);
    if (envelope.request.request.action !== 'login') return original(input);
    f.calls.push(envelope);
    const lines = [{ type: 'browser', id: envelope.id, url, localNetwork, ...page }, { type: 'progress', id: envelope.id, message: 'Waiting for you to sign in in your browser…' }].map(m => JSON.stringify(m) + '\n');
    let finish; const ended = new Promise(resolve => { finish = resolve; });
    // Waits for the browser until cancelled, as the worker does.
    return { [Symbol.asyncIterator]() { return this; },
      async next() { if (lines.length) return { value: { stream: 'stdout', text: lines.shift() }, done: false }; await ended; return { value: undefined, done: true }; },
      async return(value) { login.cancelled = true; finish(); return { value, done: true }; },
      result: ended.then(() => ({ code: null, signal: 'SIGTERM' })) };
  };
  return { f, copies, login };
}

test('a sign-in waiting on a local-network page offers its link and says how macOS blocks the browser', async () => {
  const { f, copies, login } = signInFixture();
  await startLogin(f);
  await f.press('login'); await settle();
  let tree = await f.pane();
  const card = f.find(tree, 'sign-in-waiting');
  assert.ok(card, 'the pane shows the waiting sign-in');
  assert.match(JSON.stringify(card), /dev-backend\.test is on your local network, and macOS blocks a browser from it until you allow it in System Settings → Privacy & Security → Local Network/);
  assert.doesNotMatch(JSON.stringify(card), /fixture-state/, 'the link itself is not drawn');
  let footer = await band(f);
  assert.match(JSON.stringify(f.find(footer, 'mainsequence-login-band')), /Waiting for you to sign in in your browser/);
  assert.ok(f.find(footer, 'login-band-copy')); assert.equal(f.find(footer, 'login-band-sign-in'), undefined);
  f.find(tree, 'sign-in-copy').props.onPress({ surface: 'desktop' }); await settle();
  assert.deepEqual(copies, [{ text: signInUrl, surface: 'desktop' }]);
  assert.ok(f.calls.some(c => c.toast === "Sign-in link copied. Paste it into your browser's address bar."));
  // Activity is shared with the other sessions; the link is not.
  await f.fire(...new Set(f.timers.filter(t => t.once && !t.cancelled && !t.fired).map(t => t.ms).filter(ms => ms < 5_000)));
  assert.doesNotMatch(JSON.stringify([...f.stores.values()]), /fixture-state/);
  await f.press('sign-in-cancel'); await settle();
  assert.equal(login.cancelled, true);
  tree = await f.pane();
  assert.equal(f.find(tree, 'sign-in-waiting'), undefined);
  assert.equal(f.find(tree, 'login').props.disabled, undefined, 'Sign in is offered again');
  assert.ok(f.find(await band(f), 'login-band-sign-in'));
});

test('without a clipboard the sign-in link is shown to copy by hand, and a public page has no Local Network hint', async () => {
  const { f, copies } = signInFixture({ localNetwork: false, copied: false });
  await startLogin(f);
  await f.press('login'); await settle();
  let card = f.find(await f.pane(), 'sign-in-waiting');
  assert.match(JSON.stringify(card), /Page didn't open\? Copy the link and paste it into your browser\./);
  assert.doesNotMatch(JSON.stringify(card), /Local Network/);
  f.find(await band(f), 'login-band-copy').props.onPress({ surface: 'desktop' }); await settle();
  assert.equal(copies.length, 1);
  card = f.find(await f.pane(), 'sign-in-waiting');
  assert.ok(JSON.stringify(card).includes(JSON.stringify(signInUrl)), 'the link is shown');
  assert.ok(JSON.stringify(await band(f)).includes(JSON.stringify(signInUrl)));
  assert.equal(f.calls.some(c => typeof c.toast === 'string' && c.toast.startsWith('Sign-in link copied')), false);
});

// The worker read macOS's Local Network rule for the browser: the pane says what it found, not what may be.
const lanSignInUrl = 'http://dev-backend.test:8000/auth/cli/authorize/?client_id=mainsequence-claude-desktop-plugin&state=fixture-state';
test('a browser with Local Network turned off is named as the reason the sign-in page cannot load', async () => {
  const { f } = signInFixture({ url: lanSignInUrl, page: { address: '192.168.50.7', browser: { name: 'Example Browser', access: 'denied', rules: 3 } } });
  await startLogin(f);
  await f.press('login'); await settle();
  const card = f.find(await f.pane(), 'sign-in-waiting'), drawn = JSON.stringify(card);
  assert.equal(card.props.borderColor, 'error');
  assert.match(drawn, /Example Browser can't reach dev-backend\.test \(192\.168\.50\.7\): Local Network is off/);
  assert.match(drawn, /Example Browser has Local Network turned off in macOS, so it can't open the sign-in page on dev-backend\.test \(192\.168\.50\.7\)\. Turn on Example Browser in System Settings → Privacy & Security → Local Network \(it is listed 3 times, once for each copy of itself it ran from: turn on every one\), quit Example Browser \(⌘Q\) and reopen it, then sign in again\./);
  assert.doesNotMatch(drawn, /Page won't load/, 'no guess when the rule was read');
  assert.ok(f.find(card, 'sign-in-copy'), 'the link can still be copied into an allowed browser');
  const footer = JSON.stringify(f.find(await band(f), 'mainsequence-login-band'));
  assert.match(footer, /Example Browser can't reach dev-backend\.test \(192\.168\.50\.7\): Local Network is off/);
  assert.match(footer, /"color":"error"/);
});

test('an unread rule keeps the Local Network hint with the address, and an allowed browser gets none', async () => {
  let { f } = signInFixture({ url: lanSignInUrl, page: { address: '192.168.50.7', browser: { name: 'Example Browser', access: 'unknown' } } });
  await startLogin(f);
  await f.press('login'); await settle();
  let drawn = JSON.stringify(f.find(await f.pane(), 'sign-in-waiting'));
  assert.match(drawn, /Page won't load \(ERR_ADDRESS_UNREACHABLE\)\? dev-backend\.test \(192\.168\.50\.7\) is on your local network/);
  assert.match(drawn, /Waiting for you to sign in in your browser/);
  ({ f } = signInFixture({ url: lanSignInUrl, page: { address: '192.168.50.7', browser: { name: 'Example Browser', access: 'allowed' } } }));
  await startLogin(f);
  await f.press('login'); await settle();
  drawn = JSON.stringify(f.find(await f.pane(), 'sign-in-waiting'));
  assert.match(drawn, /Page didn't open\? Copy the link and paste it into your browser\./);
  assert.doesNotMatch(drawn, /Local Network/);
});

test('a worker message with an unknown state or a malformed address draws no claim', async () => {
  const { f } = signInFixture({ url: lanSignInUrl, page: { address: '<b>192.168.50.7</b>', browser: { name: 'Example Browser', access: 'blocked' } } });
  await startLogin(f);
  await f.press('login'); await settle();
  const drawn = JSON.stringify(f.find(await f.pane(), 'sign-in-waiting'));
  assert.match(drawn, /Page won't load \(ERR_ADDRESS_UNREACHABLE\)\? dev-backend\.test is on your local network/);
  assert.doesNotMatch(drawn, /<b>|Example Browser|Local Network is off/);
});

// The repositories folder is the one Codex and the mainsequence CLI keep (`mainsequence_path`); Claude's store copy follows it.
function folderFixture({ shared, saved } = {}) {
  const writes = [];
  const f = fixture({ saved, respond: ({ request: q }) => {
    if (q.action === 'workspace-preferences') return success(q.action, { backend: 'https://api.main-sequence.app', ...shared.value });
    if (q.action === 'workspace-folder') {
      writes.push(q.baseDir);
      if (q.baseDir === 'refused') return failure(q.action, 'Repositories folder is required.');
      shared.value = { baseDir: q.baseDir.startsWith('/') ? q.baseDir : `/fixture/home/${q.baseDir}`, baseDirSaved: true };
      return success(q.action, { backend: 'https://api.main-sequence.app', ...shared.value });
    }
    if (q.action === 'auth-status') return success(q.action, { authenticated: true, username: 'person@example.test' });
    return success(q.action, []);
  } });
  return { f, writes };
}
async function startFolder(f) {
  const { register } = await load(); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await settle();
  await f.openWorkspace(); await settle();
}
const folderField = async f => f.find(await f.pane(), 'field-baseDir').props.value;

test('the shared repositories folder wins at startup and Claude\'s own copy follows it', async () => {
  const shared = { value: { baseDir: '/fixture/home/mainsequence-dev', baseDirSaved: true } };
  const { f, writes } = folderFixture({ shared, saved: { baseDir: 'mainsequence-dev' } });
  await startFolder(f);
  assert.equal(await folderField(f), '/fixture/home/mainsequence-dev');
  await f.fire(800);
  assert.equal(f.stores.get('settings').baseDir, '/fixture/home/mainsequence-dev', 'the other Claude sessions get the shared folder');
  assert.deepEqual(writes, [], 'nothing is written back');
  assert.match(JSON.stringify(await f.pane()), /shared with Codex and the mainsequence CLI/);
});

test('a folder only Claude knew is saved into the shared settings once', async () => {
  const shared = { value: { baseDir: '/fixture/home/mainsequence', baseDirSaved: false } };
  const { f, writes } = folderFixture({ shared, saved: { baseDir: '/work/own' } });
  await startFolder(f);
  assert.deepEqual(writes, ['/work/own']);
  assert.equal(await folderField(f), '/work/own');
  assert.deepEqual(shared.value, { baseDir: '/work/own', baseDirSaved: true });
});

test('an edited folder is saved for Codex and the CLI once typing settles, and a refused save is shown', async () => {
  const shared = { value: { baseDir: '/fixture/home/mainsequence', baseDirSaved: true } };
  const { f, writes } = folderFixture({ shared });
  await startFolder(f);
  await f.field('baseDir', 'mainsequence-dev');
  assert.deepEqual(writes, [], 'nothing is saved while typing');
  await f.fire(800); await settle();
  assert.deepEqual(writes, ['mainsequence-dev']);
  assert.deepEqual(shared.value, { baseDir: '/fixture/home/mainsequence-dev', baseDirSaved: true });
  await f.field('baseDir', 'refused'); await f.fire(800); await settle();
  assert.match(JSON.stringify(await f.pane()), /The repositories folder could not be saved for Codex and the mainsequence CLI: Repositories folder is required\./);
});

test('a folder changed in Codex reaches an open Claude session when its pane opens again', async () => {
  const shared = { value: { baseDir: '/fixture/home/mainsequence-dev', baseDirSaved: true } };
  const { f, writes } = folderFixture({ shared });
  await startFolder(f);
  shared.value = { baseDir: '/fixture/home/codex-folder', baseDirSaved: true };
  await f.emit('ui.close', { id: 'mainsequence' });
  await f.pane(); await settle();
  assert.equal(await folderField(f), '/fixture/home/mainsequence-dev', 'a pane reopened at once reads nothing new');
  await f.emit('ui.close', { id: 'mainsequence' }); f.now += 10_000;
  await f.pane(); await settle();
  assert.equal(await folderField(f), '/fixture/home/codex-folder');
  await f.fire(800);
  assert.equal(f.stores.get('settings').baseDir, '/fixture/home/codex-folder');
  assert.deepEqual(writes, []);
});

// Releases: the deployment history of resource releases.
const relId = n => `00000000-0000-4000-8000-${String(900 + n).padStart(12, '0')}`;
const RELEASE_API = relId(1), RELEASE_AGENT = relId(2), ACTIVE_RUN = relId(10), DONE_RUN = relId(11), FAILED_RUN = relId(12);
const deploymentRow = (uid, state, extra = {}) => ({ uid, state, outcome: state === 'succeeded' ? 'deployed' : '', source: 'repository_event', commit: 'abc1234',
  releaseUid: RELEASE_API, releaseName: 'app', agentName: '', kind: 'fastapi', kindLabel: 'FastAPI', revisionUid: relId(20), repositoryName: 'Real project', branchUid: deployBranch, branchName: 'main',
  createdAt: '2026-10-21T07:50:00.000Z', startedAt: '2026-10-21T07:50:00.000Z', finishedAt: ['queued', 'running'].includes(state) ? null : '2026-10-21T07:55:00.000Z',
  durationMs: ['queued', 'running'].includes(state) ? 120000 : 300000, error: '', errorCode: '',
  steps: [{ name: 'Build', state: 'succeeded' }, { name: 'Deploy', state: ['queued', 'running'].includes(state) ? 'running' : state }], ...extra });
function releaseFixture(options = {}) {
  const live = { deploying: options.deploying !== false, others: [], hold: false, ended: null };
  const list = () => [...live.others, deploymentRow(ACTIVE_RUN, live.deploying ? 'running' : 'succeeded'),
    deploymentRow(DONE_RUN, 'succeeded', { commit: 'fff0000', createdAt: '2026-10-21T06:00:00.000Z', startedAt: '2026-10-21T06:00:00.000Z', finishedAt: '2026-10-21T06:05:00.000Z' }),
    deploymentRow(FAILED_RUN, 'failed', { releaseUid: RELEASE_AGENT, releaseName: 'tau', agentName: 'Risk Analyst', kind: 'harness_agent', kindLabel: 'Harness Agent', commit: 'bad0000',
      createdAt: '2026-10-21T05:00:00.000Z', startedAt: '2026-10-21T05:00:00.000Z', finishedAt: '2026-10-21T05:05:00.000Z', error: 'runtime_readiness_timeout: not ready', errorCode: 'runtime_readiness_timeout' })];
  const f = deployFixture({ ...options, respond: q => {
    if (q.action === 'deployment-release-history' && live.hold) return new Promise(() => {});
    if (q.action === 'deployment-release-history') {
      const found = options.empty ? [] : list().filter(row => (!q.releaseKind || row.kind === q.releaseKind) && (!q.releaseUid || row.releaseUid === q.releaseUid) && (!q.search || row.releaseName.includes(q.search)));
      return success(q.action, { environmentUid: q.environmentUid, days: q.days, count: found.length, limit: q.limit, offset: q.offset || 0, now: '2026-10-21T08:00:00.000Z', results: found.slice(q.offset || 0, (q.offset || 0) + q.limit) });
    }
    if (q.action === 'deployment-active') { const found = list().filter(row => ['queued', 'running'].includes(row.state));
      return success(q.action, { environmentUid: q.environmentUid, count: found.length, now: '2026-10-21T08:00:30.000Z', results: found }); }
    if (q.action === 'deployment-run' && [ACTIVE_RUN, DONE_RUN].includes(q.runUid)) {
      const state = q.runUid === ACTIVE_RUN && live.deploying ? 'running' : 'succeeded';
      return success(q.action, { hidden: false, uid: q.runUid, kind: 'deployment_run', now: '2026-10-21T08:01:00.000Z',
        run: { kind: 'deployment_run', uid: q.runUid, state, commit: 'abc1234', error: '', targetLabel: 'FastAPI', repositoryName: 'Real project', branchName: 'main', workflowRun: { uid: relId(30), workflowPath: '.mainsequence/workflows/deploy.yaml', state },
          steps: [{ id: 'a', state: 'succeeded' }, { id: 'b', state }], ...(state === 'succeeded' && live.ended || {}) } });
    }
    if (q.action === 'deployment-wait') return success(q.action, { hidden: false, uid: q.runUid, finished: !live.deploying, waitedMs: 120000, reads: 13, now: '2026-10-21T08:02:00.000Z',
      run: { kind: 'deployment_run', uid: q.runUid, state: live.deploying ? 'running' : 'succeeded', commit: 'abc1234', repositoryName: 'Real project', branchName: 'main', targetLabel: 'FastAPI', steps: [{ key: 'deploy', state: live.deploying ? 'running' : 'succeeded' }] } });
    return options.respond?.(q);
  } });
  f.live = live;
  return f;
}
const pollTimers = (f, ms) => f.timers.filter(t => t.ms === ms && !t.cancelled && !t.once);
// Release times show in the machine's zone; the expectations are written in it too.
const shownTime = iso => { const d = new Date(iso), two = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`; };
const localZone = iso => { const offset = -new Date(iso).getTimezoneOffset(), m = Math.abs(offset), two = n => String(n).padStart(2, '0'); return offset ? `UTC${offset > 0 ? '+' : '-'}${two(Math.floor(m / 60))}:${two(m % 60)}` : 'UTC'; };
const clockTime = iso => { const d = new Date(iso), two = n => String(n).padStart(2, '0'); return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };
const esc = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const historyReads = f => deployRequests(f, 'deployment-release-history');

test('Releases is the deployment history of resource releases, one row per deployment, newest first', async () => {
  const { register } = await load(); const f = releaseFixture({ deploying: false }); register(f.on); await f.start();
  await f.press('tab-Releases'); await flush();
  const reads = historyReads(f);
  assert.equal(reads.length, 1, 'one read opens the section'); assert.equal(reads[0].environmentUid, 'env-1'); assert.equal(reads[0].days, 1, 'the history opens on the last day');
  assert.equal(reads[0].limit, 25); assert.equal(reads[0].releaseKind, undefined);
  let tree = await f.pane(); const text = JSON.stringify(tree);
  assert.match(text, /Deployment history/); assert.match(text, /Research · 3 deployments · last day/);
  const at = [ACTIVE_RUN, DONE_RUN, FAILED_RUN].map(uid => text.indexOf(`release-deployment-${uid}"`));
  assert.ok(at[0] > 0 && at[0] < at[1] && at[1] < at[2], 'newest first, and a release deployed twice has two rows');
  assert.ok(text.indexOf('"releases-refresh"') > 0 && text.indexOf('"releases-refresh"') < at[0], 'Refresh is beside the heading, above the history');
  assert.notEqual(f.find(tree, 'releases-refresh').props.plain, true, 'a full button, not a dim link');
  const done = JSON.stringify(f.find(tree, `release-deployment-${DONE_RUN}`)), failed = JSON.stringify(f.find(tree, `release-deployment-${FAILED_RUN}`));
  assert.match(done, /Real project · app/, 'the repository leads, as release names repeat'); assert.match(done, /FastAPI/);
  assert.match(done, new RegExp(esc(`main · fff0000 · ${shownTime('2026-10-21T06:00:00.000Z')} (2h ago)`)));
  assert.match(done, /2 of 2 stages · 5m 0s · Repository event/); assert.match(done, /● Succeeded/);
  assert.match(failed, /Real project · Risk Analyst/); assert.match(failed, /! Failed/); assert.match(failed, /1 of 2 stages · Deploy · 5m 0s/); assert.match(failed, /runtime_readiness_timeout: not ready/);
  assert.match(text, new RegExp(esc(`Times in ${localZone('2026-10-21T08:00:00.000Z')}.`)), 'the zone of those times is named');
  assert.doesNotMatch(text, /\bruns?\b|\d of \d+ ok|All deployments|Workflow/i, 'no runs, dots of other runs, workflows or other deployments');
  assert.equal(pollTimers(f, 30000).length, 1, 'one 30 s check for new deployments while the section is shown, even when nothing deploys');
  assert.equal(pollTimers(f, 15000).length, 0, 'nothing is watched until Notify me');
  assert.match(text, new RegExp(esc(`last day · updated ${clockTime('2026-10-21T08:00:00.000Z')}`)), 'the heading says when the history was read');
  assert.match(text, /Checks for new deployments every 30 s/);
  assert.deepEqual(['releases-days-1', 'releases-days-7', 'releases-days-30', 'releases-days-90'].map(key => f.find(tree, key)?.props.variant === 'primary'), [true, false, false, false]);
  await f.press('releases-days-30'); await flush();
  assert.equal(historyReads(f).at(-1).days, 30, 'a longer window is read only when chosen'); assert.match(JSON.stringify(await f.pane()), /last 30 days/);
  await f.press('releases-kind-harness_agent'); await flush();
  assert.equal(historyReads(f).at(-1).releaseKind, 'harness_agent', 'the type is filtered by the backend');
  tree = await f.pane(); assert.ok(f.find(tree, `release-deployment-${FAILED_RUN}`)); assert.equal(f.find(tree, `release-deployment-${DONE_RUN}`), undefined);
});

test('a blocked deployment without an error says why by its outcome', async () => {
  const { register } = await load(); const f = releaseFixture({ deploying: false }); register(f.on);
  f.live.others = [deploymentRow(relId(14), 'blocked', { outcome: 'workflow_prerequisite_failed' })];
  await f.start(); await f.press('tab-Releases'); await flush();
  assert.match(JSON.stringify(f.find(await f.pane(), `release-deployment-${relId(14)}`)), /Workflow prerequisite failed/);
});

// MetaTables on 2026-11-23: the workflow's migrate step failed, so the API and agent deployments it would have made were blocked.
const METATABLES_BLOCK = { workflowRunUid: relId(31), workflowPath: '.mainsequence/workflows/metatables-api.yaml', workflowState: 'failed', steps: [{ key: 'migrate', state: 'failed' }] };
test('a blocked deployment names the workflow step that failed, as Command Center does', async () => {
  const { register } = await load(); const f = releaseFixture({ deploying: false }); register(f.on);
  f.live.others = [deploymentRow(relId(14), 'blocked', { outcome: 'workflow_prerequisite_failed', blockedBy: METATABLES_BLOCK,
    steps: [{ name: 'Resolve revision', state: 'skipped' }, { name: 'Deploy runtime', state: 'skipped' }] })];
  await f.start(); await f.press('tab-Releases'); await flush();
  const row = JSON.stringify(f.find(await f.pane(), `release-deployment-${relId(14)}`));
  assert.match(row, /metatables-api\.yaml: migrate failed/); assert.doesNotMatch(row, /Workflow prerequisite failed/);
  const told = (await f.emit('tool.call', { tool: 'mcp__mainsequence__ms_releases', tool_use_id: 'b1', action: 'history' })).result[0].text;
  assert.match(told, /blocked · 0 of 2 stages · 5m 0s · repository event · metatables-api\.yaml: migrate failed · deployment/, 'the model is told the same');
});

test('blocked text groups the failed steps by state and falls back to the workflow state', async () => {
  const { blockedText } = await import(pathToFileURL(path.resolve(__dirname, '../manifests/claude/hooks/deploymentView.mjs')).href);
  assert.equal(blockedText(METATABLES_BLOCK), 'metatables-api.yaml: migrate failed');
  assert.equal(blockedText({ ...METATABLES_BLOCK, steps: [{ key: 'image', state: 'failed' }, { key: 'agent_image', state: 'failed' }, { key: 'migrate', state: 'timed_out' }] }),
    'metatables-api.yaml: image and agent_image failed, migrate timed out');
  assert.equal(blockedText({ workflowPath: '', workflowState: 'cancelled', steps: [] }), 'Workflow: the workflow cancelled');
  assert.equal(blockedText(null), ''); assert.equal(blockedText({ steps: [] }), '');
});

test('a watched deployment that ends blocked says which workflow step failed', async () => {
  const { register } = await load(); const f = releaseFixture(); register(f.on); await f.start();
  await f.press('tab-Releases'); await flush(); await f.press(`release-watch-${ACTIVE_RUN}`); await flush();
  f.live.deploying = false; f.live.ended = { state: 'blocked', outcome: 'workflow_prerequisite_failed', blockedBy: METATABLES_BLOCK };
  pollTimers(f, 15000)[0].callback(); await flush(); await flush();
  assert.ok(f.calls.some(c => c.toast === 'Real project · app: the deployment blocked — metatables-api.yaml: migrate failed.'), JSON.stringify(f.calls.filter(c => c.toast)));
});

const readingBar = (tree, f, key = 'releases-reading') => { const box = f.find(tree, key); return box && box.props.children[0]; };
test('a read the person starts shows a progress bar until it answers; the 30 s check shows none', async () => {
  const { register } = await load(); const f = releaseFixture(); register(f.on); await f.start();
  f.live.hold = true; await f.press('tab-Releases'); await flush();
  assert.deepEqual(readingBar(await f.pane(), f), { type: 'Progress', props: { label: 'Loading deployment history' } }, 'opening the section');
  f.live.hold = false; await f.press('releases-refresh'); await flush(); await flush();
  assert.equal(f.find(await f.pane(), 'releases-reading'), undefined, 'gone once the history answers');
  f.live.hold = true; await f.press('releases-refresh'); await flush();
  assert.equal(readingBar(await f.pane(), f).props.label, 'Refreshing deployment history');
  await f.press('releases-days-30'); await flush();
  assert.equal(readingBar(await f.pane(), f).props.label, 'Loading the last 30 days', 'the newest read names itself');
  await f.press('releases-kind-harness_agent'); await flush();
  assert.equal(readingBar(await f.pane(), f).props.label, 'Loading deployment history');
  f.live.hold = false; await f.press('releases-refresh'); await flush(); await flush();
  assert.equal(f.find(await f.pane(), 'releases-reading'), undefined);
  // A deployment that ends makes the 30 s check read the history again, quietly.
  f.live.hold = true; f.live.deploying = false; f.now += 26000; pollTimers(f, 30000)[0].callback(); await flush(); await flush();
  assert.equal(historyReads(f).at(-1).days, 30, 'the check read the history again');
  assert.equal(f.find(await f.pane(), 'releases-reading'), undefined, 'and showed no bar');
});

test('Load more shows its bar by the button, and a host without Progress says it in text', async () => {
  const { register } = await load(); const f = releaseFixture({ deploying: false, withoutProgress: true }); register(f.on); await f.start();
  f.live.hold = true; await f.press('tab-Releases'); await flush();
  assert.match(JSON.stringify(f.find(await f.pane(), 'releases-reading')), /Loading deployment history…/);
  const many = releaseFixture({ deploying: false }); register(many.on); await many.start();
  many.live.others = Array.from({ length: 30 }, (_, n) => deploymentRow(relId(40 + n), 'succeeded'));
  await many.press('tab-Releases'); await flush(); await flush();
  many.live.hold = true; await many.press('releases-more'); await flush();
  const tree = await many.pane();
  assert.equal(readingBar(tree, many, 'releases-reading-more').props.label, 'Loading more deployments'); assert.equal(many.find(tree, 'releases-reading'), undefined, 'not above the rows');
});

test('an empty history says there were no deployments', async () => {
  const { register } = await load(); const none = releaseFixture({ empty: true }); register(none.on); await none.start();
  await none.press('tab-Releases'); await flush();
  const text = JSON.stringify(await none.pane());
  assert.match(text, /No deployments in the last day/); assert.match(text, /Choose a longer window/); assert.doesNotMatch(text, /No runs|no runs/);
});

test('a history longer than a page loads more from where it stopped', async () => {
  const { register } = await load(); const f = releaseFixture({ deploying: false }); register(f.on);
  f.live.others = Array.from({ length: 27 }, (_, n) => deploymentRow(relId(40 + n), 'succeeded'));
  await f.start(); await f.press('tab-Releases'); await flush();
  assert.equal(f.find(await f.pane(), `release-deployment-${FAILED_RUN}`), undefined);
  await f.press('releases-more'); await flush();
  assert.equal(historyReads(f).at(-1).offset, 25);
  const tree = await f.pane();
  assert.ok(f.find(tree, `release-deployment-${relId(40)}`), 'the first page stays'); assert.ok(f.find(tree, `release-deployment-${FAILED_RUN}`)); assert.equal(f.find(tree, 'releases-more'), undefined);
});

test('a deployment opens its stages and logs under its own name, without the workflow run', async () => {
  const { register } = await load(); const f = releaseFixture({ deploying: false }); register(f.on); await f.start();
  await f.press('tab-Releases'); await flush(); await f.press(`release-open-${DONE_RUN}`); await flush();
  const read = deployRequests(f, 'deployment-run').at(-1); assert.equal(read.runUid, DONE_RUN); assert.equal(read.kind, 'deployment_run');
  const tree = await f.pane(), text = JSON.stringify(tree);
  assert.match(JSON.stringify(f.find(tree, 'deploy-back')), /← Releases/); assert.match(text, /Real project · app/);
  assert.equal(f.find(tree, `deploy-workflow-${relId(30)}`), undefined); assert.doesNotMatch(text, /workflow run|This run/i);
  await f.press('deploy-back'); await flush();
  assert.ok(f.find(await f.pane(), `release-deployment-${DONE_RUN}`), 'Back returns to the history');
});

test('while the section is shown, one shared check every 30 s re-reads the history only when a deployment ends or starts', async () => {
  const { register } = await load(); const stores = new Map();
  const f = releaseFixture({ stores }); register(f.on); await f.start();
  await f.press('tab-Releases'); await flush();
  const tree = await f.pane();
  assert.match(JSON.stringify(f.find(tree, `release-deployment-${ACTIVE_RUN}`)), /1 of 2 stages · Deploy · 10m 0s so far/);
  assert.match(JSON.stringify(tree), /Checks for new deployments every 30 s/);
  assert.equal(pollTimers(f, 30000).length, 1, 'one 30 s check while a shown deployment is in progress');
  pollTimers(f, 30000)[0].callback(); await flush(); await flush();
  assert.equal(deployRequests(f, 'deployment-active').length, 1); assert.equal(historyReads(f).length, 1, 'still in progress: the history is not read again');
  assert.match(JSON.stringify(await f.pane()), /10m 30s so far/, 'the check moves its progress on');
  assert.equal(stores.get('release-deployments-active').deployments.length, 1, 'the check is shared through the store');
  // Another session's tick within 25 s reuses the shared answer.
  const g = releaseFixture({ stores, hostSessionId: 'session-2' }); register(g.on); await g.start(); await g.press('tab-Releases'); await flush();
  pollTimers(g, 30000)[0].callback(); await flush(); await flush();
  assert.equal(deployRequests(g, 'deployment-active').length, 0, 'a second session reads the shared check instead of the backend');
  f.now += 26000; f.live.others = [deploymentRow(relId(13), 'queued', { releaseName: 'other', createdAt: '2026-10-21T08:00:20.000Z' })];
  pollTimers(f, 30000)[0].callback(); await flush(); await flush(); await flush();
  assert.equal(historyReads(f).length, 2, 'one started: the history is read once more'); assert.ok(f.find(await f.pane(), `release-deployment-${relId(13)}`));
  f.now += 26000; f.live.others = []; f.live.deploying = false; pollTimers(f, 30000)[0].callback(); await flush(); await flush(); await flush();
  assert.equal(deployRequests(f, 'deployment-active').length, 3);
  assert.equal(historyReads(f).length, 3, 'they ended: the history is read once more');
  assert.equal(pollTimers(f, 30000).length, 1, 'nothing deploys any more: the check goes on, so the next deployment appears by itself');
  assert.match(JSON.stringify(await f.pane()), new RegExp(esc(`updated ${clockTime('2026-10-21T08:00:00.000Z')}`)));
  f.live.deploying = true; await f.press('releases-refresh'); await flush();
  assert.equal(pollTimers(f, 30000).length, 1); await f.press('tab-Tools'); assert.equal(pollTimers(f, 30000).length, 0, 'leaving the section stops the check');
  await f.press('tab-Releases'); await flush(); assert.equal(pollTimers(f, 30000).length, 1);
  await f.emit('ui.close', { id: 'mainsequence', origin: { kind: 'person' } }); assert.equal(pollTimers(f, 30000).length, 0, 'a closed pane checks nothing');
  await f.pane(); await flush(); const timer = pollTimers(f, 30000)[0]; assert.ok(timer, 'a draw of the reopened pane resumes it');
  for (let i = 0; i < 121; i++) { f.now += 26000; timer.callback(); await flush(); }
  assert.equal(pollTimers(f, 30000).length, 0, 'an hour of checks pauses'); assert.match(JSON.stringify(await f.pane()), /Auto-refresh paused after an hour/);
});

test('a deployment that starts after the history was read appears at the next check, and Refresh never waits for a read under way', async () => {
  const { register } = await load(); const f = releaseFixture({ deploying: false }); register(f.on); await f.start();
  await f.press('tab-Releases'); await flush();
  assert.equal(f.find(await f.pane(), `release-deployment-${relId(15)}`), undefined);
  f.now += 26000; f.live.others = [deploymentRow(relId(15), 'queued', { repositoryName: 'Markets', releaseName: 'api', createdAt: '2026-10-21T08:00:20.000Z', steps: [{ name: 'Build', state: 'queued' }] })];
  pollTimers(f, 30000)[0].callback(); await flush(); await flush(); await flush();
  assert.equal(deployRequests(f, 'deployment-active').length, 1, 'the check finds it'); assert.equal(historyReads(f).length, 2, 'and the history is read once more');
  const row = JSON.stringify(f.find(await f.pane(), `release-deployment-${relId(15)}`));
  assert.match(row, /Markets · api/); assert.match(row, /Queued/);
  // A read that never answers does not hold Refresh: the next press reads again, and the newest read is shown.
  f.live.hold = true; await f.press('releases-refresh'); await flush();
  assert.match(JSON.stringify(f.find(await f.pane(), 'releases-refresh')), /Refreshing…/);
  f.live.hold = false; await f.press('releases-refresh'); await flush(); await flush();
  assert.equal(historyReads(f).length, 4, 'the second press read again');
  assert.doesNotMatch(JSON.stringify(f.find(await f.pane(), 'releases-refresh')), /Refreshing…/, 'the newest read is shown');
});

test('Notify me follows one deployment every 15 s in the status line and says how it ended', async () => {
  const { register } = await load(); const f = releaseFixture(); register(f.on); await f.start();
  await f.press('tab-Releases'); await flush(); await f.press(`release-watch-${ACTIVE_RUN}`); await flush();
  assert.equal(pollTimers(f, 15000).length, 1, 'one 15 s watch'); assert.match(JSON.stringify(f.find(await f.pane(), `release-deployment-${ACTIVE_RUN}`)), /Watching/);
  assert.equal(f.calls.filter(c => 'status' in c).at(-1).status, 'MainSequence: deploying Real project · app 1/2');
  await f.press('tab-Home'); assert.equal(pollTimers(f, 15000).length, 1, 'the watch outlives the section');
  pollTimers(f, 15000)[0].callback(); await flush(); await flush();
  assert.equal(deployRequests(f, 'deployment-run').at(-1).runUid, ACTIVE_RUN);
  f.live.deploying = false; pollTimers(f, 15000)[0].callback(); await flush(); await flush();
  assert.equal(pollTimers(f, 15000).length, 0, 'the watch ends with the deployment');
  assert.ok(f.calls.some(c => c.toast === 'Real project · app deployed abc1234.'), 'a toast says it deployed');
  assert.equal(f.calls.filter(c => 'status' in c).at(-1).status, undefined, 'the status line clears');
});

test('ms_releases reads the deployment history, says what deploys and waits for a deployment, without confirmation', async () => {
  const { register } = await load(); const f = releaseFixture(); register(f.on); await f.start();
  const spec = f.registered.find(t => t.name === 'ms_releases'); assert.ok(spec); assert.match(spec.description, /Research/); assert.match(spec.description, /never deploys/);
  assert.match(spec.description, /never workflow runs, Jobs or image builds/);
  assert.deepEqual(spec.inputSchema.properties.action.enum, ['history', 'active', 'wait']);
  const asks = f.$.ui.ask; f.$.ui.ask = async () => assert.fail('a read-only tool needs no confirmation');
  const call = async (input, id) => f.emit('tool.call', { tool: 'mcp__mainsequence__ms_releases', tool_use_id: id, ...input });
  const all = (await call({ action: 'history' }, 'r1')).result[0].text;
  assert.equal(historyReads(f).at(-1).days, 1, 'history defaults to the last day');
  assert.match(all, new RegExp(esc(`Environment: Research · times in ${localZone('2026-10-21T08:00:00.000Z')} · last day`)));
  assert.match(all, new RegExp(esc(`● started ${shownTime('2026-10-21T06:00:00.000Z')} (2h ago), ended ${shownTime('2026-10-21T06:05:00.000Z')} · Real project · app (FastAPI) · main · fff0000 · succeeded`)));
  assert.match(all, /Real project · Risk Analyst \[tau\] \(Harness Agent\)/);
  const named = (await call({ action: 'history', release: 'app', days: 7 }, 'r2')).result[0].text;
  assert.equal(historyReads(f).at(-1).days, 7); assert.match(named, /Real project · app/); assert.doesNotMatch(named, /Risk Analyst/);
  assert.match((await call({ action: 'history', release: 'Risk Analyst' }, 'r3')).result[0].text, /Risk Analyst \[tau\]/, 'an agent is found by its own name');
  await call({ action: 'history', release: RELEASE_AGENT }, 'r3b'); assert.equal(historyReads(f).at(-1).releaseUid, RELEASE_AGENT);
  assert.match((await call({ action: 'history', release: 'nope' }, 'r3c')).result[0].text, /No deployments of nope in the last day/);
  assert.match((await call({ action: 'active' }, 'r4')).result[0].text, /◌ started .* Real project · app \(FastAPI\) · main · abc1234 · running/);
  const waiting = await call({ action: 'wait', release: 'app', timeoutSeconds: 60 }, 'r5');
  assert.equal(deployRequests(f, 'deployment-wait').at(-1).runUid, ACTIVE_RUN); assert.equal(deployRequests(f, 'deployment-wait').at(-1).timeoutSeconds, 60);
  assert.match(waiting.result[0].text, /Still running after 120 s \(0 of 1 stages done\)\. Call wait again with runUid/);
  f.live.others = [deploymentRow(relId(13), 'queued', { repositoryName: 'Other project', releaseUid: relId(3) })];
  assert.match((await call({ action: 'wait', release: 'app' }, 'r5b')).result[0].text, /Several deployments in progress match app/, 'a shared name never waits for a guess');
  f.live.others = []; f.live.deploying = false;
  const done = await call({ action: 'wait', runUid: ACTIVE_RUN }, 'r6');
  assert.equal(deployRequests(f, 'deployment-wait').at(-1).timeoutSeconds, 120); assert.match(done.result[0].text, /Deployment succeeded after waiting 120 s/);
  assert.match((await call({ action: 'wait', release: 'app' }, 'r7')).result[0].text, /app is not deploying now\. Its newest deployment:/);
  assert.match((await call({ action: 'list' }, 'r8')).result[0].text, /action is history, active or wait/);
  f.$.ui.ask = asks;
  const none = releaseFixture({ noEnvironment: true }); register(none.on); await none.start();
  assert.equal(none.registered.some(t => t.name === 'ms_releases'), false);
  assert.match((await none.emit('tool.call', { tool: 'mcp__mainsequence__ms_releases', tool_use_id: 'r9', action: 'history' })).deny, /Choose a MainSequence organization environment/);
});

// The onboarding checklist as devtools reads it from the platform: every step it sends, with labels and actions.
const onboardingBody = cloud => ({ steps: [
  { key: 'connect_code_assistant', scope: 'user', place: 'command_center', status: 'done', turned_off: false, completed_at: '2026-01-02T03:04:05Z', completed_how: 'recorded' },
  { key: 'connect_cloud', scope: 'organization', place: 'command_center', status: cloud, turned_off: false, completed_at: null, completed_how: null }] });
const onboardingRead = (action, cloud) => { const checklist = devtools.parseOnboardingChecklist(onboardingBody(cloud)); return { ...success(action, checklist), summary: devtools.onboardingSummary(checklist) }; };
function onboardingFixture({ saved, onboarding = () => onboardingRead('onboarding', 'todo') } = {}) {
  return fixture({ saved, respond: domain => {
    const action = domain.request.action;
    if (action === 'auth-status') return success(action, { authenticated: true, username: 'fixture-user', backend: 'https://api.example.test' });
    if (action === 'onboarding') return onboarding(domain.request);
    if (action === 'onboarding-step') return onboardingRead(action, domain.request.stepAction === 'mark_done' ? 'done' : 'todo');
    if (action === 'onboarding-link') return success(action, { url: 'https://cc.example/app' });
    return success(action, {});
  } });
}
const sent = (f, action) => f.calls.filter(call => call.request?.request.action === action).map(call => call.request.request);

test('Tutorials opens the current onboarding step, where it is done, and the person changes it there', async () => {
  const { register } = await load(); const f = onboardingFixture({ saved: { commandCenterUrl: 'https://cc.example' } }); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
  await f.press('tab-Tutorials'); await flush();
  const text = JSON.stringify(await f.pane());
  assert.match(text, /"Tutorials".*1 of 2 done.*Step 2 of 2 · ↗ Command center.*Connect cloud.*"Todo"/s);
  // The done step is one line, not open.
  assert.match(text, /✓ Connect code assistant/);
  // The checklist is read as the signed-in account; it needs no environment.
  assert.deepEqual(sent(f, 'onboarding'), Array(2).fill({ action: 'onboarding', backend: 'https://api.main-sequence.app', expectedAccount: 'fixture-user' }), 'at startup for the step card, and as the section opens');
  await f.press('tab-Home'); assert.doesNotMatch(JSON.stringify(await f.pane()), /Connect cloud|of 2 done/, 'Home has no tutorial'); await f.press('tab-Tutorials'); await flush();
  assert.equal(f.find(await f.pane(), 'tutorial-step-connect_code_assistant'), undefined);
  assert.equal(f.find(await f.pane(), 'tutorial-connect_code_assistant-redo'), undefined);
  assert.equal(f.find(await f.pane(), 'tutorial-connect_cloud-open').props.variant, 'primary', 'the step leads with Command Center');
  assert.ok(f.find(await f.pane(), 'tutorial-connect_cloud-turn_off'));
  await f.press('tutorial-connect_cloud-open');
  assert.deepEqual(sent(f, 'onboarding-link'), [{ action: 'onboarding-link', commandCenterUrl: 'https://cc.example' }]);
  assert.ok(f.calls.some(call => call.toast === 'onboarding-link completed.'));
  await f.press('tutorial-connect_cloud-mark_done');
  assert.deepEqual(sent(f, 'onboarding-step'), [{ action: 'onboarding-step', backend: 'https://api.main-sequence.app', expectedAccount: 'fixture-user', stepKey: 'connect_cloud', stepAction: 'mark_done' }]);
  // The answer is the checklist: every step is settled, so the counts say so, with the tutorial folded.
  const tree = await f.pane();
  assert.match(JSON.stringify(tree), /2 of 2 done/);
  assert.equal(f.find(tree, 'tutorial-step-connect_cloud'), undefined); assert.equal(f.find(tree, 'tutorial-connect_cloud-redo'), undefined);
  await f.press('tutorial-open');
  assert.equal(sent(f, 'onboarding-link').length, 2);
  // Nothing in Activity: the checklist is not an operation.
  await f.press('tab-Activity'); assert.doesNotMatch(JSON.stringify(await f.pane()), /onboarding/i);
  // Back on Tutorials it is read again, and only then: no timer re-reads it.
  const reads = sent(f, 'onboarding').length; await f.press('tab-Home'); await f.press('tab-Tutorials'); await flush();
  assert.equal(sent(f, 'onboarding').length, reads + 1);
  await f.press('tutorial-refresh'); assert.equal(sent(f, 'onboarding').length, reads + 2);
});

test('Tutorials shows every tutorial the platform sends, open at the step the person is on, also one the plugin has never heard of', async () => {
  const at = (key, tutorial, extra = {}) => ({ key, scope: 'user', place: 'command_center', tutorial, status: 'done', turned_off: false, completed_at: null, completed_how: null, answer: null, repository_name: null, ...extra });
  const own = { place: 'harness', status: 'todo', repository_name: 'example-tutorial' };
  let steps = [at('connect_code_assistant', 'platform_setup'), at('connect_cloud', 'platform_setup'), at('install_metatables', 'projects'), at('explore_project', 'projects', { status: 'todo', turned_off: true }),
    at('push_tutorial_repository', 'own_project', { place: 'harness' }), at('run_migration_job', 'own_project', own), at('a_future_step', 'own_project', own)];
  const read = () => { const checklist = devtools.parseOnboardingChecklist({ steps }); return { ...success('onboarding', checklist), summary: devtools.onboardingSummary(checklist) }; };
  const { register } = await load(); const f = onboardingFixture({ onboarding: read, saved: { commandCenterUrl: 'https://cc.example' } }); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
  await f.press('tab-Tutorials'); await flush();
  let tree = await f.pane(); const text = JSON.stringify(tree);
  assert.match(text, /4 of 6 done.*1\. Platform setup · 2 of 2 done.*2\. Projects · 1 of 1 done.*3\. Own project.*1 of 3 done.*✓ Push tutorial repository.*Step 2 of 3.*Run migration job.*example-tutorial.*"Todo".*○ A future step/s);
  assert.doesNotMatch(text, /Command center|Harness/i);
  // Done here, so it leads with Ask Claude and offers no link; the settled tutorials are folded.
  assert.equal(f.find(tree, 'tutorial-run_migration_job-ask').props.variant, 'primary');
  assert.notEqual(f.find(tree, 'tutorial-run_migration_job-mark_done').props.variant, 'primary');
  assert.equal(f.find(tree, 'tutorial-run_migration_job-open'), undefined);
  assert.equal(f.find(tree, 'tutorial-show-connect_cloud'), undefined);
  // A folded tutorial unfolds, and a turned-off step can be turned on from there.
  await f.press('toggle-tutorial-projects'); await f.press('tutorial-show-explore_project'); tree = await f.pane();
  assert.match(JSON.stringify(tree), /– Explore project · Turned off/);
  await f.press('tutorial-explore_project-turn_on');
  assert.deepEqual(sent(f, 'onboarding-step').map(({ stepKey, stepAction }) => [stepKey, stepAction]), [['explore_project', 'turn_on']]);
  // The platform's label for a step done here is shown as it is; the arrow is for steps done elsewhere.
  steps = [at('run_migration_job', 'own_project', { ...own, title: 'Run the migration job', place_label: 'In your code assistant', status_label: 'To do' })];
  await f.press('tutorial-refresh'); await flush();
  assert.match(JSON.stringify(await f.pane()), /Step 1 of 1 · In your code assistant.*Run the migration job.*"To do"/s);
  // A step this version cannot read is named, and the card never says that everything is done.
  steps = [at('connect_cloud', 'platform_setup'), at('later', 'platform_setup', { status: null })];
  await f.press('tutorial-refresh'); await flush();
  assert.match(JSON.stringify(await f.pane()), /1 more step needs a newer MainSequence plugin/);
});

test('a step done here shows its note and what completes it, and Ask Claude drafts continuing its repository’s tutorial up to it', async () => {
  const note = 'Done in your code assistant, as you follow the tutorial in example-tutorial.';
  let steps = [{ key: 'run_migration_job', scope: 'user', place: 'harness', tutorial: 'own_project', status: 'todo', turned_off: false, completed_at: null, completed_how: null,
    answer: null, repository_name: 'example-tutorial', repository_uid: 'repo-uid', title: 'Run the migration job', note, completed_when: 'Done when its migration job succeeded.' }];
  const read = () => { const checklist = devtools.parseOnboardingChecklist({ steps }); return { ...success('onboarding', checklist), summary: devtools.onboardingSummary(checklist) }; };
  const { register } = await load(); const f = onboardingFixture({ onboarding: read }); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
  await f.press('tab-Tutorials'); await flush();
  const tree = await f.pane();
  assert.match(JSON.stringify(tree), /Run the migration job.*Done in your code assistant, as you follow the tutorial in example-tutorial\..*Done when its migration job succeeded\./s);
  // Asking is what the step needs, so it leads; marking it done by hand follows.
  assert.equal(f.find(tree, 'tutorial-run_migration_job-ask').props.variant, 'primary');
  assert.notEqual(f.find(tree, 'tutorial-run_migration_job-mark_done').props.variant, 'primary');
  await f.press('tutorial-run_migration_job-ask'); await flush();
  const request = 'Continue the MainSequence tutorial in example-tutorial up to the step “Run the migration job”. Done when its migration job succeeded.';
  assert.deepEqual(f.calls.filter(call => call.filled).map(call => call.filled), [{ text: request, mode: 'replace' }]);
  assert.deepEqual(sent(f, 'onboarding-step'), [], 'asking changes no step');
  // Words an older platform sent as instructions change nothing: the step and its request read the same.
  steps = [{ ...steps[0], instructions: 'Push example-tutorial and follow its migration job.' }];
  f.draft = ''; await f.press('tutorial-refresh'); await flush();
  assert.doesNotMatch(JSON.stringify(await f.pane()), /Push example-tutorial/);
  await f.press('tutorial-run_migration_job-ask'); await flush();
  assert.deepEqual(f.calls.filter(call => call.filled).map(call => call.filled.text), [request, request]);
  // A done or turned-off step has nothing to ask.
  steps = [{ ...steps[0], status: 'done' }]; await f.press('tutorial-refresh'); await flush();
  await f.press('toggle-tutorial-own_project'); await f.press('tutorial-show-run_migration_job'); await flush();
  assert.ok(f.find(await f.pane(), 'tutorial-run_migration_job-redo')); assert.equal(f.find(await f.pane(), 'tutorial-run_migration_job-ask'), undefined);
  steps = [{ ...steps[0], status: 'todo', turned_off: true }]; await f.press('tutorial-refresh'); await flush();
  assert.ok(f.find(await f.pane(), 'tutorial-run_migration_job-turn_on')); assert.equal(f.find(await f.pane(), 'tutorial-run_migration_job-ask'), undefined);
});

test('the checklist offers no Command Center link without its URL, and a person without an Organization has no card', async () => {
  const { register } = await load(); const f = onboardingFixture(); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
  await f.press('tab-Tutorials'); await flush();
  const tree = await f.pane();
  assert.ok(f.find(tree, 'tutorial-step-connect_cloud')); assert.equal(f.find(tree, 'tutorial-connect_cloud-open'), undefined);
  assert.equal(f.find(tree, 'tutorial-connect_cloud-mark_done').props.variant, 'primary');
  const g = onboardingFixture({ onboarding: () => ({ schemaVersion: 1, action: 'onboarding', status: 'failure', summary: 'Onboarding requires a user organization.', error: { code: 'FORBIDDEN', message: 'Onboarding requires a user organization.' } }) });
  register(g.on); await g.emit('session.start', { surface: 'desktop' }); for (const timer of g.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
  await g.press('tab-Tutorials'); await flush();
  assert.match(JSON.stringify(await g.pane()), /MainSequence has no tutorials for this account\./);
  assert.equal(await g.emit('ui.render', { component: 'AbovePrompt', surface: 'desktop', props: {} }) && g.find(await g.emit('ui.render', { component: 'AbovePrompt', surface: 'desktop', props: {} }), 'mainsequence-tutorial-card'), undefined);
});

test('a failed read says why in the card, with Check again, above the step last read', async () => {
  const { register } = await load();
  const failed = () => ({ schemaVersion: 1, action: 'onboarding', status: 'failure', summary: 'The backend returned HTTP 500 for POST /auth/token/refresh/.', error: { code: 'API_ERROR', message: 'The backend returned HTTP 500 for POST /auth/token/refresh/.' } });
  let answer = failed;
  const f = onboardingFixture({ onboarding: () => answer() }); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
  await f.press('tab-Tutorials'); await flush();
  let tree = await f.pane();
  assert.match(JSON.stringify(tree), /"Tutorials".*! Your onboarding checklist could not be read\. The backend returned HTTP 500 for POST \/auth\/token\/refresh\/\./s);
  assert.ok(f.find(tree, 'tutorial-refresh'), 'the card offers Check again');
  assert.equal(f.find(tree, 'tutorial-step-connect_cloud'), undefined, 'there is no checklist to show yet');
  // Check again reads it again, and the checklist replaces the failure.
  answer = () => onboardingRead('onboarding', 'todo');
  await f.press('tutorial-refresh'); await flush(); tree = await f.pane();
  assert.ok(f.find(tree, 'tutorial-step-connect_cloud')); assert.doesNotMatch(JSON.stringify(tree), /could not be read/);
  // A later failure keeps the checklist last read, under the failure.
  answer = failed;
  await f.press('tutorial-refresh'); await flush(); tree = await f.pane();
  assert.match(JSON.stringify(tree), /1 of 2 done.*could not be read.*Connect cloud/s);
  assert.ok(f.find(tree, 'tutorial-connect_cloud-mark_done'), 'the person can still change a step');
  // The answer to a step press is the checklist: the failure goes.
  await f.press('tutorial-connect_cloud-mark_done'); await flush();
  assert.doesNotMatch(JSON.stringify(await f.pane()), /could not be read/);
  // A person who has lost their Organization has no tutorials, not an error.
  answer = () => ({ schemaVersion: 1, action: 'onboarding', status: 'failure', summary: 'Onboarding requires a user organization.', error: { code: 'FORBIDDEN', message: 'Onboarding requires a user organization.' } });
  await f.press('tutorial-refresh'); await flush();
  assert.match(JSON.stringify(await f.pane()), /has no tutorials for this account/); assert.doesNotMatch(JSON.stringify(await f.pane()), /could not be read/);
});

const cardSteps = ({ done = [] } = {}) => ['create_repository', 'run_migration_job', 'run_market_job'].map((key, index) => ({ key, scope: 'user', place: index ? 'harness' : 'command_center', tutorial: 'own_project',
  status: done.includes(key) ? 'done' : 'todo', turned_off: false, completed_at: null, completed_how: null, answer: null, title: `Title of ${key}`, description: `About ${key}`, note: `Note on ${key}`,
  ...(index ? { repository_name: 'example-tutorial', completed_when: `Done when ${key}.` } : {}) }));
const cardRead = (action, options) => { const checklist = devtools.parseOnboardingChecklist({ steps: cardSteps(options) }); return { ...success(action, checklist), summary: devtools.onboardingSummary(checklist) }; };
async function cardSession({ stores, hostSessionId, answer }) {
  const { register } = await load();
  const f = fixture({ stores, hostSessionId, respond: ({ request: { action } }) => action === 'auth-status' ? success(action, { authenticated: true, username: 'fixture-user' })
    : ['onboarding', 'onboarding-step'].includes(action) ? answer(action) : success(action, {}) });
  register(f.on); await f.emit('session.start', { surface: 'desktop' }); await f.fire(0); await flush();
  f.band = async (props = {}) => { const tree = await f.emit('ui.render', { component: 'AbovePrompt', surface: 'desktop', props }); await flush(); return tree; };
  f.footer = async () => { const tree = await f.emit('ui.render', { component: 'SessionMode', surface: 'desktop', props: { modes: [] } }); await flush(); return tree; };
  f.pressIn = async (tree, key) => { const button = f.find(tree, key); assert.ok(button, `Missing ${key}`); button.props.onPress(); await flush(); };
  return f;
}

test('the "?" opens the active tutorial step above the composer with the pane closed, and Minimize folds it into its name', async () => {
  let done = ['create_repository']; const stores = new Map();
  const f = await cardSession({ stores, answer: action => cardRead(action, { done }) });
  assert.equal(f.calls.some(call => call.pane), false, 'the pane is closed');
  let band = await f.band();
  assert.match(JSON.stringify(band), /Title of run_migration_job.*About run_migration_job.*Note on run_migration_job.*Done when run_migration_job\./s);
  // The card starts with the step itself: no line above it with a "?", the tutorial or the step's number.
  assert.doesNotMatch(JSON.stringify(band), /\?|Own project|Step \d of/);
  assert.equal(f.find(await f.footer(), 'mainsequence-tutorial').props.label, '?'); assert.equal(f.find(await f.footer(), 'mainsequence-tutorial').props.variant, 'primary');
  // The arrows page through the tutorial; its first step has none before it.
  await f.pressIn(band, 'tutorial-card-previous'); band = await f.band();
  assert.match(JSON.stringify(band), /Title of create_repository.*Note on create_repository/s); assert.equal(f.find(band, 'tutorial-card-previous').props.disabled, true);
  assert.equal(f.find(band, 'tutorial-card-create_repository-ask'), undefined, 'a step done elsewhere is not Claude’s to do');
  await f.pressIn(band, 'tutorial-card-next'); band = await f.band();
  await f.pressIn(band, 'tutorial-card-run_migration_job-ask');
  assert.deepEqual(f.calls.filter(call => call.filled).map(call => call.filled.text), ['Continue the MainSequence tutorial in example-tutorial up to the step “Title of run_migration_job”. Done when run_migration_job.']);
  // A survey has the band to itself.
  assert.equal(f.find(await f.band({ hasSurvey: true }), 'mainsequence-tutorial-card'), undefined);
  await f.pressIn(band, 'tutorial-card-minimize');
  assert.equal(f.find(await f.band(), 'mainsequence-tutorial-card'), undefined);
  assert.equal(f.find(await f.footer(), 'mainsequence-tutorial').props.label, '? Title of run_migration_job');
  await f.pressIn(await f.footer(), 'mainsequence-tutorial'); assert.ok(f.find(await f.band(), 'mainsequence-tutorial-card'));
  // The section brings the card back too, and offers it only while the card is minimized.
  await f.press('tab-Tutorials'); assert.equal(f.find(await f.pane(), 'tutorial-to-chat'), undefined);
  await f.pressIn(await f.band(), 'tutorial-card-minimize'); await f.press('tutorial-to-chat'); await flush();
  assert.ok(f.find(await f.band(), 'mainsequence-tutorial-card')); assert.deepEqual(stores.get('tutorial-card'), { minimized: false });
  assert.equal(f.find(await f.pane(), 'tutorial-to-chat'), undefined);
  await f.pressIn(await f.band(), 'tutorial-card-all');
  assert.ok(f.calls.some(call => call.pane?.id === 'mainsequence')); assert.ok(f.find(await f.pane(), 'tutorial-step-run_migration_job'), 'the Tutorials section');
  // Claude did the step: once it stops working the platform is asked, and the card moves on.
  done = ['create_repository', 'run_migration_job']; f.now += 60_000;
  const reads = sent(f, 'onboarding').length; await f.band({ isWorking: true }); assert.equal(sent(f, 'onboarding').length, reads);
  await f.band({ isWorking: false }); assert.equal(sent(f, 'onboarding').length, reads + 1);
  assert.match(JSON.stringify(await f.band()), /Title of run_market_job/s); assert.equal(sent(f, 'onboarding').length, reads + 1);
  // Every step settled: the card goes and a quiet "?" opens the section.
  done = ['create_repository', 'run_migration_job', 'run_market_job'];
  await f.pressIn(await f.band(), 'tutorial-card-run_market_job-mark_done');
  assert.equal(f.find(await f.band(), 'mainsequence-tutorial-card'), undefined);
  const mark = f.find(await f.footer(), 'mainsequence-tutorial'); assert.equal(mark.props.label, '?'); assert.equal(mark.props.variant, undefined);
});

test('Set up locally on the step only this computer shows: it asks, sets up, checks, and the step is done by itself', async () => {
  const repositoryUid = 'repo-uid', destination = '/work/org/code-repositories/example-tutorial-repo-uid';
  let done = [], found = 'missing', setup = () => success('setup', { root: destination }), sentChecks = [];
  const checklist = () => { const list = devtools.parseOnboardingChecklist({ steps: cardSteps({ done: ['create_repository', ...done] }) });
    list.steps = list.steps.map(step => ({ ...step, localCheck: step.key === 'run_migration_job' ? 'repository_setup' : null })); return list; };
  const items = (...values) => ['Repository on Main Sequence', 'Copy on this computer', 'Copy connected to Main Sequence'].map((label, index) => ({ key: ['repository', 'copy', 'connection'][index], label, done: values[index] === true, detail: typeof values[index] === 'string' ? values[index] : null }));
  const answers = { missing: () => ({ items: items('It is not in your organization yet.'), repositoryUid: null, setup: null }),
    ready: () => ({ items: items(true), setup: { branch: 'main', destination } }),
    unconnected: () => ({ items: items(true, true, 'No address yet.'), root: destination, setup: null, connect: true }),
    here: () => ({ items: items(true, true, true), root: destination, setup: null, passed: true }) };
  const stores = new Map([['settings', { baseDir: '/work' }]]), { register } = await load();
  const f = fixture({ stores, respond: ({ request }) => {
    const { action } = request;
    if (action === 'auth-status') return success(action, { authenticated: true, username: 'fixture-user' });
    if (action === 'onboarding') return success(action, checklist());
    if (action === 'onboarding-step') { if (request.stepAction === 'redo') done = []; return success(action, checklist()); }
    if (action === 'setup') return setup();
    if (action === 'env-cleanup') { found = 'here'; return success(action, {}); }
    if (action !== 'onboarding-check') return success(action, {});
    sentChecks.push(request);
    if (done.length) return success(action, { checklist: checklist(), check: null });
    const marked = found === 'here' && request.mark; if (marked) done = ['run_migration_job'];
    return success(action, { checklist: checklist(), check: { stepKey: 'run_migration_job', passed: false, marked, repositoryUid, repositoryName: 'example-tutorial', root: null, setup: null, connect: false, ...answers[found]() } });
  } });
  register(f.on); await f.emit('session.start', { surface: 'desktop' }); await f.fire(0); await flush();
  const band = async () => { const tree = await f.emit('ui.render', { component: 'AbovePrompt', surface: 'desktop', props: {} }); await flush(); return tree; };
  const press = async key => { const button = f.find(await band(), key); assert.ok(button, `Missing ${key}`); assert.notEqual(button.props.disabled, true, key); button.props.onPress(); await flush(); await flush(); };
  const setupKey = 'tutorial-card-run_migration_job-setup', settle = async () => { for (let i = 0; i < 6; i++) await flush(); };
  await settle();
  // Checked as the card shows, for the signed-in account and the person's folder.
  assert.deepEqual([sentChecks[0].stepKey, sentChecks[0].baseDir, sentChecks[0].expectedAccount, sentChecks[0].mark], ['run_migration_job', '/work', 'fixture-user', true]);
  let tree = await band();
  assert.match(JSON.stringify(tree), /○ Repository on Main Sequence · It is not in your organization yet\..*○ Copy on this computer/s);
  assert.equal(f.find(tree, setupKey), undefined, 'nothing to set up before the repository exists');
  assert.equal(f.find(tree, 'tutorial-card-run_migration_job-ask'), undefined, 'the card does this step, not Claude');
  assert.ok(f.find(tree, 'tutorial-card-run_migration_job-mark_done'), 'the platform’s own actions stay');
  // The repository was created: Check again offers its setup, which says what it does before doing it.
  found = 'ready'; await press('tutorial-card-run_migration_job-check'); await settle();
  assert.equal(f.find(await band(), setupKey).props.variant, 'primary');
  await press(setupKey);
  assert.match(JSON.stringify(await band()), /Clone branch main of example-tutorial into \/work\/org\/code-repositories\/example-tutorial-repo-uid and connect it to Main Sequence\./);
  assert.deepEqual(sent(f, 'setup'), [], 'nothing before the person confirms');
  await press('tutorial-card-cancel'); assert.ok(f.find(await band(), setupKey)); assert.deepEqual(sent(f, 'setup'), []);
  // A setup that fails says why, and the step stays.
  setup = () => ({ schemaVersion: 1, action: 'setup', status: 'failure', summary: 'The project command failed (exit 128).', error: { code: 'PROCESS_FAILED', message: 'The project command failed (exit 128).' } });
  await press(setupKey); await press('tutorial-card-confirm'); await settle();
  assert.match(JSON.stringify(await band()), /The project command failed \(exit 128\)\./); assert.deepEqual(sent(f, 'onboarding-step'), []);
  // It works: devtools checks it and the card moves to the next step without a press.
  setup = () => { found = 'here'; return success('setup', { root: destination }); };
  await press(setupKey); await press('tutorial-card-confirm'); await settle();
  assert.deepEqual(sent(f, 'setup').at(-1), { action: 'setup', backend: 'https://api.main-sequence.app', repositoryUid, branch: 'main', baseDir: '/work' });
  tree = JSON.stringify(await band());
  assert.match(tree, /Title of run_market_job/); assert.doesNotMatch(tree, /exit 128|Copy on this computer/);
  assert.ok(f.calls.some(call => call.toast === '“Title of run_migration_job” is done.')); assert.deepEqual(sent(f, 'onboarding-step'), [], 'devtools marked it');
  // Redo stands: the step is checked, and not marked again until the person asks.
  await press('tutorial-card-previous'); await press('tutorial-card-run_migration_job-redo'); await settle();
  assert.equal(sentChecks.at(-1).mark, false); assert.match(JSON.stringify(await band()), /✓ Copy connected to Main Sequence/);
  found = 'unconnected'; await press('tutorial-card-run_migration_job-check'); await settle();
  assert.equal(sentChecks.at(-1).mark, true);
  // A copy that only lacks the address is connected, not cloned again.
  await press(setupKey); assert.match(JSON.stringify(await band()), /Write your Main Sequence address to the \.env file in/);
  await press('tutorial-card-confirm'); await settle();
  assert.deepEqual(sent(f, 'env-cleanup'), [{ action: 'env-cleanup', backend: 'https://api.main-sequence.app', root: destination }]);
  assert.match(JSON.stringify(await band()), /Title of run_market_job/);
});

test('Claude plans or does only the steps the platform places in the code assistant', async () => {
  // Even with what completes it, a Command Center step is the person's.
  const steps = place => [{ key: 'connect_cloud', scope: 'user', place, tutorial: 'platform_setup', status: 'todo', turned_off: false, completed_at: null, completed_how: null, answer: null,
    title: 'Connect your cloud', completed_when: 'Done when connected.' }];
  for (const [place, here] of [['command_center', false], ['harness', true]]) {
    const read = action => { const checklist = devtools.parseOnboardingChecklist({ steps: steps(place) }); return { ...success(action, checklist), summary: devtools.onboardingSummary(checklist) }; };
    const f = await cardSession({ stores: new Map(), answer: read }), band = await f.band();
    assert.match(JSON.stringify(band), /Connect your cloud/); assert.equal(!!f.find(band, 'tutorial-card-connect_cloud-ask'), here);
    assert.equal(/Done when connected/.test(JSON.stringify(band)), here);
    const body = JSON.parse((await f.emit('tool.call', { tool: 'mcp__mainsequence__ms_onboarding', tool_use_id: 'o1' })).result[0].text);
    assert.equal(/do not plan it or do it/.test(body.summary), !here); assert.equal(/Done when connected/.test(body.summary), here);
    assert.equal(f.calls.some(call => call.filled), false);
  }
});

test('sessions share the checklist and the minimized card without asking the platform again', async () => {
  let done = ['create_repository']; const stores = new Map(), answer = action => cardRead(action, { done });
  const a = await cardSession({ stores, hostSessionId: 'session-a', answer }), b = await cardSession({ stores, hostSessionId: 'session-b', answer });
  assert.equal(sent(a, 'onboarding').length, 1); assert.equal(sent(b, 'onboarding').length, 0, 'read moments ago by another session');
  assert.ok(f_has(b, await b.band()));
  done = ['create_repository', 'run_migration_job']; a.now += 5000; await a.pressIn(await a.band(), 'tutorial-card-run_migration_job-mark_done');
  b.now += 60_000; await b.footer(); assert.match(JSON.stringify(await b.band()), /Title of run_market_job/);
  await a.pressIn(await a.band(), 'tutorial-card-minimize'); b.now += 60_000; await b.footer();
  assert.equal(f_has(b, await b.band()), false); assert.equal(sent(b, 'onboarding').length, 0);
  const c = await cardSession({ stores, hostSessionId: 'session-c', answer }); assert.equal(f_has(c, await c.band()), false, 'a new session keeps it minimized');
});
const f_has = (f, tree) => !!f.find(tree, 'mainsequence-tutorial-card');

test('ms_onboarding gives the model the checklist to read and nothing to change', async () => {
  const { register } = await load(); const f = onboardingFixture(); register(f.on);
  await f.emit('session.start', { surface: 'desktop' }); for (const timer of f.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
  const spec = f.registered.find(tool => tool.name === 'ms_onboarding');
  assert.ok(spec); assert.match(spec.description, /read-only/); assert.match(spec.description, /never offer to do it for them/);
  assert.deepEqual(spec.inputSchema, { type: 'object', properties: {}, additionalProperties: false });
  const answer = await f.emit('tool.call', { tool: 'mcp__mainsequence__ms_onboarding', tool_use_id: 'o1' });
  assert.equal(answer.isError, undefined);
  const body = JSON.parse(answer.result[0].text);
  assert.match(body.summary, /1 of 2 onboarding steps done\. Next: step 2, Connect cloud \(Command center\)\..*not done here in Claude: do not plan it or do it/);
  assert.match(spec.description, /Plan or do a step only when its place is harness/);
  assert.match(spec.description, /If it is not set up on this computer yet, ask the person to set it up from MainSequence first: do not clone it yourself\./);
  assert.doesNotMatch(spec.description, /set-up-locally/, 'no command the person may not have');
  assert.match(spec.description, /follow the tutorial and guidance in that repository \(its AGENTS\.md\) until what completedWhen says, and never make up steps the repository does not have/);
  // The model has no tool to mark a step: the person does it in the pane.
  assert.match(spec.description, /when completedWhen says the step is marked done, check that the rest of it holds, then ask the person to mark it done in the MainSequence pane/);
  assert.doesNotMatch(spec.description, /instructions/);
  assert.deepEqual(body.data.steps.map(step => [step.key, step.placeLabel]), [['connect_code_assistant', 'Command center'], ['connect_cloud', 'Command center']]);
  assert.equal(sent(f, 'onboarding-step').length, 0);
  const signedOut = fixture({ respond: domain => success(domain.request.action, domain.request.action === 'auth-status' ? { authenticated: false } : {}) });
  register(signedOut.on); await signedOut.emit('session.start', { surface: 'desktop' }); for (const timer of signedOut.timers.filter(t => t.ms === 0)) timer.callback(); await flush();
  assert.match((await signedOut.emit('tool.call', { tool: 'mcp__mainsequence__ms_onboarding', tool_use_id: 'o2' })).deny, /Sign in/);
  assert.equal(sent(signedOut, 'onboarding').length, 0);
});

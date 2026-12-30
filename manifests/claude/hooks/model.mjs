export const PANE = 'mainsequence';
export const TABS = ['Home', 'Code', 'Projects', 'Agents', 'Tools', 'Releases', 'Tutorials'];
export const VIEWS = [...TABS, 'Settings', 'Activity'];
export const basename = value => String(value || '').replace(/[\\/]+$/, '').split(/[\\/]/).pop() || String(value || '');
export const clean = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, '').slice(0, 16000);
export const record = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
export const rows = value => Array.isArray(value) ? value : Array.isArray(value?.results) ? value.results : Array.isArray(value?.items) ? value.items : [];
export const request = (scope, action, values = {}) => ({ scope, request: { action, ...values } });
// Branches share a clone destination, so a second branch cannot run concurrently.
export const setupKey = values => JSON.stringify([values.backend?.trim() || '', String(values.repositoryUid || ''), values.baseDir]);
// Claude rejects the entire pane when a Select has more than 64 options.
// Reserve one slot for the placeholder or the selection on another page.
export function selectPage(options, value, requestedPage = 0) {
  const seen = new Set();
  const entries = options.filter(option => typeof option.value === 'string' && !seen.has(option.value) && seen.add(option.value));
  const size = 63, count = Math.ceil(entries.length / size);
  const page = Math.max(0, Math.min(Number.isInteger(requestedPage) ? requestedPage : 0, count - 1));
  const visible = entries.slice(page * size, (page + 1) * size);
  const selected = entries.find(option => option.value === value);
  return { entries: visible, selected, page, count, total: entries.length, start: page * size + 1, end: page * size + visible.length };
}
/** The composer handle for an agent: `/ms @back-office-helper …` names its target. */
export const agentHandle = name => clean(name).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'agent';
export function mcpDisplayName(value) {
  const name = [value?.display_name, value?.name].find(name => typeof name === 'string' && clean(name).trim());
  return name ? clean(name).trim() : 'Unnamed MCP';
}
/** Settings every MainSequence session shares. The session's own folder (`root`) is never one of them. */
export const SHARED_SETTINGS = ['backend', 'baseDir', 'organization', 'nodePath', 'commandCenterUrl'];
export const SEARCH_FIELDS = [['project', 'projectSearch'], ['agent', 'agentSearch'], ['code', 'codeSearch'], ['mcp', 'mcpSearch']];
/** The screen every session draws alike: the section, its open details and searches. The This session card is not in it. */
export function viewSnapshot(state) {
  const f = state.fields, code = state.codeDetail, detail = state.deployDetail;
  return { tab: state.tab, context: `${f.backend}\n${f.mcpEnvironment}`,
    search: Object.fromEntries(SEARCH_FIELDS.map(([key, field]) => [key, f[field] || ''])), codeFilter: state.codeFilter,
    code: code ? { root: code.root || '', repositoryUid: String(code.repositoryUid || '') } : null,
    deploy: state.deployView === 'list' ? { view: 'list', uid: '', kind: '', origin: state.deployOrigin }
      : state.deployView === 'detail' && detail ? { view: 'detail', uid: detail.uid, kind: detail.kind, origin: state.deployOrigin } : null,
    project: { uid: state.selectedProject || '', list: !!state.projectListView, offset: Number(state.projectPage?.offset) || 0 },
    tools: { view: state.toolsView, uid: state.toolsView === 'detail' ? state.selectedMcp || '' : '' },
    releases: { days: state.releaseDays, kind: state.releaseKind, mine: !!state.releaseMine },
    agent: { uid: state.agentDetail?.uid || '', offset: state.agentOffset || 0 } };
}
// Reads draw the session's own screen; every other operation is published to the other sessions' Activity.
const READ_ACTIONS = new Set(['auth-status', 'repositories', 'status', 'sdk-status', 'mcp-environments', 'mcp-discover', 'mcp-list', 'mcp-tools', 'mcp-catalog',
  'organization-projects', 'organization-project', 'local-repositories', 'identify-folder', 'existing-folders', 'workspace-profile', 'workspace-preferences', 'runtime-diagnostics', 'read-project-workspace',
  'pick-folder', 'delete-local-preview', 'docker-preview', 'devcontainer-preview']);
export const ACTIVITY_STALE_MS = 180000, ACTIVITY_KEEP_MS = 7 * 86400000;
const ACTIVITY_STATES = new Set(['running', 'success', 'failure', 'cancelled']);
export const publishedOperation = op => !READ_ACTIONS.has(String(op.label).split(' · ').pop());
/** What a session publishes of one operation: the row Activity draws, never result data. */
/** This session's sign-in while it waits for the browser, once the worker named the page it opened. */
export function signInWaiting(state) {
  return state.operations.find(op => op.status === 'running' && op.label === 'devtools · login' && op.browser) || null;
}
export function activityEntry(op) {
  const result = op.result && { status: op.result.status, summary: clean(op.result.summary).slice(0, 500),
    ...(op.result.effects?.message ? { effects: { message: clean(op.result.effects.message).slice(0, 500) } } : {}) };
  return { id: clean(op.id), title: clean(op.title), context: clean(op.context).slice(0, 300), label: clean(op.label), status: op.status,
    progress: clean(op.progress).slice(0, 500), startedAt: Number(op.startedAt) || 0,
    ...(op.setupTarget ? { setupTarget: op.setupTarget, destination: clean(op.destination) } : {}), ...(result ? { result } : {}) };
}
/** The other sessions' published operations, oldest first. A running one whose session stopped reporting is drawn as interrupted. */
export function remoteOperations(published, now) {
  const operations = [];
  for (const { session, at, operations: entries } of published) {
    const stale = now - at > ACTIVITY_STALE_MS;
    for (const entry of rows(entries)) {
      if (!entry || typeof entry.id !== 'string' || !ACTIVITY_STATES.has(entry.status)) continue;
      operations.push({ ...entry, startedAt: Number(entry.startedAt) || 0, remote: true, session: clean(session),
        ...(stale && entry.status === 'running' ? { status: 'stale', progress: 'Stopped reporting: its Claude session may have closed.' } : {}) });
    }
  }
  return operations.sort((a, b) => a.startedAt - b.startedAt).slice(-50);
}
/** This session's operations and the other sessions', in the order they started. */
export function allOperations(state) {
  const order = op => op.startedAt || Number.MAX_SAFE_INTEGER;
  return [...state.remoteOperations, ...state.operations].sort((a, b) => order(a) - order(b));
}
/** A saved login ends at a fixed moment, its refresh token's expiry, which devtools reports as
 * `sessionEndsAt`. Every session warns a day before and shows it signed out from then on. */
export const LOGIN_WARN_MS = 86_400_000;
const two = value => String(value).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "today at 12:30", "tomorrow at 09:05", "yesterday at 18:00" or "on 30 Oct at 07:16", in local time. */
export function loginWhen(at, now) {
  const date = new Date(at), day = value => new Date(value).toDateString();
  const named = { [day(now)]: 'today', [day(now + 86_400_000)]: 'tomorrow', [day(now - 86_400_000)]: 'yesterday' }[day(at)];
  return `${named || `on ${date.getDate()} ${MONTHS[date.getMonth()]}`} at ${two(date.getHours())}:${two(date.getMinutes())}`;
}
/** Where the saved login stands: `kind` is 'ended', 'soon' (within a day) or 'active'; null when the check named no end. */
export function loginNotice(auth, now) {
  const at = auth?.status === 'success' ? Date.parse(auth.data?.sessionEndsAt) : NaN;
  if (!Number.isFinite(at)) return null;
  const kind = at <= now ? 'ended' : at - now <= LOGIN_WARN_MS ? 'soon' : 'active';
  return { kind, at, key: `${kind}:${at}`, when: loginWhen(at, now) };
}
export function initialState(options = {}) {
  return { tab: 'Home', expanded: {}, onboarding: null, onboardingRead: null, onboardingLoading: false, onboardingBusy: '', onboardingTicket: 0, tutorialChecking: null, tutorialMinimized: false, tutorialStep: '', claudeWorking: false, initPromise: null, runtimeChoice: null, runtimeProblem: '', runtimeNotice: '', runtimePromise: null, toolRefresh: null, mcpNames: {}, booting: null, booted: false, paneFault: null, selectPages: {}, codeDetail: null, codeFilter: 'all', toolsView: 'list', projectListView: false, homeStatusRequested: false, contextRevision: 0, initializing: false, repositoriesLoading: false, cwd: '', sessionId: '', ready: false, problem: '', version: '', closed: false,
    // Shared with the other sessions through the plugin store: the JSON each key last held here, and the writers' timers.
    shared: { settings: '', environments: '', view: '', signals: null }, remoteOperations: [], syncing: null, syncedAt: 0, syncTimer: null,
    settingsTimer: null, viewTimer: null, activityTimer: null, activityHeartbeat: null, activityPublished: false,
    // The repositories folder the mainsequence CLI and Codex keep, as last read or saved here, and the timer of a pending save.
    sharedFolder: '', folderTimer: null, folderReadAt: 0,
    fields: { backend: 'https://api.main-sequence.app', commandCenterUrl: '', projectSearch: '', root: '', baseDir: '', organization: '', repositoryUid: '', branch: '', projectType: '',
      image: '', platform: '', mcpSearch: '', mcpEnvironment: '', mcpTool: '', mcpArguments: '{}', agentSearch: '', codeSearch: '',
      nodePath: typeof options.nodePath === 'string' && options.nodePath ? options.nodePath : '' },
    projectPage: null, projectDetail: null, selectedProject: '', projectWorkspace: null, projectError: '', projectOpenMessage: '', projectsLoading: false, projectLoading: false, projectSetupRunning: false, projectListRevision: 0, projectDetailRevision: 0,
    workspaceAttachment: null, attachedRepositories: new Set(),
    editedSettings: new Set(), savedSettings: {}, environmentsLoading: false, environmentSelections: {}, preferencesLoading: false, operations: [], results: {}, selectedRepository: '', selectedLocal: '', selectedMcp: '',
    agentRevision: 0, agentListRevision: 0, agentOffset: 0, agentDetail: null, agentAccount: '', agentTools: {}, activeAgent: null, agentsLoading: false, agentSelection: 0, agentPreparing: {}, agentBindings: {}, agentDrafts: {}, agentSave: Promise.resolve(),
    agentIcons: {}, agentIconLoads: new Map(), agentIconTimes: {}, agentIconTimer: null, agentIconRetry: null, agentIconPolls: 0, agentCommandOutputs: new Map(),
    // Checkouts outside the repositories folder: saved folder per backend and repository, what the
    // platform said about folders already asked about, and which backends' saved folders were checked.
    localFolders: {}, folderIdentity: {}, identifying: new Set(), foldersChecked: new Set(),
    // Deployments: remote state read from the environment's deployment history, never a local operation.
    deployView: '', deployOrigin: 'code', deployHistory: [], deployList: null, deployListLoading: false, deployListError: '',
    deployDetail: null, deployStep: '', deployLogs: null, deployLogsLoading: false, deployLatest: {}, deployRevision: 0,
    deployTimers: { run: null, list: null }, deployPolls: 0, deployPaused: false, paneOpen: false, paneRestore: 0,
    // Releases: the deployment history of resource releases, and a deployment the person watches.
    releases: null, releasesLoading: false, releasesReading: null, releasesError: '', releaseKind: '', releaseMine: false, releaseDays: 1, releasesTicket: 0,
    releaseRevision: 0, releasePolls: 0, releasePaused: false, releaseTimer: null, releaseActive: null, releaseWatch: null, releaseWatchTimer: null,
    // The plugin's own release: the worker's answer to plugin-version, merged with plugin-update's.
    plugin: {}, pluginCheck: null, pluginCheckedAt: 0, pluginUpdating: false, pluginHelp: '',
    // When the saved login ends (loginNotice), the timer that wakes at its warning and end, and what this session already raised or hid.
    loginNotice: null, loginTimer: null, loginAnnounced: '', loginBandHidden: '',
    confirmation: null, planning: null, sequence: 0, timers: [], mcpTools: {}, mcpOffset: 0, running: new Map() };
}
export const sameUid = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
/** devtools' folder slug, for the canonical `<base>/<organization>/code-repositories/<name>-<uid>` layout. */
export const safeSlug = value => String(value || 'code-repository').toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'code-repository';
const separator = folder => String(folder).includes('\\') ? '\\' : '/';
/** The folder the local scan reads and setup clones into, once the organization is known. */
export function organizationRoot(state) {
  const scanned = record(state.results['projects.local-repositories']?.data).organizationRoot;
  if (typeof scanned === 'string' && scanned) return scanned;
  const { baseDir, organization } = state.fields;
  return baseDir && organization ? [baseDir.replace(/[\\/]+$/, ''), safeSlug(organization), 'code-repositories'].join(separator(baseDir)) : '';
}
export function cloneDestination(state, repository) {
  const { baseDir, organization } = state.fields;
  if (!repository?.uid || !baseDir || !organization) return '';
  return [baseDir.replace(/[\\/]+$/, ''), safeSlug(organization), 'code-repositories', `${safeSlug(repository.code_repository_name || repository.name)}-${repository.uid}`].join(separator(baseDir));
}
export const folderKey = (state, root) => `${state.fields.backend.trim()}\n${root}`;
export const savedFolders = state => record(state.localFolders[state.fields.backend.trim()]);
/**
 * A `-<uuid>` folder name names a listed repository, or one of its branches: folders created by
 * earlier tools carry the branch UID. Anything else is not evidence, so the platform is asked instead.
 */
export function suffixRepository(state, root) {
  const trailing = /-([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.exec(basename(root));
  if (!trailing) return '';
  const repository = rows(state.results['devtools.repositories']?.data).find(row => sameUid(row.uid, trailing[1])
    || rows(row.branches).some(branch => sameUid(branch.uid, trailing[1])));
  return repository ? String(repository.uid) : '';
}
const scannedRepository = (state, item) => item.repositoryUid ? String(item.repositoryUid) : suffixRepository(state, item.path);
/** The repository a folder is a checkout of: the local scan, a saved folder, a platform answer, then its folder name. */
export function repositoryForPath(state, root) {
  if (!root) return '';
  const scanned = rows(state.results['projects.local-repositories']?.data).find(item => item.path === root && scannedRepository(state, item));
  if (scanned) return scannedRepository(state, scanned);
  const saved = Object.entries(savedFolders(state)).find(([, folder]) => folder === root);
  if (saved) return saved[0];
  return state.folderIdentity[folderKey(state, root)] || suffixRepository(state, root);
}
/** Where a repository is on this computer: this session's folder, the canonical copy, then a folder opened before. */
export function localPathFor(state, uid) {
  if (!uid) return '';
  if (state.cwd && sameUid(repositoryForPath(state, state.cwd), uid)) return state.cwd;
  const scanned = rows(state.results['projects.local-repositories']?.data).find(item => sameUid(scannedRepository(state, item), uid));
  if (scanned) return scanned.path;
  return Object.entries(savedFolders(state)).find(([key]) => sameUid(key, uid))?.[1] || '';
}
/** Registered branch names across the account's repositories, most common first: fallbacks when a checkout's own branch is not registered. */
export function registeredBranches(state, limit = 8) {
  const counts = new Map();
  for (const repository of rows(state.results['devtools.repositories']?.data)) {
    for (const branch of new Set(rows(repository.branches).map(row => row.repository_branch).filter(name => typeof name === 'string' && name))) counts.set(branch, (counts.get(branch) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([name]) => name);
}
/** The MainSequence repository branch a local folder stands for, from the repositories list and the checked status. */
export function deployTarget(state, { root = '', repositoryUid = '' } = {}) {
  const remote = rows(state.results['devtools.repositories']?.data);
  const context = record(record(state.results['devtools.status']?.data).project);
  const uid = String(repositoryUid || repositoryForPath(state, root) || '').toLowerCase();
  const repository = remote.find(row => String(row.uid).toLowerCase() === uid);
  const branches = rows(repository?.branches);
  // The checked status describes the operation target; a single registered branch needs no check.
  const branchName = (root && state.fields.root === root && context.branch) || (branches.length === 1 ? branches[0].repository_branch : '')
    || (state.fields.repositoryUid === uid ? state.fields.branch : '') || '';
  const branch = branches.find(row => row.repository_branch === branchName);
  return { repositoryUid: uid, repositoryName: repository?.code_repository_name || '', branchName, branchUid: branch?.uid ? String(branch.uid) : '' };
}
export function meetsVersion(value, minimum = [2, 1, 296]) {
  const match = String(value || '').match(/(\d+)\.(\d+)\.(\d+)/);
  if (!match) return false;
  const parts = match.slice(1).map(Number);
  for (let i = 0; i < 3; i++) { if (parts[i] !== minimum[i]) return parts[i] > minimum[i]; }
  return true;
}
export function publicValue(value, depth = 0) {
  if (depth > 8) return '[nested content]';
  if (Array.isArray(value)) return value.slice(0, 100).map(item => publicValue(item, depth + 1));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !/^(accessToken|refreshToken|access|refresh|token|password|secret|credentialReference|credentialRef|projection)$/i.test(key))
    .map(([key, item]) => [clean(key), publicValue(item, depth + 1)]));
  return typeof value === 'string' ? clean(value) : value;
}
export function resultText(result) {
  return clean([result?.summary, result?.effects?.message,
    result?.data === undefined ? '' : JSON.stringify(publicValue(result.data), null, 2)].filter(Boolean).join('\n\n'));
}
export function fail(action, message, code = 'PROCESS_FAILED', uncertain = false) {
  return { schemaVersion: 1, action, status: code === 'CANCELLED' ? 'cancelled' : 'failure', summary: message,
    error: { code, message }, ...(uncertain ? { effects: { state: 'partial-or-uncertain', message: 'The operation stopped before reporting completion. Inspect changes before retrying.' } } : {}) };
}
const NODE_SETTING = 'Settings → Advanced → Runtime & diagnostics → Executable overrides → Node.js executable';
/** Devtools' launcher, copied into the plugin: it runs the worker on a Node.js 22+ on the machine, or else on
 * this version's MainSequence program, downloaded once and checked against the hash pinned in runtime/program.txt. */
export const LAUNCHER = 'runtime/mainsequence-run.sh';
/** Its Windows counterpart: Windows has no /bin/sh, so this gets MainSequence ready and prints the Node.js or program to run. */
export const WINDOWS_LAUNCHER = 'runtime/mainsequence-run.ps1';
/** "node <path>" or "program <path>", the launcher's one line on stdout: an absolute path, on Windows with a drive or a share. */
export function runtimeChoice(stdout) {
  const [, kind, where] = /^(node|program) ((?:\/|[A-Za-z]:\\|\\\\)[^\r\n]*)\r?\n?$/.exec(String(stdout || '')) || [];
  return kind ? { kind, path: where } : null;
}
/** The Node executable the person chose. Empty, or the old default "node", means MainSequence chooses. */
export const chosenNode = fields => { const value = String(fields?.nodePath || '').trim(); return value === 'node' ? '' : value; };
/** Why the launcher could not get MainSequence ready. Its stderr only selects the message and is never shown. */
export function runtimeProblem(stderr) {
  const text = String(stderr || ''), install = 'install Node.js 22 or newer on the machine this session runs on';
  const Install = install[0].toUpperCase() + install.slice(1);
  if (/did not match its pinned SHA-256/.test(text)) return `The MainSequence program downloaded for this machine did not match its pinned checksum, so it was discarded. Try again; if it keeps happening, ${install}.`;
  if (/could not download MainSequence|neither curl nor wget/.test(text)) return `MainSequence could not download its program for this machine. Check the connection and try again, or ${install}.`;
  if (/has no program for it|pins no MainSequence program/.test(text)) return `MainSequence has no program for the machine this session runs on. ${Install}, then try again.`;
  if (/comes without MainSequence's program/.test(text)) return `This copy of MainSequence comes without its program, and the machine this session runs on has no Node.js 22 or newer. ${Install}, or install MainSequence from its marketplace.`;
  if (/does not run on this machine/.test(text)) return `MainSequence's program does not run on the machine this session runs on. ${Install}, then try again.`;
  if (/MAINSEQUENCE_NODE is/.test(text)) return 'MAINSEQUENCE_NODE does not point to Node.js 22 or newer. Fix or unset it, then try again.';
  if (/could not unpack/.test(text)) return 'MainSequence could not unpack the program it downloaded. Try again.';
  return `MainSequence could not get ready. Try again, or ${install}.`;
}
/** Why the worker gave no answer, and what fixes it on the machine the session runs on. The child's
 * stderr only selects a message and is never shown: it can hold private output. */
export function workerFailure(action, { nodePath, automatic = false, folder, sessionFolder = '', started, exit, stderr = '', tooLarge = false }) {
  const node = nodePath || 'node', here = 'the machine this session runs on';
  if (!started && sessionFolder) return fail(action, `This session's folder (${sessionFolder}) no longer exists on ${here}, so MainSequence can't run there. `
    + 'Start a new Code session in a folder that exists.', 'SESSION_FOLDER_MISSING');
  if (!started && automatic) return fail(action, `Claude couldn't start MainSequence on ${here}. Try again.`, 'NODE_NOT_STARTED');
  if (!started) return fail(action, `Claude couldn't start Node.js ("${node}") on ${here}, so MainSequence can't run. `
    + `Set ${NODE_SETTING} to the full path of Node 22 or later there (in a terminal on that machine, \`command -v node\` prints it), then try again.`, 'NODE_NOT_STARTED');
  if (/Cannot find module|MODULE_NOT_FOUND/.test(stderr)) return fail(action, `MainSequence's files are incomplete on ${here}: Node.js couldn't load the worker from ${folder}. `
    + 'Reinstall MainSequence there (Customize → Plugins), then start a new Code session.', 'WORKER_MISSING');
  if (/SyntaxError|Unexpected token|ERR_UNKNOWN_FILE_EXTENSION/.test(stderr)) return fail(action, `Node.js ("${node}") couldn't read the MainSequence worker, which happens when it is older than Node 22. `
    + `Run \`${node} --version\` on ${here}, and set ${NODE_SETTING} to Node 22 or later.`, 'NODE_TOO_OLD');
  if (tooLarge) return fail(action, 'The MainSequence worker sent more than 4 MB, so its answer was dropped. Narrow the request and try again.', 'WORKER_PROTOCOL', true);
  if (exit?.signal) return fail(action, `The MainSequence worker was stopped (${exit.signal}) before it answered. Try again; if it keeps happening, ${here} may be out of memory.`, 'WORKER_STOPPED', true);
  if (typeof exit?.code === 'number' && exit.code !== 0 && automatic) return fail(action, `The MainSequence worker exited with code ${exit.code} before it answered. `
    + 'Start a new Code session; if it keeps happening, reinstall MainSequence.', 'WORKER_EXITED', true);
  if (typeof exit?.code === 'number' && exit.code !== 0) return fail(action, `Node.js ("${node}") exited with code ${exit.code} before MainSequence answered. `
    + `Check that \`${node} --version\` prints v22 or later on ${here}; if it does, reinstall MainSequence there and start a new Code session.`, 'WORKER_EXITED', true);
  return fail(action, 'The MainSequence worker ended without an answer this pane reads, usually because the pane and the worker come from different MainSequence versions. '
    + 'Start a new Code session; if it keeps happening, reinstall MainSequence.', 'WORKER_PROTOCOL', true);
}
export function actionOptions(state) {
  const f = state.fields;
  return { ...(f.backend.trim() ? { backend: f.backend.trim() } : {}), root: f.root || state.cwd,
    ...(f.projectType ? { projectType: f.projectType } : {}) };
}

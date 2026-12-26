#!/usr/bin/env node
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createDevTools } from '@dev-mainsequence/devtools';
import { createNodeHost } from '@dev-mainsequence/devtools';
import { ToolingError } from '@dev-mainsequence/devtools';
import { mainSequenceStateDirectory } from '@dev-mainsequence/devtools';
import { pluginRoot } from '@dev-mainsequence/devtools';
import { CLAUDE_INPUT_LIMIT, claudeFailure, executeClaudeEnvelope, parseClaudeEnvelope } from './hosts/claudeProtocol';
import { createClaudeProjectActions } from './hosts/claudeProjectActions';
import { createClaudeAgentIcons } from './hosts/claudeAgentIcons';
import { CLAUDE_DEPLOYMENT_ACTIONS, createClaudeDeployments } from './hosts/claudeDeployments';
import { CLAUDE_LOCAL_ACTIONS, createClaudeLocalRepositories } from './hosts/claudeLocalRepositories';
import { createDeployments, type DeploymentRequest } from '@dev-mainsequence/devtools';
/** Read-only release reads served by devtools; the older deployment reads stay in claudeDeployments. */
const RELEASE_ACTIONS = new Set(['deployment-release-history', 'deployment-active', 'deployment-wait']);
import { announceSignInPage } from './hosts/claudeSignIn';
import { CLAUDE_PLUGIN_UPDATE_ACTIONS, createClaudePluginUpdate } from './hosts/claudePluginUpdate';

/** The plugin signs in under its own client id, so the platform records that Claude was connected.
 * Every session service the worker builds carries it: until the plugin has signed in once with the
 * saved session of a backend and person, devtools reports it signed out and the pane offers the sign-in. */
export const CLAUDE_CLIENT_ID = 'mainsequence-claude-desktop-plugin';

export async function main(): Promise<void> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
  const timer = setTimeout(stop, 30 * 60_000); timer.unref();
  let id = 'invalid', action = 'invalid';
  const progress = (message: string) => process.stdout.write(JSON.stringify({ type: 'progress', id, message }) + '\n');
  try {
    if (Number(process.versions.node.split('.')[0]) < 22) throw new ToolingError('MISSING_PREREQUISITE', `Node.js ${process.version} (${process.execPath}) is too old: MainSequence needs Node 22 or later. `
      + 'Set Settings → Advanced → Runtime & diagnostics → Executable overrides → Node.js executable to the full path of Node 22 or later on the machine this session runs on.');
    let input = '';
    if (process.argv.length !== 2) throw new ToolingError('INVALID_REQUEST', 'The Desktop worker accepts structured input on stdin only.');
    for await (const chunk of process.stdin) {
      input += chunk;
      if (Buffer.byteLength(input) > CLAUDE_INPUT_LIMIT) throw new ToolingError('INVALID_REQUEST', 'The action input is too large.');
    }
    let parsed: unknown;
    try { parsed = JSON.parse(input); } catch { throw new ToolingError('INVALID_REQUEST', 'The action input is not valid JSON.'); }
    const envelope = parseClaudeEnvelope(parsed); id = envelope.id; action = envelope.request.request.action;
    const host = createNodeHost(progress);
    // The pane offers the sign-in page's link and says when macOS may keep a browser from it.
    if (action === 'login') announceSignInPage(host, ({ type, ...page }) => process.stdout.write(JSON.stringify({ type, id, ...page }) + '\n'), progress);
    // Reveal is a native OS operation. Changing the Code session's root is a separate host capability.
    host.openFolder = async root => {
      if (!path.isAbsolute(root) || !(await fs.stat(root)).isDirectory()) throw new ToolingError('INVALID_REQUEST', 'Select an existing repository folder.');
      const windows = process.platform === 'win32';
      const executable = process.platform === 'darwin' ? '/usr/bin/open' : windows ? path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe') : 'xdg-open';
      const result = await host.runProcess({ executable, args: [root], cwd: root, signal: controller.signal, timeoutMs: 15_000 });
      // Explorer exits 1 even when it opened the folder.
      if (result.exitCode !== 0 && !(windows && result.exitCode === 1)) throw new ToolingError('PROCESS_FAILED', 'The system folder viewer could not open.');
    };
    const signal = controller.signal, clientId = CLAUDE_CLIENT_ID;
    const tooling = createDevTools({ host, signal, clientId, allowMcpSkills: true });
    // A program does not live in the plugin's folder: the launcher names it.
    const root = pluginRoot(path.resolve(__dirname, '..'));
    const build = await fs.readFile(path.join(root, 'build-info.json'), 'utf8').then(text => JSON.parse(text)).catch(() => ({}));
    const projects = createClaudeProjectActions({ host, signal, clientId, pluginRoot: root, version: build.version,
      pickFolder: process.platform === 'darwin' ? async (_initial, purpose) => {
        // Fixed prompts only: nothing from the request reaches the AppleScript source.
        const prompt = purpose === 'repository' ? 'Choose a repository folder' : 'Choose a MainSequence repositories folder';
        const result = await host.runProcess({ executable: '/usr/bin/osascript', args: ['-e', `POSIX path of (choose folder with prompt "${prompt}")`], cwd: process.cwd(), signal: controller.signal, timeoutMs: 120_000 });
        return result.exitCode === 0 ? result.stdout.trim() || undefined : undefined;
      } : undefined });
    // Every devtools action passes straight through, including mcp-catalog and mcp-tool-call, the
    // shared project-tool registry (devtools ADR 0004); labels come stored with the connection.
    const result = await executeClaudeEnvelope(envelope, { devtools: request => tooling.dispatch(request),
      projects: request => request.action === 'agent-icons'
        // Every Claude session's worker reads and refreshes one icon cache beside the other MainSequence state.
        ? createClaudeAgentIcons({ host, signal, clientId, cacheDirectory: path.join(mainSequenceStateDirectory(), 'claude-desktop', 'agent-icons') }).dispatch(request)
        : CLAUDE_DEPLOYMENT_ACTIONS.has(request.action)
          ? createClaudeDeployments({ host, signal, clientId }).dispatch(request)
          // Resource release deployment history, the active check and the bounded wait: devtools' shared reads.
          : RELEASE_ACTIONS.has(request.action)
            ? createDeployments({ host, signal, clientId }).dispatch(request as DeploymentRequest)
          : CLAUDE_LOCAL_ACTIONS.has(request.action)
            ? createClaudeLocalRepositories({ host, signal, clientId }).dispatch(request)
          : CLAUDE_PLUGIN_UPDATE_ACTIONS.has(request.action)
            ? createClaudePluginUpdate({ host, signal: controller.signal, version: build.version }).dispatch(request) : projects.dispatch(request) });
    process.stdout.write(JSON.stringify({ type: 'result', id, result }) + '\n');
  } catch (error) {
    process.stdout.write(JSON.stringify({ type: 'result', id, result: claudeFailure(action, error, controller.signal.aborted) }) + '\n');
  } finally {
    clearTimeout(timer); process.removeListener('SIGTERM', stop); process.removeListener('SIGINT', stop);
  }
}
if (require.main === module) void main();

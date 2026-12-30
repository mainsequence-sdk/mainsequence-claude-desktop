# MainSequence for Claude Desktop

MainSequence for Claude Desktop puts your MainSequence account inside Claude Desktop's
Code sessions: one native pane with **Home, Code, Projects, Agents, Tools** and **Releases**, agent
conversations from Claude's own composer, project MCP tools Claude can call, and the
deployment status of your repositories. It is the plugin `mainsequence` in the
`mainsequence-desktop` marketplace, distributed as a ZIP from this repository's releases.

It is built on the shared [MainSequence developer tooling](https://github.com/mainsequence-sdk/mainsequence-devtools),
which also powers the [VS Code extension](https://github.com/mainsequence-sdk/ms-vscode-extension)
and the [Codex plugin](https://github.com/mainsequence-sdk/mainsequence-codex-plugin).
One saved sign-in on your machine serves all three and the `mainsequence` and
`command-center-sdk` command lines. Each of the three signs in once itself, so
MainSequence records that you connected it.

## Install

You need Claude Desktop with local Code sessions and plugin support (the plugin's startup
guard requires the bundled Code engine 2.1.286 or newer) and a MainSequence account.
You don't need to install Node.js. Each release comes with a MainSequence program for
macOS (Apple silicon and Intel), Linux (x64 and arm64) and Windows (x64 and arm64): the plugin's worker and Node.js
in one executable. A machine without Node.js 22 or newer downloads its program once per
version (about 30 MB, checked against the SHA-256 pinned in the plugin); a machine with
Node.js 22 or newer runs the plugin on it and downloads nothing. Repository setup needs Git and SSH; Python repositories need `uv`,
Vite + React repositories need npm; **Pull image** and **Run locally** need Docker. None of
these are installed silently. The plugin runs on macOS, Linux and Windows; on Windows the
shared sign-in is kept in Credential Manager.

Install it from a chat. In a local Code session of Claude Desktop, send:

```text
Install the MainSequence plugin: run "$CLAUDE_CODE_EXECPATH" plugin install mainsequence --marketplace mainsequence-sdk/mainsequence-claude-desktop
```

![Installing MainSequence from a Claude Desktop Code chat: send the message, press Allow once, then press MainSequence in a new Code session's footer](docs/images/install-from-chat.svg)

1. Claude shows the command and asks to run it. Press **Allow once**.
2. Claude adds the `mainsequence-desktop` marketplace from this repository (over SSH, or
   HTTPS without a GitHub key) and installs MainSequence for your user.
3. Start a new Code session and press **MainSequence** in the session footer.

`CLAUDE_CODE_EXECPATH` is the Claude engine running that session, so you need no
separate `claude` command and no terminal. Every Code session shares the plugin.

Updating works the same way. Once the plugin is installed, the pane's **Update to …**
button does it for you, or send:

```text
Update the MainSequence plugin: run "$CLAUDE_CODE_EXECPATH" plugin marketplace update mainsequence-desktop, then "$CLAUDE_CODE_EXECPATH" plugin update mainsequence@mainsequence-desktop
```

You can also install it from Claude Desktop's settings: open **Customize → Plugins → Add
marketplace → Add from repository**, enter
`https://github.com/mainsequence-sdk/mainsequence-claude-desktop.git` and install
**MainSequence** from `mainsequence-desktop`. From a terminal,
`claude plugin install mainsequence --marketplace mainsequence-sdk/mainsequence-claude-desktop`
does the same. An older `claude` that rejects `--marketplace` needs
`claude plugin marketplace add mainsequence-sdk/mainsequence-claude-desktop` first, then
`claude plugin install mainsequence@mainsequence-desktop`.

Either way the catalog points at a versioned ZIP with a pinned SHA-256; nothing is built
or downloaded from npm on your machine. Start a new local Code session (enable the plugin
there if it is off) and press **MainSequence** in the session footer to open the pane.
Opening it submits no prompt and saves nothing. `/ms` opens it too.

The pane header always shows the plugin's version and whether a newer one is published.
**Update to …** asks first, then runs Claude's own plugin updater; start a new Code
session to use the new version. If the updater cannot run from the session, the pane
lists the manual steps: refresh the marketplace, update the plugin and start a fresh Code
session. `/reload-plugins` only reloads the installed copy. To install a specific build, download
a release ZIP and use **Add plugin → Upload plugin**. To run MainSequence on a particular
Node.js 22 or newer, set its path under **Settings → Advanced → Runtime & diagnostics →
Executable overrides**.

## Sign in and choose an environment

1. Press **Settings** in the pane header and choose **Sign in with browser**. The hosted
   MainSequence login opens in your browser; account creation is part of that flow. The
   session is saved in your operating system's credential store (the login Keychain on
   macOS, Secret Service on Linux), where the VS Code extension, the Codex plugin and the
   MainSequence command lines find it too. **Check connection**, and under **Manage
   account** **Renew session** and **Sign out**, are in the same place. While the
   sign-in waits, **Copy sign-in link** gives you the page to paste into another
   browser. On macOS, a backend on your local network (such as `192.168.x.x`) loads only
   in a browser allowed under System Settings → Privacy & Security → Local Network. The
   pane reads that setting for your default browser and, when it is off, names the browser
   and the address it can't reach.
2. You don't need to change any workspace setting. The backend defaults to
   `https://api.main-sequence.app`, and repositories go to the folder Codex and the
   mainsequence CLI already use, otherwise `~/mainsequence`. If your organization runs its
   own MainSequence deployment, set its API URL under **Settings → Advanced → Workspace**
   before signing in. The repositories folder and the optional **Command Center URL** are
   there too. The Command Center URL only makes project and repository links open in
   Command Center instead of GitHub, and setting up projects never needs it. Edits apply
   at once, with no Save step.
3. Choose an **organization environment** in the pane header. Nothing is selected for
   you, not even Production. Agents, MCPs, projects and deployments are shown for that
   environment, and the MainSequence tools Claude calls are bound to it.

MainSequence is one pane across your Code sessions: settings, the environment, the open
section and Activity are the same in every session, whichever project it is in. Only the
**This session** card on Home belongs to the session. See
[One MainSequence across sessions](docs/claude-desktop.md#one-mainsequence-across-sessions).

## What you can do

- **Home.** A **Next steps** card until you have signed in, chosen an environment and a
  repositories folder; **This session** with the Code session's folder, **Check status**
  and **Update SDK** when one is available; and the last three operations of every session.
- **Tutorials.** The platform's tutorials, open at the step you are on: where it is done, what
  it unlocks, **Open in Command Center** and the step's own actions. A step done here in Claude
  shows the platform's note and what completes it, and **Ask Claude** puts a request in Claude's
  input for you to send: continue the tutorial in the step's repository up to that step. The step
  that sets your repository up on this computer has **Set up locally** instead: it shows what is
  there and what is missing, clones and connects the repository once you confirm, and marks the
  step done by itself when every check passes. The other tutorials are folded under their done counts.
- **The "?" beside MainSequence.** As in Command Center, it opens the step you are on in a card
  above the composer, in every session and with the pane closed. Arrows page through its
  tutorial, **All tutorials** opens the section, and **Minimize** folds the card into the "?",
  which then names the step. Claude can read the whole checklist with `ms_onboarding`.
- **Code.** The session folder, every repository of your account (marked **Local** when a
  canonical checkout exists) and other local copies under the repositories folder. **Set
  up** clones a repository into `<folder>/<organization>/code-repositories/<name>-<uid>` with
  its deploy key and an endpoint-only `.env`, optionally installing dependencies. A checkout
  already in `<folder>/<organization>/projects/` is used from there. A local
  repository's detail offers status, dependencies, instructions and skills, folder,
  terminal, containers and a confirmed delete, plus a **Deploys** card with the latest run
  of the checked-out branch, its step timeline and logs, and the environment's deployment
  history.
- **Projects.** The environment's MainSequence projects with their repository branches.
  **Set up project locally** prepares every member branch in its own checkout, opens the
  workspace in Claude through its native folder link, and adds each checkout to the new
  session with `/add-dir`, without a model turn.
- **Agents.** The environment's agents with descriptions, skills and example questions.
  **Talk** opens or resumes the agent's conversation, waits for it to be ready and fills
  Claude's input with `/ms @<agent-handle> `. Write your message after the prefix and
  submit it yourself; the reply appears in the transcript with the agent's name, and the
  composer stays addressed to that agent until you press **End** or **Switch agent** in
  the band above it. Task-capable agents take `/ms task @<handle> `. See
  [Agents](docs/agents.md).
- **Tools.** Connected project MCPs of the environment first; **Add MCP** searches its
  releases. Every tool of a connected MCP is registered for Claude as `ms_<tool>_<hash>`
  with the project's own schema, and Claude asks before each call. **Advanced** in an
  MCP's detail calls a tool directly or re-registers the tools. The read-only
  `ms_deployment_status` tool gives Claude the same deployment view as the Deploys card.
- **Releases.** The deployment history of the environment's APIs, agents and static
  sites, read-only and newest first: repository, release, branch, commit, date and time,
  state, stages, duration and source, for the last day (or 7, 30 or 90 days). No workflow
  runs, Jobs or image builds. A deployment opens its stages and logs. **Notify me** follows
  one in progress in Claude's status line and tells you how it ended. While it is shown, one
  small check every 30 s brings in a deployment that starts after the read. The read-only
  `ms_releases` tool lets Claude read that history and wait for a deployment to finish.
- **Activity.** Running and finished operations with progress, results, cancellation and
  partial-effect warnings. The running count also appears in Claude's status line.

The [user guide](docs/claude-desktop.md) describes every section, and
[agent icons](docs/agent-icons.md) how the platform's icons are shown.

## Troubleshooting

- **No pane.** Make sure it is a local Code session with the plugin enabled, then press
  **MainSequence** in the footer or type `/ms`.
- **Worker failures.** Open **Settings → Advanced → Runtime & diagnostics**.
- **Keyring locked (Linux).** The pane says how to unlock the keyring that holds your
  sign-in. Unlock it, then press **Retry connection**; no new sign-in is needed.
- **An operation failed.** Inspect **Activity** before retrying; a cancelled operation
  can leave partial effects on disk and is never replayed automatically.
- **After an update.** Fully close old Code sessions and start fresh ones; a running old
  plugin process keeps its old hooks until it exits.
- **Another backend's data is shown.** It is not: backend changes clear stale connection
  and repository results.
- Disabling or uninstalling the plugin does not revoke your MainSequence session or
  remove any project; use **Sign out** for that.

Signed terminals, changing the Code session's root folder and launching container
sessions are host limitations: the pane shows them disabled with the reason.

## Development

This repository owns the Claude UI, lifecycle hooks, worker transport, tests and
releases. Shared behaviour comes from the exact `@dev-mainsequence/devtools` package
pinned in `package.json` and the lockfile, bundled into the portable ZIP; no sibling
checkout or runtime npm download is used. Host API functions stay in
`claude/hooks/register.mjs` because Claude's effect analysis follows helpers only within
the same module.

```sh
npm ci --ignore-scripts
npm run release:check
```

`release:check` type-checks, builds, runs the Node tests, verifies the documentation,
packs the ZIP and verifies the distribution in an isolated directory. Set
`MS_CLAUDE_DESKTOP_BINARY` for native loader validation and the simulator tests, and
disposable `CLAUDE_CONFIG_DIR` and `CLAUDE_SECURESTORAGE_CONFIG_DIR` for native checks;
`npm run verify:claude` runs them. Tests use synthetic MainSequence responses; live GUI
acceptance is recorded in each release's pull request.

To see edits in Claude as you save them, run `npm run dev` and leave it running. It keeps
a live copy of the plugin in `.live/claude` of the main checkout, from this checkout and
the `mainsequence-devtools` folder next to it (`--devtools <folder>` for another one,
`--devtools pinned` for the released package). Add these to the `env` block of
`~/.claude/settings.json` once, with the full path, and restart Claude:

```json
"CLAUDE_CODE_PLUGIN_DIRS": "/path/to/mainsequence-claude-desktop/.live/claude",
"CLAUDE_CODE_PLUGIN_DIR_WATCH": "1"
```

Every local Code session then runs the live copy instead of the installed plugin, and its
header says **live**. An edit that does not compile changes nothing in Claude. Remove both
lines and restart Claude to return to the installed plugin.

To release: set the new version in `package.json` and `package-lock.json`, run
`npm run release:check`, merge, and push an annotated tag `v<version>` whose message is
the release notes. The release workflow builds, repeats the checks, creates the GitHub
release for that tag with the ZIP, its checksum and those notes, and commits the updated
marketplace catalog. `npm run publish:claude` does the same from a clean, pushed checkout.
Published assets are immutable; a wrong release needs a new version. Afterwards,
`npm run verify:published` checks the catalog, the ZIP and the checksum anonymously and
installs into a disposable configuration. See
[distribution](docs/claude-desktop-distribution.md),
[architecture](docs/adr/0004-claude-desktop-mod.md) and
[agent interactions](docs/adr/0005-user-authored-agent-interactions.md).

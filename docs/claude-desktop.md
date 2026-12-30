# MainSequence for Claude Desktop Code

MainSequence provides a native pane in local Claude Desktop Code sessions. The layout is a status header plus seven sections with one active selection:
**Home, Code, Projects, Agents, Tools, Releases, Tutorials**. The header shows the account, the organization
environment, a running-operations counter that opens **Activity**, and **Settings**.
There is no Accounts page, rotation configuration or launcher strip above the chat.
The MainSequence emblem
comes from MainSequencePublic.

## Installation and opening

Use Claude Desktop with function-hook plugins and streaming process support. The bundled Code engine tested during development is 2.1.295; the version
of a separately installed command-line client does not establish GUI compatibility.
The startup guard rejects engines older than 2.1.286; this is not a claim that every
intermediate build has been tested.

Install it from a chat. Every Code session gets the path of the Claude engine running it
in `CLAUDE_CODE_EXECPATH`, so Claude can run its own plugin installer with no terminal and
no separately installed `claude`. In a local Code session, send:

```text
Install the MainSequence plugin: run "$CLAUDE_CODE_EXECPATH" plugin install mainsequence --marketplace mainsequence-sdk/mainsequence-claude-desktop
```

![Installing MainSequence from a Claude Desktop Code chat](images/install-from-chat.svg)

Claude asks you to approve the command (**Allow once**), adds the marketplace if needed
and installs MainSequence for your user; a new Code session shows **MainSequence** in its
footer. To update from a chat, send: Update the MainSequence plugin:
run `"$CLAUDE_CODE_EXECPATH" plugin marketplace update mainsequence-desktop`, then
`"$CLAUDE_CODE_EXECPATH" plugin update mainsequence@mainsequence-desktop`. The pane's
**Update to …** button runs the same two commands.

The same install comes from **Customize → Plugins → Add marketplace → Add from
repository**: enter `https://github.com/mainsequence-sdk/mainsequence-claude-desktop.git`
and install MainSequence from `mainsequence-desktop`. From a terminal,
`claude plugin install mainsequence --marketplace
mainsequence-sdk/mainsequence-claude-desktop` does the same. A `claude` that rejects
`--marketplace` needs `claude plugin marketplace add
mainsequence-sdk/mainsequence-claude-desktop` first, then `claude plugin install
mainsequence@mainsequence-desktop`. The catalog supplies a versioned ZIP with
a pinned SHA-256. A local build remains unpublished until the release workflow runs.
You can also upload a built ZIP using **Add plugin → Upload plugin**.

Enable the plugin in a local Code session. Click **MainSequence** to open its
native pane. A pane you leave open comes back by itself after a plugin update, a plugin
reload or a restart of Claude, without taking the keyboard; one you close stays closed. Each
session keeps its own choice. The button in the session footer remains available when the
pane is closed. Click the button to reopen and focus the same pane without typing a command or submitting
a message. `/ms` remains an optional fallback. The launcher preserves existing
footer controls and never saves settings, accounts or credentials; drawing it
only reads what the other sessions changed.
It appears in local Code sessions with the plugin loaded, not on Claude's home
screen or unrelated chat surfaces. Claude controls its final position and native
button styling: the tested Desktop build renders a compact text button in the
footer and displays the MainSequence emblem in the pane header. The hook also
provides the emblem beside the launcher for hosts that render footer SVGs. The plugin
does not patch the Desktop application or register an unsupported toolbar button.
The approved browser preview defines grouping, navigation and content, not custom
CSS injected into the Desktop application.

The pane shows [platform agent icons](agent-icons.md) in the agent
directory, details, composer activity band and attributed command/tool rows. Existing native
transcript content and footer controls remain visible. The Agents list and its icons are
shared by every session for ten minutes: pressing Agents, here or in another session, draws
them at once without asking the backend, an older list is drawn while it is read again, and
**Refresh** reads the list and every icon at once. While the pane stays on Agents the icons
are re-checked every ten minutes with the backend's entity tags, so an icon changed in
Command Center is redrawn on its own.

Git/SSH, uv for Python, npm for frontend repositories and Docker for **Pull image** and **Run locally** are
required only for the corresponding operations. They are not installed silently.
### What the worker runs on

Nobody has to install Node.js. Every worker starts through the plugin's launcher, from
devtools (`runtime/mainsequence-run.sh`; on Windows `runtime/mainsequence-run.ps1` gets it
ready and the worker then starts on what it chose):

1. A Node.js 22 or newer already on the machine (`PATH`, Homebrew, `/usr/local`, Volta,
   nvm, fnm, asdf, mise or n; on Windows `PATH`, Program Files, nvm-windows, Volta, fnm or
   Scoop) runs the worker, and nothing is downloaded.
2. Otherwise the worker runs in **MainSequence's program** for this plugin version: the
   worker and Node.js in one executable. Each release builds it for macOS (Apple silicon
   and Intel), Linux (x64 and arm64) and Windows (x64 and arm64) and attaches it to its GitHub release; the plugin
   pins each one's SHA-256 in `runtime/program.txt`. The launcher downloads the one for the
   machine once per version (about 30 MB) and keeps it only if the hash matches and it
   runs, in `~/Library/Application Support/MainSequenceCLI/programs` on macOS,
   `~/.config/mainsequence/programs` on Linux or `%APPDATA%\MainSequenceCLI\programs` on
   Windows. A version unused for two weeks is removed.

The pane gets this ready once per session, before the first worker. While the program
downloads, the header says so; if it cannot, the header names why with **Try again**, and
nothing runs until then. **Settings → Advanced → Runtime & diagnostics** shows what the
worker runs on. To use a particular Node.js 22 or newer, set its path under **Executable
overrides → Node.js executable**; empty means automatic.

## Home

Home is the landing view. A **Next steps** card lists what is still missing (sign in,
choose an environment, choose a repositories folder) with one button per step and
disappears once everything is set. **This session** shows the Code session's folder;
**Check status** reads its branch and SDK state through the existing `status` and
`sdk-status` actions and offers **Update SDK** when one is supported. **This session**
is the one part of the pane that differs between Code sessions. **Recent** shows
the last three operations of every session. Nothing is spawned on startup beyond the existing
preference and session reads.

## Tutorials

**Tutorials** shows your onboarding checklist, read through devtools' `onboarding` action as the
signed-in account: every tutorial and step the platform sends, in its order and with its words;
one sent without a title is named by its key. The current step is the first that is neither done
nor turned off. Its tutorial shows its steps, one line each, with the current one open: **Step N
of M** of that tutorial, where it is done, its words, what it unlocks, its repository and its
status, under the tutorial's introduction for its first step. Every title, status, place and
action is the platform's, or its own key made readable: the section has no words of its own for
them. A step done in Command Center has **Open in Command Center**, when the Command Center URL
is set in Settings; the step's actions follow, sent with `onboarding-step`, and the answer is the
whole checklist and replaces the one shown. The other tutorials are folded under their done
counts, and any other step opens on a press, with its own actions. A step done here in Claude
shows the platform's note, which says it is done in your code assistant as you follow the tutorial
in its repository, and what completes it. How to do it is that tutorial: the repository holds it
together with the guidance Claude reads there (`AGENTS.md`). Every such step that is neither done
nor turned off, except the one below, leads with **Ask Claude**: it puts one request, the same for every step and built
only from the step's repository, title and what completes it, in Claude's input for you to
read, change and send, such as "Continue the MainSequence tutorial in example-tutorial up to the
step “Run the migration job”. Done when its migration job succeeded." It changes no step.
A message you are already writing is kept. When the platform sends a step this version cannot read, the section
says that a newer plugin is needed.

The step that sets your repository up on this computer is one the platform cannot see, so devtools
checks it here (`onboarding-check`), in the section and on the card. It lists three checks, each
with what is missing: the repository is on Main Sequence, a copy of it is on this computer, and the
copy names your Main Sequence address and a branch the platform has. A copy is recognized by its
Git origin, not by its folder's name. **Set up locally** appears once the repository exists and has
no copy here: it names the branch and the folder, and clones and connects the repository once you
confirm. **Connect this copy** appears when a copy only lacks the address, and writes it to its
`.env`. When every check passes, devtools marks the step done and the card moves to the next one. The
checks run when the checklist is read while the step is shown, after a setup, and on **Check again**.
After **Redo** the step is checked but not marked, until you press one of these buttons.

The **?** beside **MainSequence** in the session footer works as the one in Command Center. It
opens the step you are on in a card above the composer, in every session and with the pane closed:
the same words and actions, arrows that page through the step's tutorial, and **All tutorials**,
which opens the section. The card is open until you press **Minimize**, which folds it into the
**?** in every session; the **?** then names the step, and opens the card again,
as does **Show in chat** at the top of the section. Once every step is
done or turned off there is no card, and the **?** opens the section. The card leaves its place to a
survey and to an agent conversation.

The checklist is read when a session starts, unless another session read it within five minutes,
when the section or the card opens, after a sign-in, on **Check again**, and, while a step done here
is shown, when Claude stops working. There is no timer. Sessions share what they read, and the card
follows the platform to the next step. When a read fails, the section says why at the top, with the
backend's answer, above the checklist last read if there is one. A person without an Organization
has no tutorials and no **?**.

The model tool `ms_onboarding` is registered when the session starts. It reads the same
checklist, with a summary of what is done and which step is next, and changes nothing:
only the person changes a step, in the pane or on its card. For a step done here, the summary names its
repository and UID and what completes the step. The tool tells Claude to do the step in that
repository. When it is not set up on this computer yet, Claude asks you to set it up from
MainSequence first, and does not clone it. Then Claude follows its tutorial and guidance (its `AGENTS.md`) until what completes
the step holds, and never makes up steps the repository does not have. Claude has no tool to mark a step done: when what completes the step
says it is marked done, Claude checks the rest, then asks you to mark it done in the pane or on its
card; the step that sets your repository up is marked by devtools' check. Claude plans or does a step only when the platform
says it is done in the code assistant (`harness`). Any other step is yours, done where the platform
says: **Ask Claude** is not offered for it, and the tool tells Claude to name it and leave it. It is
denied while signed out.

## One MainSequence across sessions

MainSequence is one pane across all of your local Code sessions. Switching to a session
in another project shows what you left in the last one:

- the settings (backend, repositories folder, Command Center URL, organization folder,
  Node executable);
- the organization environment, so every session registers the same environment's
  MainSequence tools, and a tool of the previous environment is refused with
  *no longer connected*;
- the section and what it has open: a repository detail, the deployments list or a run,
  a project, an MCP, an agent's details, and the searches;
- the Agents list and its icons, read once for every session and kept for ten minutes
  (**Refresh** reads them again at once);
- a sign-in, a sign-out, an MCP connected or disconnected, and a repository set up or
  removed, which the other sessions read again;
- Activity, the header's running counter and Claude's status line. Each operation carries
  the name of the session folder that runs it. Only that session can cancel it. A running
  operation whose session stops reporting for three minutes is shown as **Interrupted**.
  Reads that only draw a session's own screen (status checks, listings) stay in that
  session's Activity.

Only the **This session** card on Home belongs to the session: its folder, branch, SDK
status and latest deployment. Agent conversations stay in the Claude chat they were
started in, and an environment change ends the selected one there.

The plugin keeps this in its own Claude Code store file, which every session reads from disk.
A session reads it again when its pane opens or is drawn (Desktop draws a session when you
switch to it), every two seconds while its pane is open, and before a MainSequence tool runs,
so a session in the background follows an environment chosen elsewhere before its tools
are used. Each session writes only what the person changed in it, one store key at a
time under the store's file lock, so two sessions never overwrite each other's keys. A
setting is written once typing pauses for a moment; while it is waiting, that session keeps
its own value. A screen choice made in two sessions at once ends with the last one written.
A session's Activity older than a week is removed.

## Settings: MainSequence login and workspace

The pane reads the existing MainSequence session on startup without initiating a
new sign-in. It reads the existing local repositories preference when available;
a missing preference defaults to the user's `mainsequence` home folder. These
startup reads do not overwrite configuration.

Settings opens on the MainSequence account. Everything else is a folded section of
**Advanced**: **Workspace** (repositories folder, backend URL, Command Center URL),
**Runtime & diagnostics** and **Local discovery**. Their defaults work, so nothing there is
needed to start. A repositories folder that could not be saved for Codex and the CLI, or
saved preferences that could not be read, is reported in Advanced even while Workspace is
folded.

Use **Sign in with browser** for MainSequence authorization. A signed-in card shows
the account and connection state. **Check connection** verifies it; **Manage
account** expands **Renew session** and the confirmed **Sign out** action. These use
the existing shared machine-session service and concern MainSequence only.

The plugin signs in under its own client id, `mainsequence-claude-desktop-plugin`, so
MainSequence records that Claude is connected. On a machine where another MainSequence
tool is already signed in, the plugin signs in once itself: until then it shows signed
out, with "Claude has not signed in to MainSequence yet. Sign in once from here; your
other MainSequence tools stay signed in." That sign-in becomes the shared session, and
the other tools continue with it. After that, Claude uses the shared session like every
other tool; a sign-in by another person asks for one more.

While a sign-in waits for the browser (up to five minutes), the pane, and the band above
the composer when it shows, say so with **Copy sign-in link** and **Cancel**. The link is
the page the browser was sent to, for pasting into another browser; where the surface has
no clipboard the link is shown instead. It stays in that session and never reaches Activity
or the other sessions. When the page's host resolves to a local-network address (a private
or link-local range, not loopback), macOS lets a browser open it only when the browser is
allowed under System Settings → Privacy & Security → Local Network. A browser that is not
allowed fails with `ERR_ADDRESS_UNREACHABLE` while terminal tools still reach the same
address.

Before the page opens, the worker reads that setting for the default browser from the
network extension preferences (`/Library/Preferences/com.apple.networkextension.plist`),
where macOS keeps one rule per executable path. Chrome also runs from copies of itself
(`…code_sign_clone…/Google Chrome.app.bundle`), each with a rule of its own, so the rule
of the copy that is running decides; a browser that is not running is judged by the rule
for its installed path. When that rule is off, the pane and the band say so in the error
colour, with the browser, the host and its address ("Google Chrome can't reach
`<host>` (`<address>`): Local Network is off"), and how to turn it on. When the
rule can't be read, or macOS has not asked about that copy yet, the pane keeps the hint
above. Nothing is changed, and nothing leaves the machine.

A MainSequence login ends a fixed time after sign-in (five days by default), however
often it is used; devtools reads that moment from the saved login without contacting the
backend. Every Code session follows it:

- From a day before, the pane's header and a band above the composer say when the
  session ends ("MainSequence session ends tomorrow at 12:30") with **Sign in again**.
  Signing in starts a new login and clears the warning in every session. **Not now**
  hides the band in that session until the login's next stage.
- At that moment the session shows signed out without asking the backend: **Sign in**
  in the header, the band and Home say when it ended, and the sections that need an
  account say so with **Sign in again**. A session started after the end shows the same
  and loads nothing for the old login.
- One notice per stage (ending soon, ended) is raised by whichever session sees it
  first; the sessions claim it in the plugin store. Claude Desktop has no notification
  channel for plugins, so the notice is a toast in that session.
- Settings names when a signed-in login ends.

A login the backend revoked sooner is found by the first request it refuses (loading
environments, agents or tools), which asks the backend once. The pane then shows the
backend's reason with **Sign in** in the header and beside the message, instead of
leaving an empty environment selector. Signing in loads the environments again and
selects the one the sessions share. A permission the account lacks (HTTP 403) is an
ordinary error and never asks for a sign-in. Any other failed environment load shows its
reason with **Try again**.

Workspace settings (**Settings → Advanced → Workspace**) show actual editable values, not example placeholders. Saved
plugin values take precedence. Otherwise, shared devtools resolves the backend from
`MAINSEQUENCE_ENDPOINT`, then the existing MainSequence configuration, then
`https://api.main-sequence.app`. The repositories folder is the one the `mainsequence`
CLI and the Codex plugin keep, `mainsequence_path` in the CLI's configuration, otherwise
`<home>/mainsequence` displayed as a full path. Editing it in Settings saves it there once
typing settles, so Codex and the CLI use the new folder too; a folder changed in Codex or
the CLI appears when the pane is opened again. A folder only an older plugin version saved
is written there once. The folder is read as the CLI reads it: `~` is your home folder and
a bare name such as `mainsequence-dev` is a folder in it, whichever folder the Code session
has open. Repositories are set up in `<folder>/<organization>/code-repositories/` and listed
from there and from `<folder>/<organization>/projects/`. A checkout in `projects/` is used
where it is, never moved or cloned again.
Defaults are usable without saving and do not depend on successful authentication.
Startup resolution never overwrites a user's in-progress edits. There is no Save step:
an edit applies at once and reaches every other session shortly after typing stops.
Unknown/legacy fields remain intact. Startup never writes the shared configuration.
Runtime diagnostics and the Node executable override are collapsed under Advanced.
Technical JSON is hidden until requested.

## Code

Code lists the session folder first, then every repository available to the account
through shared devtools APIs, and any other local copies found under the repositories
folder. A search field, an All / Local filter and **Open folder…** narrow or extend the
list.

A repository is **Local** wherever its checkout is, not only under the repositories
folder. The pane recognizes a checkout in this order:

1. the scan of `<base>/<organization>/code-repositories/`, then of the Git checkouts in
   `<base>/<organization>/projects/`, where a folder name ending in the
   repository's UID, or in the UID of one of its branches (the name earlier tools gave
   their clones), identifies it without a request;
2. a folder already matched in an earlier session, saved per backend in the plugin store
   (`repository-folders`) and checked for existence once per pane session; a folder that
   no longer exists is forgotten;
3. the platform's Git-context resolution, the lookup the VS Code extension uses for its
   open workspace: the folder's canonical origin identity and checked-out branch select
   one registered repository branch you can see. When that branch is not registered (a
   feature branch), the worker tries up to eight registered branch names, most common
   first, and stops at the first match. The session folder is asked about when Code
   loads; any other folder when you open it, choose it or check its status. A folder
   that matches nothing is asked about once per pane session.

When the session folder is a checkout of a listed repository, its row carries that
repository's name and stands for it, so the repository is not listed twice.

A repository with no known copy says where the pane looked and offers **Open existing
folder…** for a checkout elsewhere; choosing a folder of another repository, or of none,
opens it and says so. Its **Set up locally** card has the branch (a single available
branch is selected automatically) and an optional **Install dependencies after setup**
toggle. **Set up locally** then asks first, in the place of that card: the confirmation is
devtools' own plan of the setup, with the full path of the folder, and reads the same in
the Codex plugin. What would refuse the setup is said there, before anything changes. Once
confirmed, the same place says **Setting up…** with the folder and progress until it ends. Cloning uses the canonical
`<base>/<organization>/code-repositories/<name>-<uid>` layout and repository SSH identity.
It shows its streamed progress immediately after
confirmation, can be cancelled there, stays visible in the header while you work elsewhere,
and reports completion or failure; a successful clone reopens the same repository as a local
detail. Retry is explicit and never replays automatically.

Opening a local row makes that folder the operation target and shows its detail:
status (branch, commit, type, SDK), **Dependencies**, **Instructions and skills** and
**More** (folder, terminal, containers, delete). Selecting a folder changes the
operation target, not Claude's session working directory. Unavailable actions stay
visible, disabled, with the capability's reason beneath them. Mutations have explicit
confirmations drawn above the view, so the header and navigation remain; supported
previews remain separate. Stale results are discarded after context changes.

MainSequence supports the existing one-saved-identity-per-backend credential model.
Setup writes the endpoint without copying access tokens into the project. **Clean
legacy environment credentials** is an explicit project action; signing in does
not silently migrate other projects or rewrite their provider settings.

### Deployments

A local repository detail has a **Deploys** card with the latest
workflow run or deployment of the checked-out branch in the selected organization
environment: its state in the host's status colour, repository · branch · commit,
when it started and its duration, and a progress rail of step glyphs (● succeeded,
◌ running, ! failed, ○ pending, blocked or skipped) in plan order. The branch is
matched through the repositories list's branch uids and the checked status, so
**Check status** (or a single registered branch) comes first; a folder that is not
a known checkout says so instead of guessing.

**Open run** shows the run: a step timeline drawn as an SVG on the run's clock, one
row per step or stage with its state and duration, the selected step's record
(state, start, finish, needs, skip reason, error) and that step's logs in a code
block, in chronological order with `HH:MM:SS.mmm` timestamps and **Older** /
**Newer** following the platform's log cursor. A workflow run opens its first failed
step, else its deploy step, else the first; a deployment opens its first failed
stage, else the running one, else the first. Deploy and image steps read the logs
of the deployment run they own and list the run's deployments with **Open
deployment**; Job steps point to Command Center for their Job run logs. **All
deployments** (on the card and on Home) lists the environment's latest 25 entries
newest first with **Load more**; a row opens its detail. Home's **This session**
card shows the same latest run with **View** when the session folder is a known
checkout.

Reads use `GET /api/v1/deployment-history/`, `/api/v1/deployment-runs/{uid}/?include=workflow_run`
and `/api/v1/deployment-runs/{uid}/logs/` through the saved MainSequence session, in
a worker action that returns only what the pane draws: billing and cost fields are
never read into Claude. A run that answers 404 is described as "You can't see this
deployment. A deployment is shown to the people who can see its release or Job."
without saying whether it exists, as in Command Center. While a shown run is
pending, queued or running and the pane is open, that run is refreshed every 10 s
and the list every 30 s; the timers stop when the run settles, the section changes,
the pane closes or the session ends, and pause after an hour until **Refresh**, beside
the list's heading. Nothing polls when nothing is active. Remote runs are remote state, not local
operations: they never count in the header's running counter, Activity or Claude's
status line.

The model tool `ms_deployment_status` is registered with the environment selection.
Its input is `{ repository?, branch?, runUid?, logs? }`: it returns the latest run of
the named repository branch (default: this session's checkout), or the given run,
with its steps and states as text, and with `logs: true` the last 80 log lines of the
first failed step. It reads only and needs no confirmation; it is denied while no
environment is selected.

### Releases

**Releases** is the deployment history of resource releases (APIs, agents and static
sites) in the selected environment, as Command Center's Deployment History shows it: one
row per deployment, newest first. It has no workflow runs, Jobs or image builds, and it is
not a list of releases: a release that wasn't deployed in the window has no row.

Each row shows the repository and release (an agent by its own name, because release
names such as `app` repeat across repositories), its type, branch, commit, the date and
time it started, its state, its stages with the one it is at or stopped at, its duration,
its source and, when it failed, the error. A deployment its workflow blocked names the
workflow step that failed, as Command Center does (`metatables-api.yaml: migrate failed`),
rather than only `Workflow prerequisite failed`; so do its detail, the **Notify me** toast
and the model tools. Times are written in the machine's time zone,
named under the history (`Times in UTC+01:00.`). The history opens on the last day;
**7 days / 30 days / 90 days** read longer ones when chosen, 25 deployments at a time
(**Load more**). **All types / APIs / Agents / Static sites** and **This repository**
(when the session folder is a known checkout) filter on the backend. A deployment opens
its stages and logs. While a read the person started is under way (opening the section,
**Refresh**, a window or type, **Load more**), Claude's own progress bar says what is being
read (`Loading the last 30 days`): above the rows, or beside **Load more** for the next
page. A host without the progress element says it in text. The 30 s check below shows no
bar.

While the section is shown and the pane is open, one check every 30 s reads only the
release deployments still queued or running, so a deployment that starts after the history
was read appears by itself; every session uses the same answer for 25 s, so several open
sessions don't each ask the backend. The history is read again only when a shown
deployment ends or another starts. The heading says when the history was last read or
checked (`updated 09:40:21`). The check stops when the section changes, the pane closes or
the session ends, and pauses after an hour in which nothing started or ended, until
**Refresh**. **Refresh**, beside the heading, reads the history again at once, even while another
read is under way.
**Notify me** on a deployment in progress re-reads only that deployment every 15 s, shows
`MainSequence: deploying <repository> · <release> <stages done>/<stages>` in Claude's
status line, and when it ends shows a toast with how it ended. It stops then, or after an
hour.

The model tool `ms_releases` is registered with the environment selection. `action`
`history` returns the same deployments over `days` (default 1), filtered by `release`
(name or uid), `kind` or `thisRepository`; `active` returns what is deploying now; `wait`
waits up to `timeoutSeconds` (at most 120) for the release's deployment in progress, or
`runUid`, to end, re-reading it every 10 s, and says when it is still running so Claude
can call again. When several deployments match a name it asks for the `runUid`. It reads
only and needs no confirmation; it is denied while no environment is selected.

## MainSequence Projects

Projects lists `OrganizationProject` records within the selected environment.
Search and pagination use the backend. Select a project to load its visible member
branches, grouped by repository. Repository and branch buttons open their exact
Command Center detail when Settings has a Command Center URL; otherwise they open
the authorized GitHub repository/branch. **Open in Command Center** appears only when that URL
is set; setting up a project never needs it.
An inaccessible parent repository does not hide an otherwise visible project branch.

**Set up locally** on a project first shows the full path of the project's folder, the
repositories and branches that go in it and, when some are still to be cloned, the folder of
the shared copies. Once you confirm, it:

1. Prepares any missing ordinary repositories using existing setup and deploy keys.
2. Creates or reuses the project's container,
   `<base>/<organization>/organization-projects/<project>-<uid>`, beside the
   organization's other projects (a container still in an older backend-hash folder
   moves up on its next setup), with a workspace child named exactly after the project: **Ontology**, including its case, with no UID suffix.
3. Creates independent repository branch checkouts alongside that workspace or switches
   existing clean checkouts to their assigned branches, then opens the workspace in Claude.
4. On startup in that folder, the enabled MainSequence plugin explicitly adds every
   member checkout using Claude's native `/add-dir` command. The pane header shows this
   only while it runs, or with a retry control if any attachment fails; once every
   checkout is attached, Home's **This session** card says so.

The workspace manifest records all repository paths and branch UIDs. Multiple
branches of one repository get separate checkouts. Source repositories keep their
existing branches; running setup again reuses the same workspace. Git objects can
be copied from local repositories, but the checkouts remain independent. A dirty
checkout on the correct branch is retained; switching a dirty checkout is refused.
No reset, stash, automatic pull or dependency installation occurs. Removed project
memberships leave old folders intact, and an existing `CLAUDE.md` is preserved.
Failures/cancellation retain completed checkouts and report partial effects; retry
continues after the underlying problem is resolved.

After all branches are ready, the plugin opens the documented
[Claude Code folder link](https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link).
Claude requires its own folder confirmation. The existing Code session remains
unchanged. The new session runs local `/add-dir` commands without a model turn.
Only the exact membership saved by the user's setup is attached; changing it requires
running setup again. **Open in Claude** reopens the prepared folder;
it does not create another checkout or edit Claude's private project/chat records.
The folder is reused, while Claude controls whether a new conversation is started.
Older UID-suffixed folders become storage containers. Setup reuses both existing
repository paths and copies the old `CLAUDE.md` into the correctly named child.

Environment, backend and project changes discard stale project responses and pending
setup confirmations. Authentication stays in Settings and uses the existing human
MainSequence session. Project creation, deletion and membership editing stay in
Command Center.

## Tools (MCP) and Activity

Choose an **Organization environment** in the header. The choices come from the existing
MainSequence organization-environments endpoint. No environment is selected
implicitly, including Production. The choice is remembered per backend in the
plugin store, independently of Settings' Save button, and is validated when a new
session restores it. Changing it scopes discovery, connected MCPs, tool inspection,
and Claude tool calls to that environment. Labels and tool confirmations show the
environment name. Other environments' connections stay saved.

The shared devtools API validates the current release environment before exchanging
credentials or calling an MCP. Switching environments clears pending confirmations,
cancels outstanding MCP workers, and immediately denies stale registered tools. An
operation already sent remotely may have completed before cancellation; inspect
Activity rather than assuming rollback. This restricts this plugin's MCP actions;
it does not change permissions or configuration of unrelated clients.

Desktop's mod API has no tool-unregister operation: old tool names can remain in an
existing session's advertised catalog, but are refused by the handler. A fresh Code
session starts with only the saved, validated environment's tools. New registrations
are available from the next prompt. Exact release identities remain pinned.

Connecting or disconnecting an MCP re-reads the environment's saved connections and
each one's tool catalog (a refresh tolerates a backend that is briefly
unreachable, such as a local development server restarting). A connection's
names are stored with it: connecting an MCP reads the release's name and its repository's
name and saves them in `mcp-connections.json` as `name`, `display_name` and
`code_repository_branch_uid`, so a listing labels the connection without a backend
request, and a connection saved by an earlier version is completed by the first listing
that can read its names. A name that cannot be read is left out and never makes a working
MCP unavailable; the row then keeps the last name the pane resolved for it, or the
release's own name when only its repository could not be read. A connection
whose catalog cannot be read right now keeps the tools registered by the previous
refresh and is named in a warning under the list; **Refresh** or **Re-register tools**
reads it again. Only a disconnected MCP loses its tools, and a failed listing keeps the
current environment's tools in place.

The registered tools come from devtools' shared project-tool registry (devtools
ADR 0004): the hook asks the worker for the catalog (`mcp-catalog`) and registers what it
returns, first from the shared `project-tool-catalog.json` beside `mcp-connections.json`, so
the environment's tools are available at once at startup, then after a forced read of every
connection. Names, descriptions (`MainSequence <release name> [<environment>]: <tool>`),
schemas and results are the bytes devtools produces, so a tool has the same name in Claude
and in the Codex plugin; a remote tool name longer than 32 characters is cut there (none in
the current CRM catalog), its hash and identity unchanged. The retention of an unreadable
connection's tools lives in that shared file. A tool call runs devtools' `mcp-tool-call` in
one worker: the remote blocks and a JSON block with summary, effects, error and structured
content, converted to Messages API blocks by the hook. devtools gives the project request
120 s and honours a tool's advertised timeout up to 300 s, and its error messages name the
endpoint, the request and the status.

Activity shows actual operations, their running/completed/failed/cancelled status,
progress text, outcome and partial-effect warnings. It lists this session's operations
and the other sessions' (see [One MainSequence across sessions](#one-mainsequence-across-sessions)).
Result details are collapsed. Cancellation stops the worker stream; it does not promise rollback.
MCP discovery runs alongside connected-tool registration. Tools lists the connected
MCPs of the selected environment as rows with their registered tool count; **Add MCP** opens a search over the environment's releases
with a **Connect** button per result, and a connected MCP's detail lists its tools.
Calling a tool directly and re-registering tools sit under **Advanced** in that
detail; its tool selector pages at 63 entries, keeping every tool reachable within
Claude's 64-option native limit, and late results from another MCP cannot replace
the selected catalog. Rendering or startup failures show a **Retry display** screen
without replaying operations. The running-operations counter in the header opens Activity and is mirrored
in Claude's status line. When there are no operations, the empty state links to Code
and Tools.

The browser preview used illustrative operations and setup steps. Production uses
real worker progress messages: no fabricated percentages, step counts or sample
history. Raw subprocess stderr stays private.

## Agents

The [Agents guide](agents.md) explains environment-scoped discovery, direct
conversation through Claude, task polling, local continuity and uncertain requests.

## Feature coverage and host adaptations

| Extension feature | Desktop behavior |
| --- | --- |
| Browser login, renewal, logout/revocation and status | Shared machine-session service through native controls. |
| Backend/base-folder settings and folder picker | Plugin settings plus a macOS native folder chooser. |
| Python/frontend repository listing, branches, setup and SSH | Remote repository and branch selectors, clone/setup with repository SSH identity, and optional dependency installation. Supported types are Python and Vite/React. |
| Local discovery and safe deletion | Canonical folder checks, preview, explicit confirmation and a fresh Git/path fingerprint. Deletion permanently removes the selected local repository, including uncommitted/untracked files; the remote repository is retained. Linked worktrees and submodules are refused. |
| Git root/worktree/origin/branch/commit and backend resolution | Shared status/resolve actions. |
| Environment bootstrap, renewal and credential migration | Machine-session renewal, endpoint-only setup, and an explicit legacy-environment cleanup action. Unrelated environment settings are preserved. |
| Dependency install and sync | Python installation uses `uv sync`; frontend installation uses `npm ci`. Dependency-only synchronization uses the project-local SDK. Mutating operations use repository locks and cancellation. |
| SDK status and supported updates | Existing SDK contracts; no invented Python update support. |
| SDK skills and instructions | Python instruction updates, frontend skill installation with a preview, and shared skills synchronization with MCP skills enabled for this host. User instructions remain governed by the SDK's merge behavior. |
| Onboarding checklist | The Tutorials section, the **?** and its step card, and the read-only `ms_onboarding` tool: devtools' `onboarding`, `onboarding-step` and `onboarding-link` as the signed-in account; no environment needed. |
| MainSequence Projects | Environment-scoped project search, pagination and member branches; exact repository/branch links; repeatable local project setup and native Claude folder link. |
| Open folder | Reveals the selected directory in the OS folder viewer. Selecting an action target does not silently change the Code session's working directory. |
| Signed terminal | Represented in the UI and capability model. The current adapter has no supported native terminal-opening callback; it reports unavailable. |
| Pull image | Runs the repository SDK's `code-repository build-docker-env` through devtools, after a confirmation: the SDK pulls the image the platform runs the repository's code on from the registry of the Organization's cloud, or builds it with the platform's recipe, and writes `.devcontainer/devcontainer.json`. Python repositories; needs Docker; shared repository lock, progress and cancellation. The panel chooses no image, platform or Dockerfile. |
| Run locally | Reads the resources of the workflow files that can be started on this computer (Job, API, Agent, static site), as the repository SDK lists them; nothing is started. The adapter has no native terminal, so the panel names the command, `mainsequence code-repository run-locally KEY`, for the person or Claude to run in the repository. |
| Reopen in container | Current mod APIs do not provide an implemented Desktop container-session launcher. The action reports unavailable; it never opens VS Code as an implicit substitute. |
| Diagnostics/errors/previews | Bundle/runtime checks, actionable errors, Activity results/cancellation, explicit mutation confirmations, and previews for supported SDK/skills operations and local deletion. Cancellation can leave partial effects, which are reported. |
| Agent discovery and conversations | Shared environment selector, public card details, session preparation without sending, editable native command drafts, separate per-agent status and approved follow-ups, Task status/wait/cancel and local conversation continuity. |
| MCP discovery/connections/tools | Search/paginate project MCPs, connect/disconnect exact releases, inspect/call tools and register them for Claude. Tool calls request approval and disconnected tools are refused. |
| Releases | The deployment history of resource releases only, newest first, with a deployment's stages and logs, a 30 s check for deployments that start or end while it is shown, **Notify me**, and the read-only `ms_releases` tool. |
| Deployment history | Latest run of the checked-out branch, run detail with an SVG step timeline, step records and cursor-paged logs, the environment-wide list, 10 s / 30 s polling of active runs only, and the read-only `ms_deployment_status` tool. Hidden runs use Command Center's wording. |

The signed-terminal, session-navigation and container-launch limitations are explicit
host gaps, not completed parity claims. Every action remains accounted for in this
table. Dormant legacy extension panels/scripts are not treated as active features.

## Claude accounts and provider preservation

The plugin does not switch Claude accounts. It has no account list,
sign-in/rotation controls, usage thresholds, token projection, quota polling,
credential refresh/recovery loop or account-related prompt/model-dispatch hooks. The worker rejects
the former `accounts` domain. Claude's own account and provider controls manage
model authentication.

The plugin does not read, modify, migrate or delete Claude Keychain entries,
credential files, saved profiles, provider configuration or OAuth environment
variables. Earlier MainSequence account metadata under
`~/.config/mainsequence/claude-accounts/` is left intact and unused. The obsolete
Claude executable setting is ignored; unrelated existing settings are retained.
This feature consumes existing human Project APIs; no backend endpoints or schemas change.

## Upgrade, removal and troubleshooting

The pane header always shows the running plugin version. When the pane starts, and
when it is reopened more than six hours after the last check, the worker compares that
version with the `mainsequence-desktop` catalog on this repository's default branch and
with the copy Claude has installed (`plugin list --json` through the engine that runs the
session). The header then shows **Up to date**, **Update to** the published version, or
that a newer version is installed and needs a new Code session. **Check for updates**
retries when the catalog could not be reached; the check is quiet and stays out of
Activity.

**Update to** asks for confirmation, then runs `plugin marketplace update
mainsequence-desktop` and `plugin update mainsequence@mainsequence-desktop` in the
installed scope through that engine, and appears in Activity. It never accepts an
install command a catalog declares. The running session keeps its version until a new
Code session starts; Claude keeps earlier versions in its plugin cache, so the open pane
keeps working. When the engine cannot be found, the plugin was uploaded rather than
installed from the marketplace, or the updater fails, the pane lists the manual steps.

Update through the plugin manager or install the built archive. Fully close old
Code sessions and start fresh sessions after upgrading. An already
running old plugin process retains its old hooks until it exits. Disabling/uninstalling the plugin does not revoke MainSequence credentials or
remove projects. Use MainSequence's confirmed Sign out action only when desired.

If the pane is missing, verify a local Code session with the plugin enabled, then
use `/ms`. When the worker gives no answer, the pane says which step failed on the machine
the session runs on, and what fixes it: the session's folder no longer exists (a deleted
worktree), Node.js could not be got ready or could not start from the configured path, the plugin's worker files are missing there, Node.js is older than 22, Node.js exited with
a code, the worker was stopped by a signal, or it ended without an answer the pane reads
(a pane and worker from different versions). What the worker wrote to stderr only picks
the message and is never shown. Then open **Settings → Advanced → Runtime & diagnostics**.
For operation failures, inspect Activity before retrying; cancellation can leave
partial filesystem effects. Backend changes clear stale connection/repository
results so another backend's state is not displayed as current.

See [distribution](claude-desktop-distribution.md) and
[architecture](adr/0004-claude-desktop-mod.md).

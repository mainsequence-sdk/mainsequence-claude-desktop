# Claude host adapters

These modules implement native Claude-specific transport and UI integration.
Shared project operations, Agent messaging and authentication are consumed only
through the pinned devtools package's public API.

- `claudeProtocol.ts` validates the private worker envelope and produces fixed,
  credential-free failure results.
- `claudeProjectActions.ts` bridges native folder/workspace operations to shared
  project services.
- `claudeAgentIcons.ts` bridges the platform's authenticated media responses to
  Claude's bounded Svg widgets. Its injected fetch adapter converts only canonical
  icon responses to JSON inside the public session service, preserving that
  service's credential and renewal policy. It limits bytes, validates exact
  environment membership and delivery paths, and derives APNG frame-zero stills.
- MCP names need no adapter since devtools 0.3.1 stores them with the saved connection
  and labels discovery rows on request (`enrichNames`); `claudeMcpNames.ts` was removed
  in 0.4.19. Registered project tools (names, definitions, results and the shared
  catalog) come from devtools' project-tool registry (devtools ADR 0004) through the
  `mcp-catalog` and `mcp-tool-call` actions; the hook only registers, asks and renders.

- `claudeDeployments.ts` reads the environment's deployment history, one run and its
  logs through the public session service, projecting only what the pane and the
  `ms_deployment_status` tool draw: identity, states, timings, steps, owned runs and
  error text. Billing and cost fields are never copied. A run that answers 404 is
  described with Command Center's "You can't see this deployment" wording, which
  does not assert whether the record exists.
- `claudePluginUpdate.ts` compares the running plugin version with the published
  marketplace catalog and the copy Claude has installed, and updates it through Claude's
  own engine (`plugin marketplace update`, then `plugin update`). It runs only an
  executable named `claude`: the worker's parent process or `CLAUDE_CODE_EXECPATH`.

- `claudeLocalRepositories.ts` identifies which repository a folder anywhere on disk is
  a checkout of: devtools' `projectContext` reads its origin identity, branch and commit,
  and the platform's Git-context resolution names the registered branch, retrying with
  registered branch names when the checked-out branch is not one. Its injected fetch
  adapter reports only that endpoint's 404 as "no match" inside the public session
  service. It also reports which saved folders still exist.

Hook-side rendering and transient caching live in `manifests/claude/hooks/`.
See [agent icon behavior and current transport limits](../../docs/agent-icons.md).

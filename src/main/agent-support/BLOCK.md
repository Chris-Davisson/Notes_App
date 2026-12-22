# agent-support

> **Process** main and a client-launched stdio helper.

## Purpose

Creates the workspace guide and serves a local MCP connection for the active workspace session. The guide and MCP sharing can be used independently.

## Contract

[Agent IPC](../../contracts/agent-support.ts) controls sharing, reports the active path and saved documents and checks for pending edits. The Node helper and main share the [entry point schemas](tools.ts). Main owns [action schemas and workflows](actions.ts) and validates the tool name, action, arguments, access mode and session independently of the helper.

## Behavior

- Settings creates the root guide from [agent-guide.ts](../../shared/agent-guide.ts) through exclusive `write-path` creation. Copying the guide works without installing it or enabling MCP.
- Sharing starts off. The MCP client starts the separately bundled Node helper over stdio. Each call reads the workspace-specific connection file in app data and sends one bounded JSON request over a local socket or named pipe. A fresh random token authenticates the connection. Client config contains paths only. Other applications running as the same OS user can read this connection file.
- Clients see `notes_discover`, `notes_read` and `notes_write`. Discovery serves a compact catalog, a workflow by topic or one action schema with its current availability. Reads and writes use distinct tools for client approvals. The main process enforces this distinction.
- Read access includes the active path, paginated document lists, saved text and search, link inspection, draft composition, wiki index previews and wiki article previews (`preview_article`). Oversized files return a bounded preview under `textSizeLimitBytes` policy. Outlines use the lazy Markdown parser for heading ranges and the JSON Canvas parser for cards and edges. Chunked reads carry a revision. Wiki items and draft sources must address listed files.
- `build_context_bundle` uses the shared context bundler with saved, listed documents only. It checks paths on disk and limits reads to 512 files and 8 MiB per call. The assembled result must fit the bundle budget and bridge reply limit. It never reads drafts or touches the clipboard.
- The creation grant adds only `create_page`. Edit access also allows new notes, wiki indexes, wiki articles (`create_article`, written by `articleMarkdown` in `src/shared/article`: `layout: article`, header properties, one property per info box fact, lead, sections, See also and Sources with checked relative links and an optional existing image) and canvases, literal replacements and appends, batched Page and Canvas edits and linked Kanban tasks. [Document helpers](documents.ts) preserve unknown spatial fields and check IDs and task anchors.
- New files use exclusive creation. Existing files require the saved revision, and writes guard both hash and modification time. Main checks the session grant and asks the renderer for a clean-editor flag. A timeout blocks the write. Unsaved text never crosses this interface. History and indexes observe saves through `write-path`. Linked tasks go through `operation-stack` for undo. The shell refreshes affected editors and the tree.
- Disabling sharing closes local connections and removes the connection file. Switching workspace, closing the window, reloading, renderer loss or quitting also disconnects clients. An already submitted disk operation can finish in its original workspace.

## Dependencies

access, workspace-scanner, text-index, reference-index, write-path, operation-stack, md-bridge, canvas-format, kanban-format, Zod and the official MCP TypeScript SDK. The SDK is bundled only into the stdio helper.

## Budget rows owned

None.

## Tests

`agent-support.test.ts` checks the guide (including its wiki article example, which must open as an article), discovery, the article input schema, input constraints, outlines, note edits, wiki links, task anchors and spatial edits. `scripts/desktop/agents.mjs` exercises Settings, client configuration, real MCP calls, grants, revisions, draft protection, History, linked task undo and revocation against temporary folders. It also accepts a packaged Mac app path.

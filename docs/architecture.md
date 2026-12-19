# Architecture

## Runtime overview

```text
React + Vite browser application
              |
              | HTTP / JSON
              v
Node.js HTTP server + Hono
  |           |             |
  |           |             +-- scheduler and reminders
  |           +---------------- MCP tool adapter
  +---------------------------- CLI adapter
              |
              v
SQLite database + Markdown files
```

Dayline is a local-first, single-user application. One Node.js process serves
the browser application, exposes the HTTP API, opens SQLite, and starts the
reminder scheduler. The browser is a client of that process, not the process
that owns the data.

## Source boundaries

- `src/web/` contains the React user interface.
- `src/server/api.ts` translates HTTP requests into application operations.
- `src/server/service.ts` contains calendar use cases such as adding events,
  detecting conflicts, importing candidates, and resolving pending items.
- `src/server/store.ts` is the SQLite persistence adapter.
- `src/server/db.ts` opens the database and applies the schema.
- `src/shared/` contains pure logic shared by multiple entry points.
- `src/cli.ts` exposes the application to scripts and agents.
- `src/mcp/stdio.ts` exposes the same application to MCP desktop clients.

The important invariant is that Web, CLI, and MCP do not each implement their
own conflict rules. They all reach the same service layer, so a write has the
same behavior regardless of its entry point.

## Request flow

For a Web request, the flow is:

```text
Browser -> Hono route -> service use case -> store -> SQLite
```

For CLI and MCP, the transport changes but the application operation remains
the same:

```text
CLI or MCP -> service use case -> store -> SQLite
```

## Persistence choices

SQLite is appropriate for the current scope because the application is local,
single-user, and file-oriented. WAL mode allows the Web process and an MCP
stdio process to read and write the same database with short transactions.

Markdown is used for journals and notes so the content remains inspectable and
portable outside Dayline.

## Current boundaries

The current design does not provide accounts, remote synchronization, public
network authentication, or high availability. The process must be running for
browser requests and scheduled notifications to work. These are product scope
boundaries, not hidden guarantees.

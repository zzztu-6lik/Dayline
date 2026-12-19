# Development Guide

## Prerequisites

- Node.js 22.18 or newer
- npm

Install dependencies once from the repository root:

```powershell
npm install
```

## Development mode

```powershell
npm run dev
```

This starts the Node server in development mode. The server embeds Vite in
middleware mode, so changes to React and TypeScript files are reflected while
you work. Use this mode when changing source code. It is not the mode to use
for measuring the final production build.

## Verification mode

Run the checks before committing a change:

```powershell
npm run typecheck
npm test
npm run build
```

These commands check different things. TypeScript checks contracts, Vitest
checks behavior, and Vite checks that the browser application can be bundled.

## Production mode

Build the browser application, then start the server with the built files:

```powershell
npm run build
npm start
```

Production mode does not start Vite or provide hot reload. The Node process
serves `dist/` and the API from one port, normally `http://localhost:5178`.

## Windows launcher

For everyday local use on Windows, run `start.cmd` from the repository root.
It checks the build output, starts production mode in the background, writes
logs to `data/server.log`, and opens the browser.

The launcher is still a user-level startup script. It does not automatically
start after Windows reboots unless it is registered with Task Scheduler.

## Data and configuration

- SQLite database: `data/dayline.db`
- Event notes: `notes/`
- Learning journals: `journal/`
- Local configuration: `.env`

These paths are intentionally ignored by Git. Do not commit API keys, push
URLs, the SQLite database, or personal notes.

## Useful checks

After starting the server, verify the backend independently of the browser:

```powershell
Invoke-RestMethod http://127.0.0.1:5178/api/health
```

The response should contain `"ok": true`.

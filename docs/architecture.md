# Architecture: `harness-control`

## Principles

- **Wrapper, Not a Replacement:** Zero proprietary lockfiles or package stores. All mutations delegate to owning managers (`apm`, `npx skills`, `claude`, `gemini`, `git`) or explicit user-confirmed path operations.
- **Single Core, Multiple Interfaces:** `@harness-control/core` implements discovery, provenance, topology, BPE token telemetry, profiles, notifications, and dry-run action planning. `@harness-control/server` exposes the core over a local HTTP daemon (`127.0.0.1:4318`). Both `@harness-control/cli` (Commander + TermUI) and `apps/web` (Vite + React, also packaged in Tauri v2) consume the same daemon API.
- **K-Layered Monorepo:** Every package separates `shared/` cross-cutting primitives from bounded-context `modules/<context>/` (or `presentation/` in CLI) with inward-only dependencies (`presentation` / `infrastructure` -> `application` -> `domain`) and zero cross-module imports between sibling contexts.
- **Multi-Primitive Domain:** `PrimitiveKind` (`skill | mcp | hook | command | lsp | prompt | agent | rule | plugin`) is a first-class domain axis across discovery, auditing, and token budgets.

## Monorepo Layout

### `packages/core/src/`

- `shared/`:
  - `domain/`: Cross-context types (`harness-id.type.ts`, `package-manager.type.ts`, `scope.type.ts`, `primitive-kind.type.ts`), `domain.exception.ts`, and shared ports (`config.port.ts`, `token-counter.port.ts`, `command-executor.port.ts`).
  - `application/`: CQRS base contracts and shared config query/command handlers.
  - `infrastructure/`: Shared adapters and helpers (`config-store.adapter.ts`, `tiktoken-counter.adapter.ts`, `shell-executor.adapter.ts`, `harness-registry.helper.ts`, `apm-outdated.parser.ts`).
- `modules/<context>/{domain,application,infrastructure}/`:
  - `profiles` — harness profile snapshots and switching.
  - `inventory` — skill/source scanning, provenance, duplicate/drift diagnostics, cleanup planning.
  - `primitives` — hooks, MCPs, commands, agents, rules, plugins discovery and hook health auditing.
  - `apm` — APM manifest/outdated inspection and update orchestration.
  - `telemetry` — BPE token budgets, session transcript scanning, usage metrics.
  - `actions` — manager-delegated dry-run planning and execution (`apm`, `npx skills`, `claude`, `gemini`).
  - `notifications` — notification rules and domain models.
- `index.ts`: Root public barrel re-exporting all public types, services, and functions.

### `packages/server/src/`

- `shared/infrastructure/`: `server-runtime.ts`, `daemon-client.ts`.
- `shared/presentation/`: `error-handler.middleware.ts`, `health.routes.ts`, `system.routes.ts`.
- `modules/<context>/presentation/`: Hono route modules and Zod request schemas for `inventory`, `actions`, `cleanup`, `primitives`, `apm`, `profiles`, `telemetry`, and `notifications`.
- `modules/notifications/infrastructure/`: `notification-engine.adapter.ts` and `macos-notifier.adapter.ts`.
- Composition roots: `app.ts`, `daemon.ts` (`#!/usr/bin/env node`), `client.ts`, `index.ts`.

### `packages/cli/src/`

- `shared/`: `daemon-bridge.ts`, `launch-agent.adapter.ts`, `output.helper.ts`.
- `presentation/cli/commands/`: Modular Commander commands (`daemon`, `skills`, `hooks`, `apm`, `profiles`, `notifications`, `telemetry`, `tui`).
- `presentation/tui/`: `tui-app.tsx`, `components/preview-modal.tsx`, and `views/{overview,skills,tokens,projects,sources,sessions,primitives,daemon,cleanup}.view.tsx`.
- Entrypoints: `bin.ts` (`#!/usr/bin/env node`), `tui.tsx`.

### `apps/web/src/`

- `shared/`: `api/daemon-client.ts`, `contracts/contracts.ts`, `lib/{format,utils,navigation}.ts`, and reusable `components/`.
- `modules/<context>/`: 12 cohesive UI modules (`overview`, `skills`, `primitives`, `apm`, `sessions`, `usage`, `cleanup`, `discover`, `projects`, `sources`, `profiles`, `notifications`) with zero cross-module imports.
- `app/`: Thin shell `App.tsx` (hash routing, global state, modals), wired by `main.tsx` and `styles.css`.

### `apps/desktop/src-tauri/src/`

- `main.rs`: Tauri v2 builder entrypoint, window close-to-tray lifecycle, and module wiring.
- `daemon.rs`: Local daemon health/spawn/kill lifecycle and PATH augmentation.
- `http.rs`: Lightweight HTTP/1.1 client with chunked decoding (`health`, `notifications`, `rescan`, `ack`).
- `launch_agent.rs`: macOS LaunchAgent plist management (`Launch at Login`).
- `notifications.rs`: macOS desktop notification dispatch.
- `tray.rs`: System tray menu, dynamic badge title, status poller, and deep-link navigation (`#/primitives/hook`, `#/outdated`).

## Automated Architecture Boundary Tests

Boundary invariants are enforced in CI and `task test` via Vitest:

- `packages/core/test/unit/architecture-boundaries.test.ts`: Verifies inward-only layer direction, zero Node/framework imports in `domain/` and `application/`, zero cross-module imports between `modules/*`, and file naming conventions.
- `packages/server/test/unit/architecture-boundaries.test.ts`: Verifies layer direction, zero cross-module imports, `@harness-control/core` root-only imports, `daemon.ts` shebang, and public export stability.

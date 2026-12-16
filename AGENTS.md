# AGENTS.md — harness-control

## Overview

Unified AI coding harness visibility, token telemetry, drift/duplicate diagnostics, and manager-delegated skill lifecycle control plane (`packages/core`, `packages/server`, `packages/cli`, `apps/web`, `apps/desktop`).

## Architecture & Boundaries

K-Layered hexagonal monorepo (`domain` -> `application` -> `infrastructure` / `presentation`, zero cross-module imports between sibling contexts):

- `packages/core/src/`:
  - `shared/{domain,application,infrastructure}/`: Cross-context primitives (`harness-id`, `package-manager`, `scope`, `primitive-kind`, `domain.exception`), shared ports (`config`, `token-counter`, `command-executor`), CQRS base types, and shared adapters (`ConfigStore`, `TiktokenCounter`, `ShellExecutor`, `harness-registry`, `apm-outdated.parser`).
  - `modules/{profiles,inventory,primitives,apm,telemetry,actions,notifications}/{domain,application,infrastructure}/`: Bounded-context entities, value objects, ports, CQRS commands/queries/handlers, and concrete adapters.
  - `index.ts`: Single public entrypoint re-exporting core types, services, and functions.
  - Automated boundary enforcement: `packages/core/test/unit/architecture-boundaries.test.ts` (layer direction, zero Node/framework imports in `domain`/`application`, zero cross-module imports, naming conventions).
- `packages/server/src/`: Local HTTP daemon (`127.0.0.1:4318`) using Hono + Zod.
  - `shared/{infrastructure,presentation}/`: `server-runtime.ts`, `daemon-client.ts`, `error-handler.middleware.ts`, `health.routes.ts`, `system.routes.ts`.
  - `modules/{inventory,actions,cleanup,primitives,apm,profiles,telemetry,notifications}/presentation/*.routes.ts` (+ `modules/notifications/infrastructure/` notification engine & macOS notifier adapters).
  - Slim composition roots: `app.ts`, `daemon.ts` (`#!/usr/bin/env node`), `client.ts`, `index.ts`.
  - Automated boundary enforcement: `packages/server/test/unit/architecture-boundaries.test.ts`.
- `packages/cli/src/`: Commander CLI and TermUI (`@termuijs/jsx`) interactive TUI.
  - `shared/`: `daemon-bridge.ts`, `launch-agent.adapter.ts`, `output.helper.ts`.
  - `presentation/cli/commands/`: Command modules (`daemon`, `skills`, `hooks`, `apm`, `profiles`, `notifications`, `telemetry`, `tui`).
  - `presentation/tui/`: `tui-app.tsx`, `components/preview-modal.tsx`, `views/{overview,skills,tokens,projects,sources,sessions,primitives,daemon,cleanup}.view.tsx`.
  - Slim entrypoints: `bin.ts` (`#!/usr/bin/env node`), `tui.tsx`.
- `apps/web/src/`: React + Vite dashboard UI styled with `kanon-ui` tokens.
  - `shared/{api,contracts,lib,components}/`: Daemon HTTP client, shared UI types, format/navigation helpers, reusable UI components.
  - `modules/{overview,skills,primitives,apm,sessions,usage,cleanup,discover,projects,sources,profiles,notifications}/`: 12 cohesive bounded-context UI modules with zero cross-module imports.
  - `app/`: Thin shell (`App.tsx`), hash routing, global state & modals (`main.tsx`, `styles.css`).
- `apps/desktop/src-tauri/src/`: Modular Tauri v2 Rust backend (`main.rs`, `daemon.rs`, `http.rs`, `launch_agent.rs`, `notifications.rs`, `tray.rs`) bundling `apps/web/dist`.

## Non-Negotiable Rules

- **Manager-only remove & upgrade**: Always delegate `remove` and `upgrade` to package manager CLIs (`apm`, `npx skills`, `claude plugin`, `gemini extensions`). Never delete skill directories with `rm` or run `git pull` directly.
- **No `atime` usage tracking**: Filesystem `atime` is polluted by scans. Activation tracking reads `.jsonl` session transcripts (`~/.claude*/projects`, `~/.codex/sessions`, `~/.gemini/antigravity/brain`).
- **Strict K-Layered boundaries**: No framework or Node I/O imports in `domain/` or `application/`, no cross-module imports between sibling `modules/<context>/`, and downstream packages import `@harness-control/core` from its root entrypoint only.
- **Toolchain**: Use `pnpm`, Vite+ (`vp`), and `go-task` (`Taskfile.yml`).

## Verification Commands

```bash
task build          # Build core, server, cli, web
task check          # vp check (oxfmt + oxlint) + pnpm -r typecheck
task test           # vp test run (unit + integration + architecture boundary tests)
task check:desktop  # cargo check on Tauri v2 desktop app
```

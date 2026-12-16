# CLI & TUI Reference

`harness-control` communicates with the local background daemon (`127.0.0.1:4318`) and auto-starts it when needed.

## Global Command

```bash
harness-control [command] [options]
```

## Commands

### Inventory, Telemetry & Primitives

| Command      | Description                                                                | Key Options                                                                                                                          |
| ------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `tui`        | Launch interactive 9-module TermUI dashboard (default when no args)        | —                                                                                                                                    |
| `list`       | List discovered skills with manager, profile, tokens, drift, broken status | `--harness <id>`, `--profile <name>`, `--author <name>`, `--broken`, `--drift`, `--updates`, `--sort <field>`, `--refresh`, `--json` |
| `tokens`     | Show global & project token usage breakdown by harness and source          | `--json`                                                                                                                             |
| `sources`    | Show catalog sources, deprecated skills, and available updates             | `--source <name>`, `--json`                                                                                                          |
| `primitives` | List non-skill primitives (MCP servers, hooks, commands, LSPs, prompts)    | `--kind <mcp\|hook\|command\|lsp\|prompt>`, `--harness <id>`, `--drift`, `--json`                                                    |
| `sessions`   | List recent AI harness transcripts or inspect one by path                  | `--harness <id>`, `--limit <n>`, `--detail <transcriptPath>`, `--json`                                                               |
| `usage`      | Show token consumption and estimated cost across harnesses and models      | `--json`                                                                                                                             |

### Hooks, APM, Profiles & Notifications

| Command                                  | Description                                                                   | Key Options                                                                                           |
| ---------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `hooks`                                  | Audit cross-harness hooks with toolGroup, profile, and broken-target status   | `--harness <id>`, `--profile <name>`, `--tool <group>`, `--broken`, `--unused`, `--refresh`, `--json` |
| `hooks remove <id>`                      | Preview and execute safe removal/disable of a hook (dry-run by default)       | `--disable`, `-y, --yes`                                                                              |
| `apm`                                    | Inspect user-level and recursive project `apm.yml`/`yaml` manifests & deps    | `--outdated`, `--scope <user\|project>`, `--refresh`, `--json`                                        |
| `profiles [list]`                        | List discovered and custom harness profiles                                   | `--json`                                                                                              |
| `profiles add <harnessId> <name> <path>` | Register a custom harness profile directory                                   | —                                                                                                     |
| `profiles remove <harnessId> <name>`     | Remove a custom harness profile configuration                                 | —                                                                                                     |
| `outdated`                               | Inspect outdated skills, outdated APM deps, broken hooks, and broken symlinks | `--refresh`, `--ack`, `--json`                                                                        |
| `notifications`                          | List or acknowledge outdated skill, APM, and broken hook notifications        | `--refresh`, `--ack`, `--id <notificationId>`, `--json`                                               |

### Lifecycle Actions & Cleanup

| Command                         | Description                                                                        | Key Options                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `cleanup`                       | Analyze duplicates, drift, unused, untracked, broken, and outdated skills          | `--only <categories>`, `-y, --yes`                          |
| `upgrade [skillId]`             | Preview and execute manager-CLI upgrades (`apm`, `npx-skills`, `claude`, `gemini`) | `--all`, `--author <name>`, `--profile <name>`, `-y, --yes` |
| `remove <skillId>`              | Preview and execute manager-CLI removal (dry-run by default)                       | `--profile <name>`, `-y, --yes`                             |
| `migrate-apm <skillIds...>`     | Migrate skills to declarative APM (`apm.yml`)                                      | `--cleanup`, `-y, --yes`                                    |
| `repair-link <broken> <target>` | Re-point a dangling symlink to a valid target directory                            | `-y, --yes`                                                 |

### Daemon & macOS LaunchAgent

| Command            | Description                                                                                         | Key Options                             |
| ------------------ | --------------------------------------------------------------------------------------------------- | --------------------------------------- |
| `daemon start`     | Start the background daemon if not already running                                                  | `-f, --foreground`, `-p, --port <port>` |
| `daemon stop`      | Gracefully stop the background daemon (`SIGTERM`)                                                   | —                                       |
| `daemon kill`      | Force-kill the background daemon (`SIGKILL`)                                                        | —                                       |
| `daemon restart`   | Restart the background daemon                                                                       | —                                       |
| `daemon status`    | Check background daemon and macOS LaunchAgent status                                                | `--json`                                |
| `daemon install`   | Install & load `~/Library/LaunchAgents/dev.harness-control.daemon.plist` (`KeepAlive`, `RunAtLoad`) | —                                       |
| `daemon uninstall` | Unload and remove the macOS LaunchAgent plist and stop the daemon                                   | —                                       |
| `daemon logs`      | Tail `~/Library/Logs/harness-control/daemon.log` and `daemon.err.log`                               | `-n, --lines <n>`, `-f, --follow`       |
| `serve`            | Run the Core HTTP Daemon in the foreground                                                          | `-p, --port <port>`                     |

## Examples

### Audit broken hooks & preview safe removal

```bash
harness-control hooks --broken
harness-control hooks remove <hookId>
harness-control hooks remove <hookId> -y
```

### Inspect APM manifests & outdated dependencies

```bash
harness-control apm --outdated
harness-control apm --scope project --json
```

### Manage multi-profile harness directories

```bash
harness-control profiles list
harness-control profiles add claude konfio ~/.claude-konfio
harness-control profiles remove claude konfio
```

### Check & acknowledge outdated notifications

```bash
harness-control outdated
harness-control notifications --ack
```

### Install background LaunchAgent & tail logs

```bash
harness-control daemon install
harness-control daemon status
harness-control daemon logs -n 100 -f
```

### Dry-run & execute skill cleanup

```bash
harness-control cleanup --only duplicates,unused
harness-control cleanup --only duplicates -y
harness-control upgrade --author jankrloz -y
```

## Interactive TUI Modules (9 Modules)

| Key | Module       | Group        | Purpose                                                                                  |
| --- | ------------ | ------------ | ---------------------------------------------------------------------------------------- |
| `1` | `Overview`   | `MONITOR`    | Skill/token KPIs, top harnesses & sources, daemon/profile/APM/alert health summary       |
| `2` | `Sessions`   | `MONITOR`    | Transcript list across harnesses; `Enter` inspects prompt count, tokens, cost & messages |
| `3` | `Tokens`     | `MONITOR`    | Description & full `SKILL.md` token breakdown by harness and source                      |
| `4` | `Skills`     | `PRIMITIVES` | Multi-profile skill inventory, inspector, `[x]` remove, `[U]` upgrade, `[m]` migrate APM |
| `5` | `Primitives` | `PRIMITIVES` | `MCP`, `HOOK`, `COMMAND`, `LSP`, `PROMPT`, `APM`; individual hook audit & `[x]` cleanup  |
| `6` | `Cleanup`    | `MAINTAIN`   | Interactive cleanup queue for duplicates, drift, unused, untracked, broken, and outdated |
| `7` | `Projects`   | `MAINTAIN`   | Cross-project skill aggregation and drift state                                          |
| `8` | `Sources`    | `MAINTAIN`   | Source catalog lifecycle alongside user & project APM manifests                          |
| `9` | `Daemon`     | `MAINTAIN`   | Daemon PID/uptime, background scheduler, alerts, macOS LaunchAgent status, and profiles  |

## Interactive TUI Shortcuts

- `1`–`9` / `Tab` / `←` / `→`: Switch modules
- `j` / `k` or `↑` / `↓`: Navigate rows (Skills, Sessions, Primitives/Hooks, Cleanup)
- `Enter`: Open Skill action menu (`Skills`) or inspect transcript (`Sessions`)
- `Esc`: Close Skill action menu or exit session detail view
- `p` (`Primitives`): Cycle primitive kinds (`MCP` → `HOOK` → `COMMAND` → `LSP` → `PROMPT` → `APM`)
- `x` (`Primitives -> HOOK`): Preview and confirm safe cleanup for the selected hook
- `b` / `d` / `u` / `c` (`Skills`): Toggle filter (`broken`, `drift`, `updates`, `all`)
- `s` (`Skills` / general): Cycle sort (`name`, `desc`, `full`, `projects`)
- `Space` / `a` / `s` (`Cleanup`): Toggle queue item, cycle action (`remove`, `migrate-to-apm`, `upgrade`, `skip`), cycle scope (`all`, `global`, `project`)
- `x` (`Skills` / `Cleanup`): Preview & confirm action / cleanup queue
- `N`: Acknowledge all unread outdated/health notifications
- `r`: Trigger a fresh daemon rescan
- `q` / `Ctrl+C`: Quit

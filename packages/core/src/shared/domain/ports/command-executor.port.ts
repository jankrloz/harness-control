import type {
  CommandExecutionRecord,
  PlannedCommand,
  PlannedPathChange,
} from "../types/command.type.js";

export interface CommandExecutorPort {
  executeCommand(cmd: PlannedCommand): Promise<CommandExecutionRecord>;
  applyPathChange(change: PlannedPathChange): Promise<void>;
}

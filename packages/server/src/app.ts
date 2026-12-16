import { Hono } from "hono";
import { registerActionsRoutes } from "./modules/actions/presentation/actions.routes.js";
import { registerApmRoutes } from "./modules/apm/presentation/apm.routes.js";
import { registerCleanupRoutes } from "./modules/cleanup/presentation/cleanup.routes.js";
import { registerInventoryRoutes } from "./modules/inventory/presentation/inventory.routes.js";
import { sendMacOsNotification } from "./modules/notifications/infrastructure/macos-notifier.adapter.js";
import { NotificationEngine } from "./modules/notifications/infrastructure/notification-engine.adapter.js";
import { registerNotificationsRoutes } from "./modules/notifications/presentation/notifications.routes.js";
import { registerPrimitivesRoutes } from "./modules/primitives/presentation/primitives.routes.js";
import { registerProfilesRoutes } from "./modules/profiles/presentation/profiles.routes.js";
import { registerTelemetryRoutes } from "./modules/telemetry/presentation/telemetry.routes.js";
import {
  createRuntimeContext,
  DEFAULT_SCAN_INTERVAL_MS,
  SERVER_VERSION,
  type ApmScannerPort,
  type ServerDeps,
  type ServerPrimitivesScanOptions,
  type ServerRuntime,
  type ServerSessionsScanOptions,
  type ServerUsageScanOptions,
} from "./shared/infrastructure/server-runtime.js";
import { registerErrorHandler } from "./shared/presentation/error-handler.middleware.js";
import { registerHealthRoutes } from "./shared/presentation/health.routes.js";
import { registerSystemRoutes } from "./shared/presentation/system.routes.js";

export {
  DEFAULT_SCAN_INTERVAL_MS,
  SERVER_VERSION,
  type ApmScannerPort,
  type ServerDeps,
  type ServerPrimitivesScanOptions,
  type ServerRuntime,
  type ServerSessionsScanOptions,
  type ServerUsageScanOptions,
};

export function createServerRuntime(deps: ServerDeps = {}): ServerRuntime {
  const app = new Hono();
  registerErrorHandler(app);

  const ctx = createRuntimeContext(deps, {
    notificationEngine: new NotificationEngine(),
    defaultDesktopNotifier: sendMacOsNotification,
  });

  registerHealthRoutes(app, ctx);
  registerSystemRoutes(app, ctx);
  registerInventoryRoutes(app, ctx);
  registerActionsRoutes(app, ctx);
  registerCleanupRoutes(app, ctx);
  registerPrimitivesRoutes(app, ctx);
  registerApmRoutes(app, ctx);
  registerProfilesRoutes(app, ctx);
  registerTelemetryRoutes(app, ctx);
  registerNotificationsRoutes(app, ctx);

  return {
    app,
    startScheduler: ctx.startScheduler,
    stopScheduler: ctx.stopScheduler,
    rescan: ctx.rescan,
  };
}

export function createServerApp(deps: ServerDeps = {}): Hono {
  const runtime = createServerRuntime(deps);
  if (deps.enableScheduler) {
    runtime.startScheduler();
  }
  return runtime.app;
}

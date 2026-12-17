import { ConfigError, dataDir, loadConfig, runtimeDir } from "./config/config.js";
import { startDaemon } from "./daemon.js";
import { ActivityStore } from "./storage/db.js";

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);

try {
  const config = loadConfig();
  if (!config.general.enabled) {
    log("monitoramento desligado na configuração (general.enabled = false)");
  } else {
    const stop = await startDaemon({
      config,
      store: ActivityStore.openDefault(dataDir()),
      runtime: runtimeDir(),
      signature: process.env.HYPRLAND_INSTANCE_SIGNATURE,
      waylandDisplay: process.env.WAYLAND_DISPLAY,
      dataDir: dataDir(),
      log,
    });
    log("monitoramento ligado (Ctrl+C para parar)");
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, stop);
  }
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : (error as Error).message);
  process.exitCode = 1;
}

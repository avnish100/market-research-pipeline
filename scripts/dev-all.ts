/**
 * Starts the website and the background worker together:  npm run dev:all
 * Each runs through the shell, which is what lets `npm` resolve on Windows (spawning npm.cmd directly fails with EINVAL).
 * When either process exits, the other is stopped and this script exits with the first one's code.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";

const isWindows = process.platform === "win32";
const children: ChildProcess[] = [];
let stopping = false;

/** Stops a child and everything it started (the shell, npm and node). */
function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.pid === undefined) return;
  if (isWindows) spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  else try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
}

function start(command: string) {
  // On POSIX each child leads its own process group, so stop() can end the whole group.
  const child = spawn(command, { stdio: "inherit", shell: true, detached: !isWindows });
  child.on("exit", code => {
    if (stopping) return;
    stopping = true;
    for (const other of children) if (other !== child) stop(other);
    process.exit(code ?? 1);
  });
  children.push(child);
}

start("npm run dev");
start("npm run worker");

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => {
  stopping = true;
  for (const child of children) stop(child);
  process.exit(0);
});

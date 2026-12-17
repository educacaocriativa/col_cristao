// Roda o Next sem herdar __NEXT_PRIVATE_STANDALONE_CONFIG (variável interna que,
// se vier de outro processo, faz o Next usar uma configuração antiga).
// Substitui o `unset ...;` dos scripts, que só funcionava no Linux/macOS.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

delete process.env.__NEXT_PRIVATE_STANDALONE_CONFIG;

const nextBin = createRequire(import.meta.url).resolve("next/dist/bin/next");
const child = spawn(process.execPath, [nextBin, ...process.argv.slice(2)], { stdio: "inherit" });
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});

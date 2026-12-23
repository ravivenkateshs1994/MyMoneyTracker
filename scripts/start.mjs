import { spawn } from "node:child_process";

const build = spawn("node", ["scripts/build.mjs"], { stdio: "inherit", shell: true });
build.on("exit", (code) => {
  if (code !== 0) process.exit(code ?? 1);
  const server = spawn("npx", ["tsx", "server/index.ts"], { stdio: "inherit", shell: true });
  server.on("exit", (serverCode) => process.exit(serverCode ?? 0));
});

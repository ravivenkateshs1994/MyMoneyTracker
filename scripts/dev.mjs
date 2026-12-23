import { spawn } from "node:child_process";

const children = [];

function run(command, args) {
  const child = spawn(command, args, { stdio: "inherit", shell: true });
  children.push(child);
  child.on("exit", (code) => {
    if (code && code !== 0) process.exitCode = code;
  });
  return child;
}

run("npx", ["tsx", "watch", "server/index.ts"]);
run("node", ["scripts/build.mjs", "--watch"]);

function shutdown() {
  for (const child of children) child.kill();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

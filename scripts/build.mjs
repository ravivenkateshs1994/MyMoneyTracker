// esbuild-only frontend build (replaces Vite).
// - Production: node scripts/build.mjs        -> dist/ (static JS/CSS + index.html + assets/)
// - Watch/dev:  node scripts/build.mjs --watch -> rebuilds dist/ on change; the Node API
//   server (server/index.ts on 8787) serves dist/ and /api together, so no dev proxy is needed.
import * as esbuild from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const watch = process.argv.includes("--watch");
const root = process.cwd();
const dist = join(root, "dist");
const assetsOut = join(dist, "assets");

// Clean output, copy public assets (manifest, icons) and transform index.html.
rmSync(dist, { recursive: true, force: true });
mkdirSync(assetsOut, { recursive: true });
const publicDir = join(root, "assets");
if (existsSync(publicDir)) cpSync(publicDir, dist, { recursive: true });

const html = readFileSync(join(root, "web", "index.html"), "utf8")
  .replace('src="/main.tsx"', 'src="/assets/index.js"')
  .replace("</head>", '    <link rel="stylesheet" href="/assets/index.css" />\n  </head>');
writeFileSync(join(dist, "index.html"), html);

const options = {
  entryPoints: [join(root, "web", "main.tsx")],
  bundle: true,
  outdir: assetsOut,
  entryNames: "index",
  platform: "browser",
  target: ["es2022"],
  format: "esm",
  jsx: "automatic",
  minify: !watch,
  sourcemap: watch,
  define: {
    "process.env.NODE_ENV": watch ? '"development"' : '"production"',
  },
  logLevel: "info",
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log("esbuild watching web/ — open http://127.0.0.1:8787 (the Node server serves dist/ + /api). Refresh the browser after edits.");
} else {
  await esbuild.build(options);
}

/**
 * Build TaskList (task-list-projector) into the Obsidian plugins folder.
 * Usage: node build.js                         (defaults to E:/OObsidian/.obsidian/plugins/task-list-projector)
 *        TASKLIST_OUT=<dir> node build.js
 */
const fs = require("fs");
const path = require("path");

function loadEsbuild() {
  const candidates = [
    "esbuild",
    "C:/Users/86159/.workbuddy/binaries/node/workspace/node_modules/esbuild",
    process.env.ESBUILD_PATH,
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      return require(c);
    } catch (_e) {
      /* try next */
    }
  }
  console.error("ERROR: esbuild not found. Set ESBUILD_PATH to an esbuild install.");
  process.exit(1);
}

const esbuild = loadEsbuild();
const SRC = __dirname;
const OUT = process.env.TASKLIST_OUT || "E:/OObsidian/.obsidian/plugins/task-list-projector";
fs.mkdirSync(OUT, { recursive: true });

esbuild.buildSync({
  // absWorkingDir keeps module-path comments relative to the source folder,
  // so a build from a synced copy elsewhere reproduces the same output.
  absWorkingDir: SRC,
  entryPoints: [path.join(SRC, "main.ts")],
  outfile: path.join(OUT, "main.js"),
  bundle: true,
  platform: "browser",
  format: "cjs",
  target: "es2018",
  charset: "utf8", // keep Chinese literals readable (default ascii escapes them)
  external: ["obsidian"],
  legalComments: "none",
});

// versions.json is what Obsidian reads to map a plugin version to the minimum
// app version; forgetting it was a real miss in the first 0.0.1 build.
for (const f of ["manifest.json", "styles.css", "versions.json"]) {
  fs.copyFileSync(path.join(SRC, f), path.join(OUT, f));
}

// A bundle that does not even parse cannot be caught by any later test.
require("child_process").execFileSync(process.execPath, ["--check", path.join(OUT, "main.js")], { stdio: "pipe" });

const manifest = JSON.parse(fs.readFileSync(path.join(OUT, "manifest.json"), "utf8"));
const versions = JSON.parse(fs.readFileSync(path.join(OUT, "versions.json"), "utf8"));
if (!versions[manifest.version]) {
  console.error("ERROR: versions.json has no entry for manifest version " + manifest.version + " (run: node bump.js)");
  process.exit(1);
}

// CommonJS bundle of the pure core for the Node-side regression tests
esbuild.buildSync({
  absWorkingDir: SRC,
  entryPoints: [path.join(SRC, "core.ts")],
  outfile: path.join(SRC, ".core-test-bundle.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "es2018",
  charset: "utf8",
});

// Pure model / mirror bundles for the Node-side regression tests.
for (const [entry, outfile] of [
  ["model.ts", ".model-test-bundle.cjs"],
  ["mirror.ts", ".mirror-test-bundle.cjs"],
]) {
  esbuild.buildSync({
    absWorkingDir: SRC,
    entryPoints: [path.join(SRC, entry)],
    outfile: path.join(SRC, outfile),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "es2018",
    charset: "utf8",
  });
}

const size = fs.statSync(path.join(OUT, "main.js")).size;
console.log("BUILD OK -> " + OUT);
console.log("  main.js                   : " + size + " bytes (node --check ok)");
console.log("  manifest.json / styles.css / versions.json: copied (version " + manifest.version + ")");
console.log("  core test bundle          : .core-test-bundle.cjs");

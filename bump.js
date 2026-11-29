/**
 * Version bump for TaskList: +0.0.1 per release, every level decimal
 * (0.0.8 -> 0.0.9 -> 0.1.0 ... 0.9.9 -> 1.0.0).
 *
 *   node bump.js          dry run: only prints the next version
 *   node bump.js --run    writes manifest.json, versions.json, CHANGELOG.md
 */
const fs = require("fs");
const path = require("path");

function next(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version || "").trim());
  if (!m) throw new Error("bad version: " + version);
  const p = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (p.some((n) => n > 9)) throw new Error("version level above 9: " + version);
  p[2] += 1;
  if (p[2] > 9) { p[2] = 0; p[1] += 1; }
  if (p[1] > 9) { p[1] = 0; p[0] += 1; }
  if (p[0] > 9) throw new Error("version level above 9: " + version);
  return p.join(".");
}

const SRC = __dirname;
const run = process.argv.includes("--run");
const manifestPath = path.join(SRC, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const v = next(manifest.version);
console.log("current: " + manifest.version + "  ->  next: " + v + (run ? "" : "   (dry run; add --run to write)"));
if (!run) process.exit(0);

manifest.version = v;
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

const versionsPath = path.join(SRC, "versions.json");
let versions = {};
try { versions = JSON.parse(fs.readFileSync(versionsPath, "utf8")); } catch (_e) { versions = {}; }
versions[v] = manifest.minAppVersion;
fs.writeFileSync(versionsPath, JSON.stringify(versions, null, 2) + "\n", "utf8");

const logPath = path.join(SRC, "CHANGELOG.md");
let log = "";
try { log = fs.readFileSync(logPath, "utf8"); } catch (_e) { log = "# Changelog\n"; }
const eol = log.indexOf("\r\n") >= 0 ? "\r\n" : "\n";
if (!/^## /m.test(log)) log = log.replace(/\s*$/, "") + eol + eol;
log = log.replace(/\s*$/, "") + eol + eol + "## " + v + eol + "- (to be filled)" + eol;
fs.writeFileSync(logPath, log, "utf8");
console.log("wrote manifest.json, versions.json, CHANGELOG.md -> " + v);

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { minify } from "html-minifier-terser";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const stage = path.join(dist, "basket");
const archive = path.join(dist, "basket.tar.gz");

const include = [
  "README.md",
  "package.json",
  "package-lock.json",
  "server.js",
  "auth",
  "board",
  "db",
  "games",
  "http",
  "limit",
  "log",
  "marks",
  "players",
  "static",
  "teams",
  "tz",
  "validate",
  "venues",
  "weekdays",
];

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

for (const name of include) {
  fs.cpSync(path.join(root, name), path.join(stage, name), {
    recursive: true,
    filter: (source) => !source.includes(`${path.sep}data${path.sep}`) && !source.endsWith(".db"),
  });
}

const page = path.join(stage, "static", "index.html");
const raw = fs.readFileSync(page, "utf8");
const minified = await minify(raw, {
  collapseBooleanAttributes: true,
  collapseWhitespace: true,
  conservativeCollapse: true,
  minifyCSS: true,
  minifyJS: true,
  removeComments: true,
  removeRedundantAttributes: true,
  removeScriptTypeAttributes: true,
  removeStyleLinkTypeAttributes: true,
});
fs.writeFileSync(page, minified);

execFileSync("tar", ["-czf", archive, "-C", dist, "basket"], { stdio: "inherit" });

const before = Buffer.byteLength(raw);
const after = Buffer.byteLength(minified);
const bytes = fs.statSync(archive).size;
console.log(`Страница: ${before} → ${after} байт`);
console.log(`Сборка: ${archive} (${bytes} байт)`);

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function boot(env) {
  return spawnSync(process.execPath, [
    "--disable-warning=ExperimentalWarning",
    "--input-type=module",
    "-e",
    "await import('./auth/index.js')",
  ], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, BASKET_SECRET: "boot-secret", BASKET_NO_LISTEN: "1", ...env },
  });
}

test("без паролей процесс не стартует", () => {
  const result = boot({
    BASKET_WORD: "",
    BASKET_ADMIN_PASSWORD: "админ",
    BASKET_DB: path.join(os.tmpdir(), "basket-boot-missing.db"),
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /BASKET_WORD/);
});

test("одинаковые пароли не стартуют", () => {
  const result = boot({
    BASKET_WORD: "одинаково",
    BASKET_ADMIN_PASSWORD: "одинаково",
    BASKET_DB: path.join(os.tmpdir(), "basket-boot-same.db"),
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /должны различаться/);
});

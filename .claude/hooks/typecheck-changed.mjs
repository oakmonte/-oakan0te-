#!/usr/bin/env node
// Stop hook: run `tsc --noEmit`, but only when TypeScript actually changed.
//
// Why not PostToolUse: a full typecheck on this repo takes ~56s. Running it
// after every edit would add minutes per turn and would fire on intermediate
// states of a multi-file change, which are legitimately broken mid-refactor.
//
// Also skipped when the TypeScript changes are exactly the ones the last
// passing run already checked (a question-and-answer turn while edits sit
// uncommitted). The fingerprint of that run is kept inside .git, per worktree,
// so it's never committed. Saves a minute and ~200 MB of RAM per such turn.
//
// Configured with asyncRewake, so the turn ends immediately and this runs in
// the background. Exit 2 wakes the model with the errors; exit 0 is silent.

import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const cwd = process.env.CLAUDE_PROJECT_DIR || process.cwd();
const run = (cmd) => execSync(cmd, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

let changed = "";
try {
  // --porcelain covers modified AND untracked, so a brand-new route counts.
  changed = run(`git status --porcelain -- "*.ts" "*.tsx"`).trim();
} catch {
  process.exit(0); // not a git repo, or git unavailable: nothing to gate on
}

if (!changed) process.exit(0);

// What tsc would see: HEAD, every tracked change, and each untracked file.
let stampFile = null;
let fingerprint = null;
try {
  const hash = createHash("sha256");
  hash.update(run("git rev-parse HEAD"));
  hash.update(run(`git diff HEAD -- "*.ts" "*.tsx"`));
  const untracked = run(`git ls-files --others --exclude-standard -- "*.ts" "*.tsx"`)
    .split("\n")
    .filter(Boolean)
    .sort();
  for (const file of untracked) {
    hash.update(file);
    const path = join(cwd, file);
    if (existsSync(path)) hash.update(readFileSync(path));
  }
  fingerprint = hash.digest("hex");
  stampFile = resolve(cwd, run("git rev-parse --git-path oak-typecheck-passed").trim());
  if (existsSync(stampFile) && readFileSync(stampFile, "utf8").trim() === fingerprint) {
    process.exit(0); // same changes as the last passing run
  }
} catch {
  // Fingerprinting is only an optimisation: on any trouble, just typecheck.
  fingerprint = null;
}

try {
  execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "--noEmit"], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
} catch (err) {
  const output = `${err.stdout ?? ""}${err.stderr ?? ""}`.trim();
  if (!output) process.exit(0);
  const lines = output.split("\n");
  const shown = lines.slice(0, 20).join("\n");
  process.stdout.write(
    `bun run typecheck is failing after these changes:\n\n${shown}` +
      (lines.length > 20 ? `\n…and ${lines.length - 20} more lines.` : "") +
      `\n\nFix these before considering the work done.`,
  );
  process.exit(2);
}

if (stampFile && fingerprint) {
  try {
    writeFileSync(stampFile, fingerprint);
  } catch {
    /* next turn just checks again */
  }
}
process.exit(0);

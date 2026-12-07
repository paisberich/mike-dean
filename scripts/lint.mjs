#!/usr/bin/env node
/**
 * Dependency-free linter.
 *
 * Why not ESLint: this project deliberately has zero runtime and dev
 * dependencies, so a small, auditable checker covers the rules that matter
 * here: syntax, no console outside the logger, no environment reads outside
 * config, no shell/eval, no hard-coded tokens, no skipped tests.
 */
import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const ROOT = process.cwd();
const TARGETS = ['src', 'scripts', 'test'];

const CONSOLE_ALLOWED = new Set(['src/logger.js']);
const FETCH_ALLOWED = new Set(['src/travis/client.js', 'src/discord/webhook.js']);

/** @param {string} dir @returns {Promise<string[]>} */
async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  /** @type {string[]} */
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      files.push(...await walk(path));
    } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.mjs'))) {
      files.push(path);
    }
  }
  return files;
}

/** @type {string[]} */
const findings = [];
let scanned = 0;

for (const target of TARGETS) {
  /** @type {string[]} */
  let files;
  try {
    files = await walk(join(ROOT, target));
  } catch {
    findings.push(`${target}: directory missing`);
    continue;
  }

  for (const file of files) {
    const rel = relative(ROOT, file).split(sep).join('/');
    const source = await readFile(file, 'utf8');
    scanned += 1;

    try {
      await execFileAsync(process.execPath, ['--check', file]);
    } catch (error) {
      const detail = String(error.stderr ?? error.message ?? '').trim().split('\n')[0];
      findings.push(`${rel}: syntax error: ${detail}`);
      continue;
    }

    if (!source.endsWith('\n')) findings.push(`${rel}: missing trailing newline`);

    const lines = source.split('\n');
    lines.forEach((line, index) => {
      const where = `${rel}:${index + 1}`;
      if (/\s+$/.test(line)) findings.push(`${where}: trailing whitespace`);
      if (/\bconsole\.(log|info|warn|error|debug)\b/.test(line) && !CONSOLE_ALLOWED.has(rel)) {
        findings.push(`${where}: use the logger instead of console`);
      }
      if (rel !== 'scripts/lint.mjs' && /\b(TODO|FIXME|XXX)\b/.test(line)) {
        findings.push(`${where}: unresolved marker`);
      }
      if (/\beval\s*\(/.test(line) || /\bnew Function\s*\(/.test(line)) {
        findings.push(`${where}: dynamic code execution`);
      }
      if (/\bchild_process\b/.test(line) && rel.startsWith('src/')) {
        findings.push(`${where}: the bot must not spawn processes`);
      }
      if (/\bfetch\s*\(/.test(line) && rel.startsWith('src/') && !FETCH_ALLOWED.has(rel)) {
        findings.push(`${where}: use the injected fetch from the client or webhook module`);
      }
      if (rel.startsWith('test/') && /\.only\s*\(/.test(line)) {
        findings.push(`${where}: focused test left in the suite`);
      }
      if (/\bDISCORD_BOT_TOKEN\s*=\s*[A-Za-z0-9_-]{20,}/.test(line)) {
        findings.push(`${where}: hard-coded token`);
      }
    });

    if (rel.startsWith('src/') && rel !== 'src/config.js' && rel !== 'src/server.js' && /\bprocess\.env\b/.test(source)) {
      findings.push(`${rel}: read process.env only in src/config.js`);
    }
    if (/\bfrom ['"](crypto|fs|http|https|path|url|util|events|stream|assert|test|os|buffer|timers|child_process|net)['"]/.test(source)) {
      findings.push(`${rel}: import node builtins with the node: prefix`);
    }
  }
}

if (findings.length > 0) {
  process.stderr.write(`lint: ${findings.length} problem(s)\n`);
  for (const finding of findings) process.stderr.write(`  ${finding}\n`);
  process.exit(1);
}

process.stdout.write(`lint: ${scanned} files checked, no problems\n`);

#!/usr/bin/env node
/**
 * shntr Versioning & Release Script
 *
 * Usage:
 *   npm run release -- <patch|minor|major|X.Y.Z> [--dry-run] [--skip-checks]
 *   npm run release:patch
 *   npm run release:minor
 *   npm run release:major
 *
 * Keeps package.json, package-lock.json, src/version.ts, and CHANGELOG.md in sync,
 * runs tests + typecheck, creates a release commit, and creates an annotated Git tag (vX.Y.Z).
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function run(cmd, args, opts = {}) {
  const out = execFileSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: opts.stdio || ['ignore', 'pipe', 'pipe'],
  });
  return (out || '').trim();
}

function parseSemver(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function computeNextVersion(current, arg) {
  const parsed = parseSemver(current);
  if (!parsed) throw new Error(`Current package.json version "${current}" is not valid SemVer.`);
  const [major, minor, patch] = parsed;
  if (arg === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (arg === 'minor') return `${major}.${minor + 1}.0`;
  if (arg === 'major') return `${major + 1}.0.0`;
  if (parseSemver(arg)) return arg;
  throw new Error(`Invalid version target "${arg}". Expected patch, minor, major, or X.Y.Z.`);
}

function getLatestTag() {
  try {
    return run('git', ['describe', '--tags', '--abbrev=0', '--match', 'v*']);
  } catch {
    return null;
  }
}

function buildChangelogSection(nextVersion, lastTag) {
  const date = new Date().toISOString().slice(0, 10);
  const range = lastTag ? `${lastTag}..HEAD` : 'HEAD';
  let rawLog = '';
  try {
    rawLog = run('git', ['log', range, '--pretty=format:%h|%s']);
  } catch {
    rawLog = '';
  }

  const groups = { feat: [], fix: [], perf: [], refactor: [], other: [] };
  for (const line of rawLog.split('\n').filter(Boolean)) {
    const [sha, ...rest] = line.split('|');
    const subject = rest.join('|').trim();
    if (!subject || subject.startsWith('chore(release):')) continue;
    if (/^feat(\(.+\))?:/.test(subject)) groups.feat.push(`- ${subject} (${sha})`);
    else if (/^fix(\(.+\))?:/.test(subject)) groups.fix.push(`- ${subject} (${sha})`);
    else if (/^perf(\(.+\))?:/.test(subject)) groups.perf.push(`- ${subject} (${sha})`);
    else if (/^refactor(\(.+\))?:/.test(subject)) groups.refactor.push(`- ${subject} (${sha})`);
    else groups.other.push(`- ${subject} (${sha})`);
  }

  const lines = [`## [v${nextVersion}] - ${date}`, ''];
  if (groups.feat.length) lines.push('### Features', ...groups.feat, '');
  if (groups.fix.length) lines.push('### Fixes', ...groups.fix, '');
  if (groups.perf.length) lines.push('### Performance', ...groups.perf, '');
  if (groups.refactor.length) lines.push('### Refactors', ...groups.refactor, '');
  if (groups.other.length) lines.push('### Other Changes', ...groups.other, '');
  if (lines.length === 2) lines.push('- Maintenance release.', '');
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const target = args.find((a) => !a.startsWith('--'));
  const dryRun = args.includes('--dry-run');
  const skipChecks = args.includes('--skip-checks');

  if (!target) {
    console.error('Usage: npm run release -- <patch|minor|major|X.Y.Z> [--dry-run] [--skip-checks]');
    process.exit(1);
  }

  const pkgPath = path.join(ROOT, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const nextVersion = computeNextVersion(pkg.version, target);
  const tag = `v${nextVersion}`;
  const lastTag = getLatestTag();
  const changelogSection = buildChangelogSection(nextVersion, lastTag);

  console.log(`\nshntr Release: ${pkg.version} -> ${nextVersion} (tag: ${tag})`);
  console.log(`Changes since: ${lastTag || '(initial commit)'}\n`);
  console.log(changelogSection);

  if (dryRun) {
    console.log('[dry-run] No files modified, no commit or tag created.');
    return;
  }

  const status = run('git', ['status', '--porcelain']);
  if (status) {
    throw new Error('Working tree is not clean. Commit or stash changes before releasing.');
  }

  if (!skipChecks) {
    console.log('Running tests and typecheck...');
    run('npm', ['test'], { stdio: 'inherit' });
    run('npm', ['run', 'typecheck'], { stdio: 'inherit' });
  }

  // 1. Update package.json
  pkg.version = nextVersion;
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');

  // 2. Update package-lock.json if present
  const lockPath = path.join(ROOT, 'package-lock.json');
  if (fs.existsSync(lockPath)) {
    const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    lock.version = nextVersion;
    if (lock.packages && lock.packages['']) {
      lock.packages[''].version = nextVersion;
    }
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + '\n');
  }

  // 3. Update src/version.ts
  const versionTsPath = path.join(ROOT, 'src', 'version.ts');
  fs.writeFileSync(versionTsPath, `export const SHNTR_VERSION = '${nextVersion}';\n`);

  // 4. Prepend section to CHANGELOG.md
  const changelogPath = path.join(ROOT, 'CHANGELOG.md');
  const existing = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, 'utf8')
    : '# Changelog\n\n';
  const marker = existing.indexOf('\n## ');
  const updatedChangelog =
    marker !== -1
      ? `${existing.slice(0, marker + 1)}${changelogSection}\n${existing.slice(marker + 1)}`
      : `${existing.trimEnd()}\n\n${changelogSection}\n`;
  fs.writeFileSync(changelogPath, updatedChangelog);

  // 5. Commit and tag
  run('git', ['add', 'package.json', 'package-lock.json', 'src/version.ts', 'CHANGELOG.md']);
  run('git', ['commit', '-m', `chore(release): ${tag}`]);
  run('git', ['tag', '-a', tag, '-m', `shntr ${tag}`]);

  console.log(`\nCreated release commit and annotated tag ${tag}.`);
  console.log('Push when ready with: git push origin main --follow-tags');
}

main();

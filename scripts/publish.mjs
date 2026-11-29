#!/usr/bin/env node
// Publish the current git branch as an OTA update to the self-hosted xprem server.
//
//   npm run publish:ota                 -> branch = current git branch
//   npm run publish:ota -- --branch x   -> explicit branch name
//   npm run publish:ota -- --platform all
//   npm run publish:ota -- --branch main --rollout-percentage 10
//
// The xprem branch gets the git branch name (with "/" turned into "-"), so QA
// sees "fix-button" in the app for the GitHub branch "fix/button".
// Publishing on "main" ships to production users (channel production -> main).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const args = process.argv.slice(2);

function arg(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i > -1 ? args[i + 1] : fallback;
}

const rolloutFlag = '--rollout-percentage';
const rolloutIndex = args.findIndex((value) => value === rolloutFlag || value.startsWith(`${rolloutFlag}=`));
let rolloutPercentage;
if (rolloutIndex !== -1) {
  const flag = args[rolloutIndex];
  const value = flag === rolloutFlag ? args[rolloutIndex + 1] : flag.slice(rolloutFlag.length + 1);
  rolloutPercentage = Number(value);
  if (!/^\d+$/.test(value ?? '') || rolloutPercentage < 1 || rolloutPercentage > 99) {
    console.error(`${rolloutFlag} requires a whole number from 1 to 99.`);
    process.exit(1);
  }
}

// .env.local (from `npm run infra:bootstrap`) holds EOO_TOKEN, XPREM_URL, XPREM_APP_ID.
const envFile = path.join(root, '.env.local');
const localEnv = fs.existsSync(envFile)
  ? Object.fromEntries(
      fs
        .readFileSync(envFile, 'utf8')
        .split('\n')
        .filter((l) => l.includes('=') && !l.startsWith('#'))
        .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
    )
  : {};
const env = { ...localEnv, ...process.env };
if (!env.EOO_TOKEN) {
  console.error('EOO_TOKEN is not set. Run `npm run infra:bootstrap` first (or export it in CI).');
  process.exit(1);
}

// eoas refuses a dirty tree; say why up front.
const dirty = git('status', '--porcelain');
if (dirty) {
  console.error('Working tree is not clean. Commit (or stash) first — an update must match a commit:\n' + dirty);
  process.exit(1);
}

const gitBranch = arg('branch', process.env.GITHUB_REF_NAME ?? git('rev-parse', '--abbrev-ref', 'HEAD'));
if (gitBranch === 'HEAD') {
  console.error('Detached HEAD: pass --branch <name>.');
  process.exit(1);
}
// xprem's URLs don't accept "/" in branch names: git "fix/button" -> xprem "fix-button".
const branch = gitBranch.replaceAll('/', '-');
const platform = arg('platform', 'android');
const sha = git('rev-parse', '--short', 'HEAD');
const subject = git('log', '-1', '--format=%s');
const message = `${sha} ${subject}`;
const publishArgs = ['eoas', 'publish', '--branch', branch, '--platform', platform, '-m', message, '--nonInteractive'];
if (rolloutPercentage !== undefined) {
  publishArgs.push(rolloutFlag, String(rolloutPercentage));
}

console.log(`\n▶ Publishing "${branch}" (${message}) for ${platform} to ${env.XPREM_URL ?? '?'}\n`);

const result = spawnSync(
  'npx',
  publishArgs,
  {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...env,
      // Same JS bundle for both builds; the variant is decided by the native channel at runtime.
      APP_VARIANT: 'production',
      // The local server is plain HTTP on the LAN IP (not loopback).
      EOAS_ALLOW_INSECURE_UPLOAD_URLS: '1',
    },
  },
);

if (result.status === 0 && rolloutPercentage !== undefined) {
  console.log(`\n✓ Published to "${branch}" for ${rolloutPercentage}% of eligible devices. Manage the rollout in the xprem dashboard.`);
} else if (result.status === 0 && branch === 'qa-main') {
  console.log('\n✓ Published to qa-main for all eligible QA devices on the default branch.');
} else if (result.status === 0) {
  console.log(
    branch === 'main'
      ? '\n✓ Published to main -> production users get it on their next app launch.'
      : `\n✓ Published. QA can now pick "${branch}" on the QA app's start screen.`,
  );
}
process.exit(result.status ?? 1);

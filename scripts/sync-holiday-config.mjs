#!/usr/bin/env node
/**
 * Syncs remote-config.json's `ntp` section from holiday-schedule.json based on
 * the current timestamp (or --date=<ISO> for dry-run / testing).
 *
 * Usage:
 *   node scripts/sync-holiday-config.mjs
 *   node scripts/sync-holiday-config.mjs --dry-run --date=2027-02-06T10:00:00+08:00
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const schedulePath = path.join(rootDir, 'holiday-schedule.json');
const configPath = path.join(rootDir, 'remote-config.json');

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const dateArg = args.find((a) => a.startsWith('--date='));
const now = dateArg ? new Date(dateArg.slice('--date='.length)) : new Date();

if (Number.isNaN(now.getTime())) {
  console.error('Invalid --date value:', dateArg);
  process.exit(1);
}

const scheduleData = JSON.parse(fs.readFileSync(schedulePath, 'utf8'));
const configData = JSON.parse(fs.readFileSync(configPath, 'utf8'));

const nowMs = now.getTime();
const active = (scheduleData.schedules || []).find((item) => {
  const startMs = Date.parse(item.startAt);
  const endMs = Date.parse(item.endAt);
  return !Number.isNaN(startMs) && !Number.isNaN(endMs) && nowMs >= startMs && nowMs <= endMs;
});

const availableEffects = configData.ntp?._availableEffects || [
  'none',
  'spring',
  'fireworks',
  'lantern',
  'midautumn',
  'petal',
  'snow',
  'confetti',
];

const nextNtp = active
  ? {
      enabled: true,
      id: active.id,
      startAt: active.startAt,
      endAt: active.endAt,
      placeholder: active.placeholder,
      doodleImageUrl: active.doodleImageUrl || '',
      effect: active.effect,
      _availableEffects: availableEffects,
      searchBox: active.searchBox,
    }
  : {
      ...scheduleData.default,
      enabled: false,
      effect: 'none',
      _availableEffects: availableEffects,
    };

// Keep key order consistent with existing remote-config.json
const orderedNtp = {
  enabled: nextNtp.enabled,
  id: nextNtp.id,
  startAt: nextNtp.startAt,
  endAt: nextNtp.endAt,
  placeholder: nextNtp.placeholder,
  doodleImageUrl: nextNtp.doodleImageUrl,
  effect: nextNtp.effect,
  _availableEffects: nextNtp._availableEffects,
  searchBox: nextNtp.searchBox,
};

const nextConfig = {
  ...configData,
  ntp: orderedNtp,
};

const prevText = fs.readFileSync(configPath, 'utf8');
const nextText = JSON.stringify(nextConfig, null, 2) + '\n';

const statusLabel = active
  ? `ACTIVE -> ${active.id} (${active.name}, effect=${active.effect})`
  : 'OFF -> default (effect=none)';

console.log(`[sync-holiday-config] now=${now.toISOString()} | ${statusLabel}`);

if (dryRun) {
  console.log('[sync-holiday-config] dry-run mode, no file written.');
  process.exit(0);
}

if (prevText === nextText) {
  console.log('[sync-holiday-config] remote-config.json is already up to date.');
  process.exit(0);
}

fs.writeFileSync(configPath, nextText, 'utf8');
console.log('[sync-holiday-config] Updated remote-config.json.');

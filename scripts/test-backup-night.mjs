#!/usr/bin/env node
// scripts/test-backup-night.mjs
// Tests for the backup naming rule (netlify/lib/backup-night.mjs, 2026-12-07):
// each snapshot is named for the slot it covers, and no writer overwrites a
// snapshot for another slot. Also runs both Actions backup scripts end to end
// against a local stand-in for the live site, in a temp folder.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CATALOG_SLOT_UTC, WATCHING_SLOT_UTC, nightFor, nightOfSnapshot, planBackupWrite,
} from '../netlify/lib/backup-night.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ok  ' + name); }
  catch (err) { console.error('  FAIL ' + name + '\n       ' + err.message); process.exitCode = 1; }
}

// ---- nightFor -------------------------------------------------------------
await test('a run before the slot covers the day before', () => {
  assert.equal(nightFor('2026-12-05T00:51:47Z', '18:05'), '2026-12-04'); // the run that took 2026-12-05.json
  assert.equal(nightFor('2026-12-01T08:29:39Z', '18:05'), '2026-11-30');
  assert.equal(nightFor('2026-12-05T18:04:59Z', '18:05'), '2026-12-04');
});
await test('a run at or after the slot covers that day', () => {
  assert.equal(nightFor('2026-12-05T18:05:00Z', '18:05'), '2026-12-05');
  assert.equal(nightFor('2026-12-05T23:58:24Z', '18:05'), '2026-12-05'); // the run that overwrote it
  assert.equal(nightFor('2026-12-03T19:28:08Z', '18:05'), '2026-12-03');
});
await test('month and year boundaries', () => {
  assert.equal(nightFor('2027-01-01T03:00:00Z', '18:05'), '2026-12-31');
  assert.equal(nightFor('2026-03-01T10:00:00Z', '18:05'), '2026-02-28');
});
await test('bad input fails loudly', () => {
  assert.throws(() => nightFor('not a date', '18:05'));
  assert.throws(() => nightFor('2026-12-05T00:00:00Z', '6pm'));
  assert.throws(() => nightFor('2026-12-05T00:00:00Z', '25:00'));
});
await test('real start times from 12 Nov to 7 Dec give one file per slot', () => {
  // Scheduled backup-catalog.yml run starts, copied from the Actions history
  // on 2026-12-07. Under the old run-date rule 2026-11-20, 11-28 and 12-05
  // each got two runs and three slots got none.
  const starts = [
    '2026-11-12T00:31:24Z', '2026-11-12T23:30:32Z', '2026-11-13T23:28:24Z', '2026-11-14T22:16:40Z',
    '2026-11-15T22:44:05Z', '2026-11-17T01:49:52Z', '2026-11-18T00:54:30Z', '2026-11-19T00:15:13Z',
    '2026-11-20T00:33:52Z', '2026-11-20T23:56:50Z', '2026-11-21T23:05:33Z', '2026-11-22T23:33:05Z',
    '2026-11-24T03:56:03Z', '2026-11-25T02:18:11Z', '2026-11-26T01:44:35Z', '2026-11-27T01:40:02Z',
    '2026-11-28T01:23:56Z', '2026-11-28T23:37:02Z', '2026-11-29T23:59:40Z', '2026-12-01T08:29:39Z',
    '2026-12-02T15:02:24Z', '2026-12-03T19:28:08Z', '2026-12-05T00:51:47Z', '2026-12-05T23:58:24Z',
    '2026-12-07T00:06:18Z',
  ];
  const oldNames = starts.map((s) => s.slice(0, 10));
  assert.notEqual(new Set(oldNames).size, oldNames.length, 'the old rule should show the collisions');
  const nights = starts.map((s) => nightFor(s, CATALOG_SLOT_UTC));
  assert.equal(new Set(nights).size, nights.length, 'two runs mapped to one slot: ' + nights.join(', '));
  assert.ok(nights.includes('2026-12-04'), 'the 4 Dec slot must get its own name');
});

// ---- nightOfSnapshot / planBackupWrite -------------------------------------
await test('covers_night wins over snapshot_at; legacy files use snapshot_at', () => {
  assert.equal(nightOfSnapshot({ covers_night: '2026-12-04', snapshot_at: '2026-12-05T00:51:59Z' }, '18:05'), '2026-12-04');
  assert.equal(nightOfSnapshot({ snapshot_at: '2026-12-07T00:06:34.000Z' }, '18:05'), '2026-12-06');
  assert.equal(nightOfSnapshot({}, '18:05'), null);
  assert.equal(nightOfSnapshot(null, '18:05'), null);
});
function reader(files) { return (name) => (name in files ? files[name] : null); }
await test('plan: no file, same slot', () => {
  assert.deepEqual(planBackupWrite({ night: '2026-12-07', slotUtc: '18:05', readExisting: reader({}) }), { action: 'write', moves: [] });
  assert.deepEqual(planBackupWrite({ night: '2026-12-07', slotUtc: '18:05', readExisting: reader({ '2026-12-07': { covers_night: '2026-12-07' } }) }), { action: 'replace', moves: [] });
  assert.deepEqual(planBackupWrite({ night: '2026-12-07', slotUtc: '18:05', readExisting: reader({ '2026-12-07': { snapshot_at: '2026-12-07T19:00:00Z' } }) }), { action: 'replace', moves: [] });
});
await test('plan: an old-rule file moves to its own slot', () => {
  assert.deepEqual(
    planBackupWrite({ night: '2026-12-07', slotUtc: '18:05', readExisting: reader({ '2026-12-07': { snapshot_at: '2026-12-07T00:06:34Z' } }) }),
    { action: 'relocate-then-write', moves: [{ from: '2026-12-07', to: '2026-12-06' }] },
  );
});
await test('plan: a run of shifted old-rule files moves back one by one, last first', () => {
  // 7 Dec file covers 6 Dec, 8 Dec file covers 7 Dec: the 8 Dec slot needs both moved.
  const files = {
    '2026-12-07': { snapshot_at: '2026-12-07T00:06:34Z' },
    '2026-12-08': { snapshot_at: '2026-12-08T00:10:00Z' },
  };
  assert.deepEqual(
    planBackupWrite({ night: '2026-12-08', slotUtc: '18:05', readExisting: reader(files) }),
    { action: 'relocate-then-write', moves: [{ from: '2026-12-07', to: '2026-12-06' }, { from: '2026-12-08', to: '2026-12-07' }] },
  );
});
await test('plan: refuses rather than overwrite', () => {
  // The old file covers 6 Dec, but 6 Dec already holds its own snapshot.
  assert.throws(
    () => planBackupWrite({ night: '2026-12-07', slotUtc: '18:05', readExisting: reader({
      '2026-12-07': { snapshot_at: '2026-12-07T00:06:34Z' },
      '2026-12-06': { covers_night: '2026-12-06' },
    }) }),
    /refusing to overwrite 2026-12-07\.json/,
  );
  assert.throws(() => planBackupWrite({ night: '2026-12-07', slotUtc: '18:05', readExisting: reader({ '2026-12-07': {} }) }), /unknown date/);
  assert.throws(
    () => planBackupWrite({ night: '2026-12-07', slotUtc: '18:05', allowMoves: false, readExisting: reader({ '2026-12-07': { snapshot_at: '2026-12-07T00:06:34Z' } }) }),
    /cannot move files/,
  );
});

// ---- slot times match the crons --------------------------------------------
function cronSlot(workflowFile) {
  const yml = readFileSync(path.join(ROOT, '.github/workflows', workflowFile), 'utf-8');
  const crons = [...yml.matchAll(/^\s*-\s*cron:\s*["']?([^"'\n]+)["']?/gm)].map((m) => m[1].trim().split(/\s+/));
  assert.equal(crons.length, 1, workflowFile + ' should have exactly one cron');
  const [min, hour, dom, mon, dow] = crons[0];
  assert.ok(dom === '*' && mon === '*' && dow === '*', workflowFile + ' is no longer daily; the naming rule assumes one slot a day');
  return String(hour).padStart(2, '0') + ':' + String(min).padStart(2, '0');
}
await test('CATALOG_SLOT_UTC matches backup-catalog.yml', () => {
  assert.equal(cronSlot('backup-catalog.yml'), CATALOG_SLOT_UTC, 'Fix: set CATALOG_SLOT_UTC in netlify/lib/backup-night.mjs to the cron time');
});
await test('WATCHING_SLOT_UTC matches backup-watching.yml', () => {
  assert.equal(cronSlot('backup-watching.yml'), WATCHING_SLOT_UTC, 'Fix: set WATCHING_SLOT_UTC in netlify/lib/backup-night.mjs to the cron time');
});

// ---- end to end: both Actions scripts, fake site, temp folder ---------------
const server = createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/api/records') return res.end(JSON.stringify([{ id: 'rec_b' }, { id: 'rec_a' }]));
  if (req.url === '/api/watching') return res.end(JSON.stringify([{ id: 'w1', artist: 'X' }]));
  res.statusCode = 404; res.end('[]');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const SITE = 'http://127.0.0.1:' + server.address().port;

// The child runs asynchronously so this process's stand-in server can answer it.
function runScriptAsync(script, dir, now) {
  const out = path.join(path.dirname(dir), 'gh-output-' + Math.random().toString(16).slice(2));
  writeFileSync(out, '');
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'scripts', script)], {
      env: { ...process.env, BACKUP_SITE_URL: SITE, BACKUP_DIR: dir, BACKUP_NOW: now, GITHUB_OUTPUT: out },
    });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.stdout.on('data', () => {});
    child.on('close', (status) => {
      const outputs = Object.fromEntries(readFileSync(out, 'utf-8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
      resolve({ status, stderr, outputs });
    });
  });
}

for (const [script, sub, countKey] of [['backup-catalog.mjs', 'backups', 'record_count'], ['backup-watching.mjs', 'backups/watching', 'item_count']]) {
  const base = mkdtempSync(path.join(tmpdir(), 'backup-night-'));
  const dir = path.join(base, sub);
  mkdirSync(dir, { recursive: true });
  // An old-rule file: written 00:06 UTC on 7 Dec, so it covers 6 Dec.
  const legacy = JSON.stringify({ snapshot_at: '2026-12-07T00:06:34.000Z', [countKey]: 1, legacy: true }, null, 2) + '\n';
  writeFileSync(path.join(dir, '2026-12-07.json'), legacy);

  await test(script + ': moves an old-rule file to its own slot, then writes', async () => {
    const r = await runScriptAsync(script, dir, '2026-12-07T23:30:00Z');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(path.join(dir, '2026-12-06.json'), 'utf-8'), legacy, 'old file must be moved byte for byte');
    const now = JSON.parse(readFileSync(path.join(dir, '2026-12-07.json'), 'utf-8'));
    assert.equal(now.covers_night, '2026-12-07');
    assert.equal(r.outputs.night, '2026-12-07');
    assert.equal(r.outputs.relocated_to, dir + '/2026-12-06.json');
  });
  await test(script + ': a late run after midnight keeps the slot name and replaces only its own slot', async () => {
    const r = await runScriptAsync(script, dir, '2026-12-08T01:00:00Z');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.outputs.backup_path, dir + '/2026-12-07.json');
    assert.equal(r.outputs.relocated_to, '');
    assert.ok(!existsSync(path.join(dir, '2026-12-08.json')), 'must not take the next day\'s name');
    assert.equal(JSON.parse(readFileSync(path.join(dir, '2026-12-07.json'), 'utf-8')).snapshot_at, '2026-12-08T01:00:00.000Z');
  });
  await test(script + ': moves a shifted run of old-rule files, then writes', async () => {
    // 9 Dec file covers 8 Dec, 10 Dec file covers 9 Dec; the 10 Dec slot run moves both.
    const f9 = JSON.stringify({ snapshot_at: '2026-12-09T00:30:00.000Z', n: 9 }) + '\n';
    const f10 = JSON.stringify({ snapshot_at: '2026-12-10T00:30:00.000Z', n: 10 }) + '\n';
    writeFileSync(path.join(dir, '2026-12-09.json'), f9);
    writeFileSync(path.join(dir, '2026-12-10.json'), f10);
    const r = await runScriptAsync(script, dir, '2026-12-10T21:00:00Z');
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(path.join(dir, '2026-12-08.json'), 'utf-8'), f9);
    assert.equal(readFileSync(path.join(dir, '2026-12-09.json'), 'utf-8'), f10);
    assert.equal(JSON.parse(readFileSync(path.join(dir, '2026-12-10.json'), 'utf-8')).covers_night, '2026-12-10');
    assert.equal(r.outputs.relocated_to, dir + '/2026-12-08.json ' + dir + '/2026-12-09.json');
  });
  await test(script + ': refuses, and changes nothing, when an old file cannot be moved', async () => {
    const blocker = JSON.stringify({ snapshot_at: '2026-12-11T00:30:00.000Z' }) + '\n'; // covers 10 Dec, which holds its own snapshot
    writeFileSync(path.join(dir, '2026-12-11.json'), blocker);
    const before = Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(path.join(dir, f), 'utf-8')]));
    const r = await runScriptAsync(script, dir, '2026-12-11T20:00:00Z');
    assert.notEqual(r.status, 0, 'should fail loudly');
    assert.match(r.stderr, /refusing to overwrite 2026-12-11\.json/);
    const after = Object.fromEntries(readdirSync(dir).map((f) => [f, readFileSync(path.join(dir, f), 'utf-8')]));
    assert.deepEqual(after, before);
  });
}

server.close();
console.log(process.exitCode ? 'test-backup-night: FAILED' : 'test-backup-night: ' + passed + ' passed');

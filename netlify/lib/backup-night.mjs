// netlify/lib/backup-night.mjs
// version: 1
//
// One naming rule for every backup writer in this repo (2026-12-07).
//
// WHY: backup-catalog.yml is scheduled for 18:05 UTC, but GitHub starts
// scheduled runs late, often 4 to 15 hours late, and often after midnight
// UTC. The old scripts named each snapshot by the UTC date the run started,
// so the run for one slot could take the next day's name. On 2026-12-05 the
// run for the 4 Dec slot (started 00:51 UTC on 5 Dec) wrote 2026-12-05.json,
// and the 5 Dec run (23:58 UTC) overwrote it. There is no 4 Dec backup.
// The same thing happened on 2026-11-20 and 2026-11-28.
//
// RULE: a snapshot is named for the slot it covers: the UTC date of the most
// recent scheduled slot at or before the moment the run starts. A run that
// starts at 00:51 UTC on 5 Dec, before that day's 18:05 slot, covers 4 Dec.
// Each new snapshot also records that date as `covers_night`.
//
// NO SILENT OVERWRITES: a writer may replace a file only when the file covers
// the same slot (a re-run, or a manual run, for the same slot). A file that
// covers a different slot is never overwritten. Files written before this
// rule have no `covers_night`; their slot is worked out from `snapshot_at`.
//
// Pure functions only: no I/O, no dependencies. Used by
// scripts/backup-catalog.mjs, scripts/backup-watching.mjs (Actions) and
// netlify/lib/run-backup.mjs, netlify/lib/run-watching-backup.mjs (manual
// /api/backup and /api/backup-watching). Tested by scripts/test-backup-night.mjs,
// which also checks these slot times against the workflow crons.

// Must match the cron in the workflow named next to each one.
export const CATALOG_SLOT_UTC = '18:05'; // .github/workflows/backup-catalog.yml
export const WATCHING_SLOT_UTC = '18:10'; // .github/workflows/backup-watching.yml

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseSlot(slotUtc) {
  const m = /^(\d{2}):(\d{2})$/.exec(slotUtc || '');
  if (!m) throw new Error('backup-night: bad slot time ' + JSON.stringify(slotUtc) + ' (expected HH:MM UTC)');
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new Error('backup-night: bad slot time ' + JSON.stringify(slotUtc));
  return h * 60 + min;
}

// The slot date (YYYY-MM-DD, UTC) that a run starting at `when` covers.
export function nightFor(when, slotUtc) {
  const d = when instanceof Date ? when : new Date(when);
  if (Number.isNaN(d.getTime())) throw new Error('backup-night: bad timestamp ' + JSON.stringify(when));
  const slotMin = parseSlot(slotUtc);
  const nowMin = d.getUTCHours() * 60 + d.getUTCMinutes();
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  if (nowMin < slotMin) day.setUTCDate(day.getUTCDate() - 1);
  return day.toISOString().slice(0, 10);
}

// The slot date an existing snapshot covers, or null if it cannot be told.
export function nightOfSnapshot(snapshot, slotUtc) {
  if (!snapshot || typeof snapshot !== 'object') return null;
  if (typeof snapshot.covers_night === 'string' && DATE_RE.test(snapshot.covers_night)) {
    return snapshot.covers_night;
  }
  if (snapshot.snapshot_at) {
    try { return nightFor(snapshot.snapshot_at, slotUtc); } catch { return null; }
  }
  return null;
}

// Decide what a writer may do before it writes `<night>.json`.
//   readExisting(name)  parsed JSON at <name>.json, or null if there is none
//   allowMoves          false for writers that cannot move files (the manual
//                       Netlify endpoints): any needed move becomes a refusal
// Returns one of:
//   { action: 'write',   moves: [] }   no file there
//   { action: 'replace', moves: [] }   the file there covers the same slot
//   { action: 'relocate-then-write', moves: [{ from, to }, ...] }
//       the file there was written under the old run-date rule and covers
//       another slot. Move it to its own slot's name first. If that name is
//       held by another old-rule file, that one moves too, and so on (the
//       old rule shifted runs of files by a day). Do the moves in the order
//       given, then write. Every move is a rename: nothing is lost.
// Throws, so nothing is written, when a file cannot be moved without
// overwriting another snapshot, or its slot cannot be told.
export function planBackupWrite({ night, slotUtc, readExisting, allowMoves = true, maxMoves = 14 }) {
  if (!DATE_RE.test(night || '')) throw new Error('backup-night: bad night ' + JSON.stringify(night));
  const refuse = (why) => new Error(
    'refusing to overwrite ' + night + '.json: ' + why + '. Nothing was written. Look at the files by hand before re-running.'
  );
  const existing = readExisting(night);
  if (existing == null) return { action: 'write', moves: [] };
  const theirs = nightOfSnapshot(existing, slotUtc);
  if (theirs === night) return { action: 'replace', moves: [] };
  if (!allowMoves) {
    throw refuse('it holds a snapshot for ' + (theirs || 'an unknown date') + ', and this writer cannot move files');
  }
  const moves = [];
  const seen = new Set([night]);
  let from = night;
  let occupant = existing;
  for (;;) {
    const to = nightOfSnapshot(occupant, slotUtc);
    if (!to) throw refuse(from + '.json holds a snapshot for an unknown date (no covers_night or snapshot_at)');
    if (seen.has(to)) throw refuse(from + '.json covers ' + to + ', which loops back on a file already being moved');
    moves.push({ from, to });
    seen.add(to);
    const next = readExisting(to);
    if (next == null) break;
    if (nightOfSnapshot(next, slotUtc) === to) {
      throw refuse(from + '.json covers ' + to + ', but ' + to + '.json already holds a snapshot for ' + to);
    }
    if (moves.length >= maxMoves) throw refuse('more than ' + maxMoves + ' files would have to move');
    from = to;
    occupant = next;
  }
  return { action: 'relocate-then-write', moves: moves.reverse() };
}

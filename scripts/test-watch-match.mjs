// 2026-12-28: regression for the Watching panel showing no dates for
// watched artists. Two causes, both tested here against the page's own
// code, with no dependencies:
// 1. watchNameMatches(): a watched name must find its real listing
//    ("Zepparella the Led Zeppelin Powerhouse" -> "Zepparella") but not a
//    different act that shares a first name ("Goldie" -> "Goldie Boutilier").
// 2. keepWeeklyShows(): the weekly sweep's later shows survive a live sweep
//    that only reads JamBase's first page.
import fs from "node:fs";

const src = fs.readFileSync(new URL("../concert-radar.html", import.meta.url), "utf8");

function grab(name) {
  const i = src.indexOf("function " + name + "(");
  if (i === -1) throw new Error("missing function " + name);
  let depth = 0;
  for (let k = src.indexOf("{", i); k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(i, k + 1);
  }
  throw new Error("unbalanced braces in " + name);
}
function grabVar(name) {
  const m = src.match(new RegExp("var " + name + " = [^;]+;"));
  if (!m) throw new Error("missing var " + name);
  return m[0];
}

const lib = new Function(
  [grabVar("WATCH_DESCRIPTOR_WORDS"), ...["normalizeArtistKey", "watchNameMatches", "artistIsRelevant", "normalizeVenueShows", "keepWeeklyShows"].map(grab)].join("\n") +
    "; return { normalizeArtistKey, watchNameMatches, keepWeeklyShows };"
)();
const n = lib.normalizeArtistKey;
const match = (w, a) => lib.watchNameMatches(n(w), n(a));

const cases = [
  ["Zepparella the Led Zeppelin Powerhouse", "Zepparella", true],
  ["Goldie", "Goldie Boutilier", false],
  ["Goldie", "Goldie", true],
  ["Steel Pulse", "Steel Pulse NYE 26/27 Reggae Against Racism Tour", true],
  ["Steel", "Steel Pulse", false],
  ["Bonobo", "An Evening with Bonobo", true],
  ["Bonobo", "Bonobos", false],
  ["Black Uhuru", "Black Uhuru", true],
  ["Easy Star All-Stars", "Easy Star All Stars", true],
];

let failed = 0;
for (const [w, a, want] of cases) {
  const got = match(w, a);
  const ok = got === want;
  console.log((ok ? "pass" : "FAIL") + " match(" + JSON.stringify(w) + ", " + JSON.stringify(a) + ") = " + got);
  if (!ok) failed++;
}

const weekly = {
  shows: [
    { id: "jambase-1", artist: "Zepparella", venue: "The Guild Theatre", date: "2027-02-27" },
    { id: "jambase-2", artist: "Someone Else", venue: "Ivy Room", date: "2027-03-01" },
    { id: "venue-3", artist: null, title: "Bonobo", venue: "GAMH", date: "2027-04-01" },
  ],
};
const kept = lib.keepWeeklyShows(weekly, ["Zepparella the Led Zeppelin Powerhouse", "Bonobo"]);
const keptIds = kept.map((s) => s.id).join(",");
const keepOk = keptIds === "jambase-1,venue-3" && kept[1].artist === "Bonobo";
console.log((keepOk ? "pass" : "FAIL") + " keepWeeklyShows kept " + keptIds);
if (!keepOk) failed++;
const emptyOk = lib.keepWeeklyShows(null, ["x"]).length === 0;
console.log((emptyOk ? "pass" : "FAIL") + " keepWeeklyShows(null) is empty");
if (!emptyOk) failed++;

if (failed) {
  console.error(failed + " check(s) failed. Fix watchNameMatches() or keepWeeklyShows() in concert-radar.html.");
  process.exit(1);
}

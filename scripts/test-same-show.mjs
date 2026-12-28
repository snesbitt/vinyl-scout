// 2026-12-28: regression for dedupeSameShow() treating a tour-named venue
// listing ("Steel Pulse NYE 26/27 Reggae Against Racism Tour", The UC
// Theatre) and SeatGeek's act-named listing ("Steel Pulse", same venue,
// same night) as one show. Runs both copies of the function, the page's
// and the weekly sweep's, so they cannot drift apart. No dependencies.
import fs from "node:fs";

const files = ["../concert-radar.html", "./scheduled-sweep.mjs"];
const names = ["normalizeArtistKey", "normalizeVenueKey", "sourceRank", "sameArtistKey", "dedupeSameShow"];

function grab(src, name) {
  const i = src.indexOf("function " + name + "(");
  if (i === -1) throw new Error("missing function " + name);
  let depth = 0;
  for (let k = src.indexOf("{", i); k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(i, k + 1);
  }
  throw new Error("unbalanced braces in " + name);
}

const shows = [
  { id: "venue-uc-1", artist: "Steel Pulse NYE 26/27 Reggae Against Racism Tour", venue: "The UC Theatre", date: "2026-12-31", source: "Venue: The UC Theatre", priceLow: null, priceHigh: null, url: "https://example.test/uc" },
  { id: "seatgeek-1", artist: "Steel Pulse", venue: "The UC Theatre", date: "2026-12-31", source: "SeatGeek", priceLow: null, priceHigh: null, url: "https://example.test/sg" },
  // Must NOT merge: same venue and night, but a different act whose name
  // merely starts with a shared word.
  { id: "jambase-2", artist: "Steel", venue: "The UC Theatre", date: "2026-12-31", source: "JamBase", priceLow: null, priceHigh: null, url: "https://example.test/jb" },
  // Must NOT merge: same act, different night.
  { id: "seatgeek-3", artist: "Steel Pulse", venue: "The UC Theatre", date: "2027-01-01", source: "SeatGeek", priceLow: null, priceHigh: null, url: "https://example.test/sg2" },
];

let failed = 0;
for (const f of files) {
  const src = fs.readFileSync(new URL(f, import.meta.url), "utf8");
  const dedupe = new Function(names.map((n) => grab(src, n)).join("\n") + "; return dedupeSameShow;")();
  const out = dedupe(shows.map((s) => ({ ...s })));
  const ids = out.map((s) => s.id).sort().join(",");
  const ok = out.length === 3 && !ids.includes("venue-uc-1") && ids.includes("jambase-2") && ids.includes("seatgeek-3");
  console.log((ok ? "pass" : "FAIL") + " " + f + ": " + out.length + " shows (" + ids + ")");
  if (!ok) failed++;
}
if (failed) { console.error("same-show dedupe test FAILED"); process.exit(1); }
console.log("same-show dedupe test passed: tour-named and act-named listings of one show collapse, other shows stay.");

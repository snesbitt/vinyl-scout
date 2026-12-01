#!/usr/bin/env node
// scripts/test-deploy-fresh.mjs
//
// Offline regression suite for the normaliser in
// scripts/deploy-fresh-normalise.mjs, added 2026-12-01.
//
// WHY THIS EXISTS. The weekly "Deploy freshness check" compares the live site
// to the repo byte for byte. Netlify rewrites internal links on every page it
// serves, so the check went red every week from 2026-08-31 while the site was
// current. PR #7 (2026-11-25) fixed half the rewrite and nothing proved it
// offline against the real live markup, so it failed again on 2026-12-01.
// This suite pins both halves using the live markup as it was read that day,
// and proves a real edit still counts as drift.
//
// Run: node scripts/test-deploy-fresh.mjs

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalise } from "./deploy-fresh-normalise.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(ROOT, "scripts/deploy-fresh.config.json"), "utf8"));

let failed = 0;
const check = (name, ok) => {
  console.log((ok ? "ok   " : "FAIL ") + name);
  if (!ok) failed++;
};

// What Netlify Pretty URLs does, as seen on vinylscout.org on 2026-12-01:
// href="/seed.html" becomes href='/seed'. Only internal .html links change.
const netlifyPrettyUrls = (s) =>
  s.replace(/href="([^"#:?]*?)\.html((?:[#?][^"]*)?)"/g, "href='$1$2'");

// 1. The exact markup pair read from the repo and the live site.
const repoNav = '<nav class="site_nav" aria-label="Primary">\n    <a href="/seed.html">Add</a>\n    <a href="/audit.html">Audit</a>\n';
const liveNav = "<nav class=\"site_nav\" aria-label=\"Primary\">\n    <a href='/seed'>Add</a>\n    <a href='/audit'>Audit</a>\n";
check("live nav markup matches repo nav markup", normalise(repoNav) === normalise(liveNav));

// 2. Every page the weekly check compares: a Netlify-rewritten copy matches.
for (const file of config.files) {
  const repo = readFileSync(join(ROOT, file), "utf8");
  const live = netlifyPrettyUrls(repo);
  check(file + ": rewrite is exercised", live !== repo);
  check(file + ": Netlify-rewritten copy matches", normalise(repo) === normalise(live));

  // 3. Real drift must still fail: a one-word text change, same length.
  const i = repo.indexOf("</h1>");
  if (i > 0) {
    const edited = repo.slice(0, i - 1) + (repo[i - 1] === "X" ? "Y" : "X") + repo.slice(i);
    check(file + ": a real text edit still fails", normalise(repo) !== normalise(netlifyPrettyUrls(edited)));
  }
}

// 4. A link that points somewhere else must still fail.
check("changed link target still fails",
  normalise('<a href="/seed.html">Add</a>') !== normalise("<a href='/audit'>Add</a>"));

// 5. Anchors survive; full URLs are left alone.
check("anchor kept", normalise('<a href="/roadmap.html#phase-7">x</a>') === normalise("<a href='/roadmap#phase-7'>x</a>"));
check("full URL untouched", normalise('<a href="https://example.org/a.html">x</a>').includes("a.html"));

if (failed) {
  console.error("\n" + failed + " deploy-freshness normaliser check(s) failed. Fix scripts/deploy-fresh-normalise.mjs.");
  process.exit(1);
}
console.log("\nDeploy-freshness normaliser: all checks passed.");

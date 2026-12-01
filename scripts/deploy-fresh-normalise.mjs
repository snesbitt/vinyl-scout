// scripts/deploy-fresh-normalise.mjs
//
// The normaliser used by scripts/check-deploy-fresh.mjs before it hashes a
// page. Kept in its own module so scripts/test-deploy-fresh.mjs can test it
// offline: the check itself needs the network, and a normaliser bug is what
// made the weekly Tests run red twice (2026-08-31 to 2026-11-24, then again
// on 2026-12-01).
//
// What it removes, and why. Each item is a rewrite Netlify makes to every
// page it serves, seen on the live site. Nothing else is touched, so any
// real content difference still fails the check.
//
// 1. CRLF and trailing whitespace. A working-copy difference, not a deploy
//    problem.
// 2. Netlify Pretty URLs rewrites internal links. In the repo:
//        href="/seed.html"
//    on the live site:
//        href='/seed'
//    It drops ".html" AND swaps the double quotes for single quotes. The
//    2026-11-25 fix (PR #7) handled only the ".html" part, so byte counts
//    matched but every hash still differed. Read on the live site on
//    2026-12-01: 7 single-quoted hrefs on index, 13 on about, 10 on guide,
//    8 on roadmap, and none in the repo. With both parts normalised, all
//    four pages match the repo at 7a07c5c exactly.

// href='x' -> href="x". Only a value with no quote of either kind inside.
const unifyHrefQuotes = (s) => s.replace(/\bhref='([^'"]*)'/g, 'href="$1"');

// href="/about.html#x" -> href="/about#x". Relative or root links only; a
// full URL (has ":") is left alone.
const stripHtmlLinks = (s) => s.replace(/(href="[^"#:?]*?)\.html(?=["#?])/g, "$1");

export const normalise = (s) =>
  stripHtmlLinks(unifyHrefQuotes(s.replace(/\r\n/g, "\n").replace(/\s+$/, "") + "\n"));

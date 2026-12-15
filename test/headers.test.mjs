import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const url = (f) => new URL(`../${f}`, import.meta.url);
const cfg = JSON.parse(readFileSync(url("vercel.json"), "utf8"));
const all = Object.fromEntries(
  cfg.headers.find((h) => h.source === "/(.*)").headers.map((h) => [h.key, h.value]),
);

test("security headers are set for every path", () => {
  for (const k of ["Content-Security-Policy", "X-Content-Type-Options", "X-Frame-Options",
    "Referrer-Policy", "Permissions-Policy", "Strict-Transport-Security"]) {
    assert.ok(all[k], `${k} missing`);
  }
});

test("CSP blocks inline script, framing and outside hosts", () => {
  const csp = all["Content-Security-Policy"];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|https?:/);
});

test("pages need no inline script or style, so the CSP holds", () => {
  const html = readFileSync(url("index.html"), "utf8");
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/i);
  assert.doesNotMatch(html, /<style|\sstyle=|\son\w+=/i);
});

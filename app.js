import { filterShortcuts, shouldFocusSearch } from "./search.js";

const $ = (id) => document.getElementById(id);
const q = $("q"), list = $("list"), filters = $("filters"), count = $("count"), status = $("status");
let all = [], app = "All", shown = [], active = 0;

function render() {
  shown = filterShortcuts(all, q.value, app);
  active = Math.min(active, Math.max(shown.length - 1, 0));
  list.replaceChildren(...shown.map((s, i) => {
    const li = document.createElement("li");
    li.id = `r${i}`;
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(i === active));
    li.setAttribute("data-app", s.app);
    const keys = document.createElement("span");
    keys.className = "keys";
    s.keys.split("+").forEach((k, n) => {
      if (n) {
        const plus = document.createElement("span");
        plus.className = "plus";
        plus.textContent = "+";
        keys.append(plus);
      }
      const cap = document.createElement("kbd");
      cap.textContent = k;
      keys.append(cap);
    });
    const text = document.createElement("span");
    text.textContent = s.action;
    const tag = document.createElement("span");
    tag.className = "app";
    tag.textContent = s.app;
    li.append(text, keys, tag);
    li.addEventListener("click", () => { active = i; render(); copy(); refocusSearch(); });
    return li;
  }));
  count.textContent = `${shown.length} shortcut${shown.length === 1 ? "" : "s"}`;
  q.setAttribute("aria-expanded", String(shown.length > 0));
  if (shown.length) q.setAttribute("aria-activedescendant", `r${active}`);
  else q.removeAttribute("aria-activedescendant");
}

// A click moves focus off the search box, which stops the arrow keys. Put it back, except on
// touch screens, where it would pop up the on-screen keyboard.
function refocusSearch() {
  if (!matchMedia("(pointer: coarse)").matches) q.focus();
}

function move(step) {
  if (!shown.length) return;
  active = (active + step + shown.length) % shown.length;
  render();
  $(`r${active}`).scrollIntoView({ block: "nearest" });
}

// Clear first, then set the text a moment later, so a screen reader announces the
// message again when the same shortcut is copied twice (same text = no change otherwise).
let announceTimer;
function announce(text) {
  clearTimeout(announceTimer);
  status.textContent = "";
  announceTimer = setTimeout(() => { status.textContent = text; }, 100);
}

// Brief highlight on the row that was copied. Skipped quietly if the row is gone.
let copiedTimer;
function flashCopied() {
  const row = $(`r${active}`);
  if (!row) return;
  row.className = "copied";
  clearTimeout(copiedTimer);
  copiedTimer = setTimeout(() => { if (row.className === "copied") row.className = ""; }, 900);
}

// Older browsers and non-secure pages have no async clipboard. Fall back to a hidden
// textarea and the legacy copy command.
function legacyCopy(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.setAttribute("aria-hidden", "true");
  ta.className = "sr";
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch {}
  ta.remove();
  return ok;
}

async function writeClipboard(text) {
  try {
    if (!navigator.clipboard?.writeText) throw new Error("no clipboard");
    await navigator.clipboard.writeText(text);
  } catch (err) {
    if (!legacyCopy(text)) throw err;
  }
}

async function copy() {
  const s = shown[active];
  if (!s) return;
  try {
    await writeClipboard(s.keys);
    announce(`Copied ${s.keys}`);
    flashCopied();
  } catch {
    announce("Copy not allowed by the browser");
  }
}

function buildFilters(apps) {
  for (const name of ["All", ...apps]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.setAttribute("data-app", name);
    b.setAttribute("aria-pressed", String(name === app));
    b.addEventListener("click", () => {
      app = name;
      active = 0;
      for (const x of filters.children) x.setAttribute("aria-pressed", String(x === b));
      render();
    });
    filters.append(b);
  }
}

q.addEventListener("input", () => { active = 0; render(); });
q.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
  else if (e.key === "Enter") { e.preventDefault(); copy(); }
});
document.addEventListener("keydown", (e) => {
  if (shouldFocusSearch(e, document.activeElement.tagName)) { e.preventDefault(); q.focus(); q.select(); }
});

const root = document.documentElement;
try { const t = localStorage.getItem("theme"); if (t) root.dataset.theme = t; } catch {}
$("theme").addEventListener("click", () => {
  const dark = root.dataset.theme
    ? root.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("theme", root.dataset.theme); } catch {}
});

try {
  const res = await fetch("shortcuts.json");
  if (!res.ok) throw new Error(res.status);
  const data = await res.json();
  all = data.shortcuts;
  buildFilters(Object.keys(data.sources));
  render();
  q.focus();
} catch (err) {
  count.textContent = `Could not load shortcuts.json (${err.message}). Serve the folder over HTTP, do not open the file directly.`;
}

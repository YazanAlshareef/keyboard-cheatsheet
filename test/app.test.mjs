import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Runs the real app.js against a tiny fake DOM, so the keyboard flow is tested
// without a browser: type, arrow keys, Enter to copy, app filter, load failure.

const data = JSON.parse(readFileSync(new URL("../shortcuts.json", import.meta.url), "utf8"));

function el(id = "") {
  const attrs = new Map();
  const handlers = {};
  const node = {
    id,
    className: "",
    textContent: "",
    value: "",
    dataset: {},
    children: [],
    focused: false,
    scrolled: 0,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    addEventListener(type, fn) { (handlers[type] ??= []).push(fn); },
    fire(type, e = {}) {
      const ev = { key: "", preventDefault() { ev.prevented = true; }, ...e };
      for (const fn of handlers[type] ?? []) fn(ev);
      return ev;
    },
    replaceChildren(...kids) { node.children = kids; },
    append(...kids) { node.children.push(...kids); },
    focus() { node.focused = true; },
    select() {},
    scrollIntoView() { node.scrolled += 1; },
  };
  return node;
}

let n = 0;
async function loadPage({ ok = true, clipboard = async () => {}, coarse = false, legacy = false, noClipboard = false } = {}) {
  const ids = {};
  for (const id of ["q", "list", "filters", "count", "status", "theme"]) ids[id] = el(id);
  const copied = [];
  const legacyCalls = [];
  const docHandlers = el();
  const document = {
    getElementById: (id) => ids[id] ?? ids.list.children.find((c) => c.id === id),
    createElement: () => { const n = el(); n.remove = () => {}; return n; },
    body: el(),
    execCommand: (cmd) => { legacyCalls.push(cmd); return legacy; },
    documentElement: el(),
    activeElement: { tagName: "BODY" },
    addEventListener: docHandlers.addEventListener,
    fire: docHandlers.fire,
  };
  const globals = {
    document,
    navigator: noClipboard ? {} : { clipboard: { writeText: async (t) => { await clipboard(t); copied.push(t); } } },
    localStorage: { getItem: () => null, setItem() {} },
    matchMedia: (query) => ({ matches: coarse && query === "(pointer: coarse)" }),
    fetch: async () => ({ ok, status: ok ? 200 : 404, json: async () => data }),
  };
  for (const [k, v] of Object.entries(globals)) {
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  }
  await import(`../app.js?run=${++n}`);
  return { ...ids, document, copied, legacyCalls };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const selected = (p) => p.list.children.findIndex((li) => li.getAttribute("aria-selected") === "true");

test("loads every shortcut, one filter button per app plus All, search focused", async () => {
  const p = await loadPage();
  assert.equal(p.list.children.length, data.shortcuts.length);
  assert.deepEqual(
    p.filters.children.map((b) => b.textContent),
    ["All", ...Object.keys(data.sources)],
  );
  assert.equal(p.q.focused, true);
  assert.equal(p.count.textContent, `${data.shortcuts.length} shortcuts`);
});

test("typing filters the list, resets the selection and says '1 shortcut'", async () => {
  const p = await loadPage();
  p.q.value = "win d";
  p.q.fire("input");
  assert.ok(p.list.children.length >= 1 && p.list.children.length < data.shortcuts.length);
  assert.equal(selected(p), 0);
  assert.equal(p.q.getAttribute("aria-activedescendant"), "r0");
  const one = data.shortcuts[0];
  p.q.value = `${one.app} ${one.keys} ${one.action}`;
  p.q.fire("input");
  assert.equal(p.list.children.length, 1);
  assert.equal(p.count.textContent, "1 shortcut");
});

test("no match: empty list, aria-expanded false, no activedescendant", async () => {
  const p = await loadPage();
  p.q.value = "zzzzzz";
  p.q.fire("input");
  assert.equal(p.list.children.length, 0);
  assert.equal(p.q.getAttribute("aria-expanded"), "false");
  assert.equal(p.q.getAttribute("aria-activedescendant"), null);
  assert.equal(p.count.textContent, "0 shortcuts");
  const ev = p.q.fire("keydown", { key: "ArrowDown" });
  assert.equal(ev.prevented, true);
});

test("arrow keys move the selection and wrap around both ways", async () => {
  const p = await loadPage();
  const last = data.shortcuts.length - 1;
  p.q.fire("keydown", { key: "ArrowDown" });
  assert.equal(selected(p), 1);
  p.q.fire("keydown", { key: "ArrowUp" });
  p.q.fire("keydown", { key: "ArrowUp" });
  assert.equal(selected(p), last);
  p.q.fire("keydown", { key: "ArrowDown" });
  assert.equal(selected(p), 0);
  assert.equal(p.list.children[0].scrolled, 1, "selected row is scrolled into view");
});

test("Enter copies the selected keys and announces after a short delay", async () => {
  const p = await loadPage();
  p.q.fire("keydown", { key: "ArrowDown" });
  const ev = p.q.fire("keydown", { key: "Enter" });
  assert.equal(ev.prevented, true);
  await wait(20);
  assert.deepEqual(p.copied, [data.shortcuts[1].keys]);
  assert.equal(p.status.textContent, "");
  await wait(250);
  assert.equal(p.status.textContent, `Copied ${data.shortcuts[1].keys}`);
  // Same shortcut again: the text is cleared first, so a screen reader hears it again.
  p.q.fire("keydown", { key: "Enter" });
  await wait(20);
  assert.equal(p.status.textContent, "", "cleared before the repeat announcement");
  await wait(250);
  assert.equal(p.status.textContent, `Copied ${data.shortcuts[1].keys}`);
});

test("clicking a row selects and copies it", async () => {
  const p = await loadPage();
  p.q.focused = false;
  p.list.children[2].fire("click");
  await wait(20);
  assert.deepEqual(p.copied, [data.shortcuts[2].keys]);
  assert.equal(selected(p), 2);
  assert.equal(p.q.focused, true, "focus returns to the search box so the arrow keys keep working");
});

test("on a touch screen a click does not refocus the search box (no on-screen keyboard)", async () => {
  const p = await loadPage({ coarse: true });
  p.q.focused = false;
  p.list.children[1].fire("click");
  await wait(20);
  assert.deepEqual(p.copied, [data.shortcuts[1].keys]);
  assert.equal(p.q.focused, false);
});

test("a refused clipboard write is announced, not thrown", async () => {
  const p = await loadPage({ clipboard: async () => { throw new Error("denied"); } });
  p.q.fire("keydown", { key: "Enter" });
  await wait(250);
  assert.equal(p.status.textContent, "Copy not allowed by the browser");
});

test("falls back to the legacy copy command when the clipboard API is missing", async () => {
  const p = await loadPage({ noClipboard: true, legacy: true });
  p.q.fire("keydown", { key: "Enter" });
  await wait(250);
  assert.deepEqual(p.legacyCalls, ["copy"]);
  assert.equal(p.status.textContent, `Copied ${data.shortcuts[0].keys}`);
});

test("announces failure when both copy routes fail", async () => {
  const p = await loadPage({ noClipboard: true, legacy: false });
  p.q.fire("keydown", { key: "Enter" });
  await wait(250);
  assert.equal(p.status.textContent, "Copy not allowed by the browser");
});

test("app filter button limits the list, marks itself pressed, resets selection", async () => {
  const p = await loadPage();
  p.q.fire("keydown", { key: "ArrowDown" });
  const excel = p.filters.children.find((b) => b.textContent === "Excel");
  excel.fire("click");
  const want = data.shortcuts.filter((s) => s.app === "Excel").length;
  assert.equal(p.list.children.length, want);
  assert.equal(selected(p), 0);
  assert.equal(excel.getAttribute("aria-pressed"), "true");
  assert.equal(p.filters.children[0].getAttribute("aria-pressed"), "false");
});

test("'/' focuses the search box unless the user is already typing", async () => {
  const p = await loadPage();
  p.q.focused = false;
  const ev = p.document.fire("keydown", { key: "/" });
  assert.equal(ev.prevented, true);
  assert.equal(p.q.focused, true);
  p.q.focused = false;
  p.document.activeElement = { tagName: "INPUT" };
  const ev2 = p.document.fire("keydown", { key: "/" });
  assert.equal(ev2.prevented, undefined);
  assert.equal(p.q.focused, false);
});

test("a failed load shows a message that says to serve over HTTP", async () => {
  const p = await loadPage({ ok: false });
  assert.match(p.count.textContent, /Could not load shortcuts\.json \(404\)/);
  assert.match(p.count.textContent, /HTTP/);
  assert.equal(p.list.children.length, 0);
});

test("each key is drawn as its own keycap, with the + signs between", async () => {
  const p = await loadPage();
  p.q.value = "win shift s";
  p.q.fire("input");
  const row = p.list.children[0];
  const keys = row.children[1];
  assert.equal(keys.className, "keys");
  assert.equal(keys.children.map((c) => c.textContent).join(""), "Win+Shift+S");
  assert.deepEqual(keys.children.filter((c) => c.className === "plus").length, 2);
  assert.equal(row.getAttribute("data-app"), "Windows 11");
});

test("a copied row is marked for a moment, then cleared", async () => {
  const p = await loadPage();
  p.q.fire("keydown", { key: "Enter" });
  await wait(20);
  assert.equal(p.list.children[0].className, "copied");
  await wait(1000);
  assert.equal(p.list.children[0].className, "");
});

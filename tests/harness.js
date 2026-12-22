// Loads the whole inline script from index.html into a Node VM with stubbed
// browser globals. Shared by the test files. Top-level `let`s are only
// reachable by running code inside the context: use run('...').
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const re = /<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g;
let m, js = '';
while ((m = re.exec(html))) js += m[1] + '\n;\n';

// ── stubs ──────────────────────────────────────────────────────────────────
function makeEl() {
  const set = new Set();
  return {
    classList: { add: c => set.add(c), remove: c => set.delete(c), toggle: (c, f) => f ? set.add(c) : set.delete(c), contains: c => set.has(c), _set: set },
    style: {}, textContent: '', innerHTML: '', value: '',
    setAttribute() {}, removeAttribute() {}, getAttribute() { return null; },
    addEventListener() {}, appendChild() {}, remove() {}, click() {},
    querySelectorAll() { return []; }, querySelector() { return null; },
  };
}
const els = {};
const store = {};
const intervals = [];
const ctx = {};

Object.assign(ctx, {
  console, performance, TextEncoder, URL, URLSearchParams, JSON, Math, Date, Promise, Array, Object, Number, String, Boolean, RegExp, Map, Set, parseInt, parseFloat, isNaN, encodeURIComponent, decodeURIComponent,
  crypto: require('crypto').webcrypto,
  setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms || 0, 5)), // compress delays
  clearTimeout, setInterval: fn => { intervals.push(fn); return 0; }, clearInterval() {},
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; },
  },
  navigator: { onLine: true, userAgent: 'test', language: 'en-US' },
  location: { reload() {}, href: '', origin: 'https://roundly-app.netlify.app', protocol: 'https:', host: 'roundly-app.netlify.app', search: '' },
  history: { replaceState() {} },
  matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
  confirm: () => true, prompt: () => 'DELETE', alert() {},
  fetch: async () => { throw new Error('offline'); },
  document: {
    getElementById: id => (els[id] || (els[id] = makeEl())),
    addEventListener() {}, removeEventListener() {},
    querySelectorAll() { return []; }, querySelector() { return null; },
    createElement: () => makeEl(),
    documentElement: makeEl(), body: makeEl(), head: { appendChild() {} },
    visibilityState: 'visible',
  },
  supabase: { createClient: () => ({ auth: { onAuthStateChange() {}, getSession: async () => ({ data: { session: null } }), signOut: async () => {} }, from: () => ({ delete: () => ({ eq: async () => ({ error: null }) }) }) }) },
  IntersectionObserver: class { observe() {} disconnect() {} },
  ResizeObserver: class { observe() {} disconnect() {} },
  Image: class {},
  screen: { orientation: {} },
});
ctx.addEventListener = () => {};
ctx.removeEventListener = () => {};
ctx.requestAnimationFrame = fn => setTimeout(fn, 1);
ctx.window = ctx;
ctx.globalThis = ctx;
ctx.document.currentScript = { textContent: js.replace(/\r\n/g, '\n').replace(/\n;\n$/, '') };
ctx.listeners = {};
ctx.addEventListener = (type, fn) => { (ctx.listeners[type] ||= []).push(fn); };
vm.createContext(ctx);
vm.runInContext(js, ctx, { filename: 'roundly-inline.js' });

const run = src => vm.runInContext(src, ctx);
let pass = 0, fail = 0;
const ok = (cond, name) => { if (cond) { pass++; console.log('  ✓', name); } else { fail++; console.log('  ✗ FAIL:', name); } };
const finish = () => { console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0); };
const crash = e => { console.error('HARNESS ERROR:', e); process.exit(2); };

module.exports = { ctx, els, store, js, run, ok, finish, crash };

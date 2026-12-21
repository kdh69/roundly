// Error reporting: real errors with patient data planted in them must produce
// useful reports with none of that data. Run: node tests/error_tests.js
const { ctx, store, js, run, ok, finish, crash } = require('./harness');
const { versionOf } = require('./version');
const fs = require('fs'), path = require('path');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const queue = () => JSON.parse(store.roundlyErrQueue || '[]');
const reset = () => { run(`errSeen.clear()`); delete store.roundlyErrQueue; };
const scrub = s => run(`scrubErrText(${JSON.stringify(s)})`);

(async () => {
  console.log('Patient data never survives');
  // Rose, Forest, Slate and Charlotte also appear in our own source code.
  const people = [
    { name: 'Rose Forest', addr: '7812 Ballantyne Commons Pkwy, Charlotte, NC 28277', phone: '704-555-0142', notes: 'Wound vac change, lockbox 4417' },
    { name: "Siobhán O'Neil-Slate", addr: '19 Main St Apt 4B, Concord, NC 28025', phone: '(980) 555-0199', notes: 'A1C 9.2 insulin teaching; daughter Marisol' },
    { name: 'Jo Ng', addr: '5 Oak Ln', phone: '7045550111', notes: 'MRN 0098812' },
  ];
  const secrets = p => Object.values(p).join(' ').match(/[\p{L}\p{N}]{2,}/gu)
    .filter(w => !['vac', 'change', 'main'].includes(w.toLowerCase())); // everyday words, harmless alone
  const breakers = [ // each throws a REAL engine error that quotes its input
    v => JSON.parse(v), v => JSON.parse('{"name":"' + v), v => JSON.parse('{"a":1} ' + v),
    v => { 'use strict'; v.zip = 1; }, v => 'x' in v, v => { undefined[v]; }, v => { null[v] = 1; },
    v => { ({})[v](); }, v => { throw new Error('Could not save ' + v); }, v => { throw new TypeError(v + ' is not a function'); },
    v => { throw new TypeError(`undefined is not an object (evaluating '${v}')`); }, v => { throw new ReferenceError(`Can't find variable: ${v}`); },
    v => { throw v; }, v => { const e = new Error(v); e.name = v; throw e; }, v => { const e = new Error('x'); e.stack = `${v}@https://roundly-app.netlify.app/?n=${encodeURIComponent(v)}:1:2`; throw e; },
    v => new Date(NaN).toISOString() + v, v => { decodeURIComponent('%' + v); }, v => { new RegExp('(' + v); }, v => { Symbol(v) + ''; },
  ];
  let leaks = [], tried = 0, unloadedLeaks = [];
  for (const loaded of [true, false]) {
    for (const p of people) {
      run(`visits=${JSON.stringify(loaded ? [p] : [])}; savedPatients=[]; providers=[];`);
      for (const val of [...Object.values(p), JSON.stringify(p)]) for (const brk of breakers) {
        reset(); tried++;
        try { brk(val); } catch (e) { ctx.__e = e; run(`reportCrash('crash',__e,'')`); }
        await sleep(0);
        const sent = JSON.stringify(queue().map(({ occurred_at, version, ...r }) => r));
        for (const s of secrets(p)) if (new RegExp(`(?<![\\p{L}\\p{N}_])${s}(?![\\p{L}\\p{N}_])`, 'iu').test(sent)) (loaded ? leaks : unloadedLeaks).push(`${s} in ${sent}`);
      }
    }
  }
  ok(!leaks.length, `${tried / 2} planted errors, patient loaded in the app` + (leaks.length ? ': ' + [...new Set(leaks)].slice(0, 4).join('\n      ') : ''));
  ok(!unloadedLeaks.length, `${tried / 2} planted errors, patient typed but not saved yet` + (unloadedLeaks.length ? ': ' + [...new Set(unloadedLeaks)].slice(0, 4).join('\n      ') : ''));
  run(`visits=[]`);

  console.log('Reports are still useful');
  ok(scrub("Cannot read properties of undefined (reading 'coords')") === "Cannot read properties of undefined (reading 'coords')", 'Chrome: keeps the property name');
  ok(scrub("undefined is not an object (evaluating 'v.coords.lat')").includes('v.coords.lat'), 'iPhone: keeps the code that failed');
  ok(scrub('renderAll is not a function') === 'renderAll is not a function', 'keeps our function names');
  const st = run(`scrubErrStack("TypeError: Jane Smith\\n    at renderList (https://roundly-app.netlify.app/?code=SECRET#access_token=TOK:4604:12)\\n    at async onSignedIn (https://roundly-app.netlify.app/:1428:3)\\n    at Object.fire (https://roundly-app.netlify.app/vendor/leaflet/leaflet.js:5:900)")`);
  ok(st.text.startsWith('renderList@4604:12 < onSignedIn@1428:3 < ') && st.text.endsWith('@leaflet:5:900'), 'stack: function, line and column');
  ok(!/SECRET|TOK|Jane/.test(st.text), 'stack: no login tokens or message text');
  ok(run(`scrubErrStack("renderList@https://roundly-app.netlify.app/:4604:12\\nglobal code@https://roundly-app.netlify.app/:9:1")`).text.startsWith('renderList@4604:12'), 'stack: iPhone format');
  ok(await run(`appVersionReady`) === versionOf(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')), 'version matches tests/version.js');

  console.log('Noise and limits');
  const rep = (msg, extra = '') => run(`(()=>{const e=new Error(${JSON.stringify(msg)});${extra};reportCrash('promise',e);})()`);
  reset(); rep('Failed to fetch'); rep('Load failed'); rep('x', `e.name='AbortError'`); rep('x', `e.stack='f@https://evil-extension.example/a.js:1:1'`); await sleep(5);
  ok(queue().length === 0, 'no signal, cancelled requests and extensions are not reported');
  reset(); for (let i = 0; i < 5; i++) rep('invalid value'); await sleep(5);
  ok(queue().length === 1, 'the same problem is reported once per session');
  reset(); for (let i = 0; i < 60; i++) run(`queueErrReport('crash','m${i}','')`); await sleep(5);
  ok(queue().length === 20, 'at most 20 reports held');
  let blew = false;
  try { for (const bad of [null, undefined, 7, 'text', { get message() { throw new Error('boom'); } }, { name: {}, stack: 5 }]) { ctx.listeners.error[0]({ error: bad, message: 'm' }); ctx.listeners.unhandledrejection[0]({ reason: bad }); } } catch (e) { blew = true; }
  ok(!blew, 'the reporter itself never throws');

  console.log('Failed saves');
  const respond = (status, body) => { ctx.fetch = async () => ({ ok: status < 400, status, clone: () => ({ json: async () => body }) }); };
  const call = async (url, method) => { await run(`sbFetch(${JSON.stringify(url)},{method:${JSON.stringify(method)}})`); await sleep(5); };
  const base = 'https://wxhjfeorwwvruibuvgta.supabase.co';
  reset(); respond(409, { code: '23505', message: 'duplicate', details: 'Key (user_id, name)=(u, Rose Forest) already exists.' });
  await call(base + '/rest/v1/saved_patients?name=eq.Rose%20Forest', 'POST');
  ok(queue().length === 1 && queue()[0].message === 'POST rest/saved_patients 409 23505', 'table, status and code only; no patient name from the URL or reply');
  reset(); respond(401, { code: 'PGRST301' }); await call(base + '/rest/v1/visits', 'GET');
  respond(500, {}); await call(base + '/rest/v1/client_errors', 'POST'); respond(200, {}); await call(base + '/rest/v1/visits', 'GET');
  ok(queue().length === 0, 'expired login, our own reports and successes are not reported');
  ctx.fetch = async () => { throw new TypeError('Failed to fetch'); };
  let threw = false; try { await call(base + '/rest/v1/visits', 'GET'); } catch (e) { threw = true; }
  ok(threw && queue().length === 0, 'no signal still reaches the app as before, and is not reported');

  console.log('Sending');
  let sent = [], result = { error: null, status: 201 };
  ctx.__from = t => ({ insert: async rows => { sent.push([t, rows]); return result; }, delete: () => ({ eq: async () => ({ error: null }) }) });
  run(`sb.from=__from; currentUser=null;`);
  reset(); rep('invalid value'); await sleep(20);
  ok(sent.length === 0 && queue().length === 1, 'before sign-in: held on the phone');
  run(`currentUser={id:'u1',name:'T',email:'t@x.com'}`); ctx.navigator.onLine = false; await run(`flushErrReports()`);
  ok(sent.length === 0 && queue().length === 1, 'offline: held on the phone');
  ctx.navigator.onLine = true; result = { error: {}, status: 0 }; await run(`flushErrReports()`);
  ok(queue().length === 1, 'connection drops mid-send: kept for next time');
  sent = []; result = { error: null, status: 201 }; await run(`flushErrReports()`);
  ok(sent.length === 1 && sent[0][0] === 'client_errors' && queue().length === 0, 'back online: sent once, then cleared');
  reset(); rep('invalid size'); await sleep(0); result = { error: {}, status: 400 }; await run(`flushErrReports()`);
  ok(queue().length === 0, 'refused by the database: dropped, not retried forever');
  store.roundlyErrQueue = '[{"message":"x"}]'; run(`purgeOutboxLocal()`);
  ok(!store.roundlyErrQueue, 'cleared on sign-out');
  finish();
})().catch(crash);

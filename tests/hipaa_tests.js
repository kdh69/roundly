// VM harness for the HIPAA-hardening code paths in index.html.
// Run: node tests/hipaa_tests.js   (no deps; Node 18+)
// Loads the whole inline script with stubbed browser globals, then exercises
// PIN hashing/migration/backoff, outbox purge, idle re-lock, data loading
// (row-cap paging, failed-load guard), and data deletion
// INSIDE the VM context (top-level `let`s are only reachable there).
const { ctx, els, store, run, ok, finish, crash } = require('./harness');

// ── tests ──────────────────────────────────────────────────────────────────

(async () => {
  // fixture: signed-in user
  run(`currentUser={id:'user-abc',name:'T',email:'t@x.com'};`);

  console.log('PIN hashing');
  const h1 = await run(`hashPin('1234')`);
  const h2 = await run(`hashPin('1234')`);
  ok(/^s[0-9a-f]{64}$/.test(h1), 'hashPin → s + 64 hex chars');
  ok(h1 === h2, 'deterministic');
  run(`currentUser.id='other-user';`);
  const h3 = await run(`hashPin('1234')`);
  ok(h3 !== h1, 'salted per account id');
  run(`currentUser.id='user-abc';`);

  console.log('Legacy migration on unlock');
  run(`pinHash=simpleHash('4321'); appUnlocked=false; pinSetupStage=null; pinEntryBuffer='4321';`);
  ok(await run(`pinMatches('4321')`) === true, 'legacy h… hash still verifies');
  await run(`handlePinComplete()`);
  ok(run(`appUnlocked`) === true, 'unlocked with legacy hash');
  ok(String(run(`pinHash`)).startsWith('s'), 'hash upgraded to SHA-256 format');
  ok(String(store['roundlyPinHash_user-abc']).startsWith('s'), 'upgraded hash persisted');

  console.log('Wrong-PIN backoff');
  run(`pinHash=null;`); run(`setPinFails({n:0,until:0})`);
  const real = await run(`hashPin('9999')`);
  run(`pinHash=${JSON.stringify(real)}; appUnlocked=false;`);
  for (let i = 0; i < 5; i++) { run(`pinSetupStage=null; pinEntryBuffer='0000';`); await run(`handlePinComplete()`); }
  let fails = run(`getPinFails()`);
  ok(fails.n === 5 && fails.until > Date.now(), '5 misses → timed lockout');
  run(`pinSetupStage=null; pinEntryBuffer='9999';`); await run(`handlePinComplete()`);
  ok(run(`appUnlocked`) === false, 'correct PIN still blocked during lockout');
  run(`setPinFails({n:5,until:Date.now()-1})`);
  run(`pinSetupStage=null; pinEntryBuffer='9999';`); await run(`handlePinComplete()`);
  ok(run(`appUnlocked`) === true, 'correct PIN unlocks after lockout expires');
  ok(run(`getPinFails()`).n === 0, 'fail counter reset on success');

  console.log('Outbox purge');
  run(`outbox=[{kind:'visit-update',id:1,payload:{name:'PATIENT X',addr:'1 Main St'}}]; saveOutbox();`);
  ok(!!store['roundlyOutbox_user-abc'], 'outbox persisted with PHI');
  run(`purgeOutboxLocal()`);
  ok(!('roundlyOutbox_user-abc' in store), 'purge removes localStorage key');
  ok(run(`outbox.length`) === 0, 'purge empties in-memory queue');

  console.log('Idle re-lock');
  run(`appUnlocked=true; lastActivityAt=Date.now()-16*60*1000;`);
  run(`maybeIdleLock()`);
  ok(run(`appUnlocked`) === false, 'locks after 15 min idle when PIN set');
  ok(els['lock-screen'].classList.contains('show'), 'lock screen shown');
  run(`appUnlocked=true; lastActivityAt=Date.now()-16*60*1000;`);
  els['drive-mode'].classList.add('open');
  run(`maybeIdleLock()`);
  ok(run(`appUnlocked`) === true, 'never locks during Drive Mode');
  els['drive-mode'].classList.remove('open');
  run(`pinHash=null; appUnlocked=true; lastActivityAt=Date.now()-16*60*1000;`);
  run(`maybeIdleLock()`);
  ok(run(`appUnlocked`) === true, 'no PIN → no idle lock (experience unchanged)');

  console.log('Loading data');
  // Fake PostgREST: honours eq/gt/order/limit, and caps EVERY response at
  // serverCap rows no matter what was asked for, like the real API does.
  const db = { visits: [], extra_points: [], saved_patients: [], providers: [], user_settings: [{ user_id: 'user-abc', weekly_target: 30 }] };
  let serverCap = 1000, failOn = () => false, calls = 0, afterPage = () => {};
  ctx.__fakeFrom = table => {
    let rows = db[table].slice(), lim = Infinity, wantCount = false, single = false, lastId = null;
    const q = {
      select(_, o) { wantCount = !!(o && o.count); return q; },
      eq(k, v) { rows = rows.filter(r => r[k] === v); return q; },
      gt(k, v) { lastId = v; rows = rows.filter(r => r[k] > v); return q; },
      order(k) { rows.sort((a, b) => a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0); return q; },
      limit(n) { lim = n; return q; },
      maybeSingle() { single = true; return q; },
      then(res, rej) {
        calls++;
        let out;
        if (failOn(table, lastId)) out = { data: null, error: { message: 'network' }, count: null };
        else if (single) out = { data: rows[0] || null, error: null };
        else out = { data: rows.slice(0, Math.min(lim, serverCap)), error: null, count: wantCount ? rows.length : null };
        afterPage(table, lastId);
        return Promise.resolve(out).then(res, rej);
      },
    };
    return q;
  };
  run(`sb.from=__fakeFrom; sb.auth.refreshSession=async()=>({}); toasts=[]; showToast=m=>toasts.push(m);`);
  const mk = (n, uid = 'user-abc') => Array.from({ length: n }, (_, i) => ({ id: i + 1, user_id: uid, num: 1, name: 'P' + (i + 1), date: '2026-12-21', status: 'pending' }));
  const load = () => run(`toasts.length=0; loadAllDataFromSupabase()`);
  const ids = () => run(`visits.map(v=>v.id).join()`);
  const want = n => mk(n).map(r => r.id).join();

  db.visits = mk(3); calls = 0; await load();
  ok(ids() === want(3) && calls === 5, 'small account: all rows, still one request per table');
  db.visits = mk(1000); await load();
  ok(ids() === want(1000), 'exactly 1,000 visits');
  db.visits = [...mk(2500), ...mk(5, 'someone-else').map(r => ({ ...r, id: r.id + 9000 }))]; await load();
  ok(ids() === want(2500), '2,500 visits: all loaded, once each, newest included');
  serverCap = 300; await load();
  ok(ids() === want(2500), 'still complete if the server cap is lower than our page size');
  serverCap = 1000;
  afterPage = (t, last) => { if (t === 'visits' && last === null) db.visits = db.visits.filter(r => r.id !== 5); };
  await load();
  ok(run(`visits.some(v=>v.id===1001)`), 'a delete mid-load does not skip another visit');
  afterPage = () => {};
  db.saved_patients = [{ id: 1, user_id: 'user-abc', name: 'Zed' }, { id: 2, user_id: 'user-abc', name: 'amy' }]; await load();
  ok(run(`savedPatients.map(p=>p.name).join()`) === 'amy,Zed', 'saved patients still sorted by name');

  db.visits = mk(2500); await load();
  failOn = (t, last) => t === 'visits' && last !== null; await load();
  ok(ids() === want(2500), 'failure on a later page keeps the visits already on screen');
  failOn = () => false; await load();
  failOn = () => true; await load();
  ok(ids() === want(2500), 'dead-zone refresh keeps the visits already on screen');
  ok(run(`toasts[toasts.length-1]`).includes('last loaded visits'), 'and says the data was not refreshed');
  await load();
  ok(run(`toasts.length`) === 0 && ids() === want(2500), 'the retry after it stays quiet');
  run(`currentUser.id='other-user'`); await load();
  ok(run(`visits.length`) === 0, "never keeps one account's visits for another account");
  run(`currentUser.id='user-abc'`);
  failOn = () => false;

  console.log('Delete all data');
  run(`pinHash='sxx'; appUnlocked=true;`);
  store['roundlyPinHash_user-abc'] = 'sxx';
  store['roundlyOutbox_user-abc'] = '[{"kind":"x"}]';
  run(`sb.rpc=async()=>({error:{message:'offline'}})`);
  await run(`deleteMyAccount()`);
  ok('roundlyPinHash_user-abc' in store, 'a failed deletion leaves the phone as it was');
  run(`globalThis.rpcs=[]; sb.rpc=async(...a)=>{rpcs.push(a);return {error:null}}`);
  await run(`deleteMyAccount()`);
  ok(run(`JSON.stringify(rpcs)`) === '[["delete_my_account"]]', 'the server deletes the login and its rows in one call');
  ok(!('roundlyOutbox_user-abc' in store), 'outbox gone after account wipe');
  ok(!('roundlyPinHash_user-abc' in store), 'pin hash gone after account wipe');

  finish();
})().catch(crash);

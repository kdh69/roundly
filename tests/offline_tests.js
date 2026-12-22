// No signal: starting up, the day saved on the phone, and changes waiting to
// be sent. A visit nurse loses signal all day, so none of this may lose data.
const { ctx, els, store, run, ok, finish, crash } = require('./harness.js');
const wait = ms => new Promise(r => setTimeout(r, ms));
ctx.location.hash = '';
const files = {};
const user = { id: 'u1', email: 'a@example.com', app_metadata: {}, user_metadata: {} };
const today = run(`toDateStr(new Date())`);
const db = {
  visits: [
    { id: 1, user_id: 'u1', num: 1, name: 'Pat One', addr: '1 Main', date: today, time: '09:00', dur: 30, cat: 'routine', type: 'x', status: 'pending', lat: 35, lng: -80, notes: 'gate code' },
    { id: 2, user_id: 'u1', num: 1, name: 'Old Visit', addr: '2 Main', date: '2020-01-01', time: '09:00', dur: 30, cat: 'routine', type: 'x', status: 'done' },
  ],
  extra_points: [], providers: [{ id: 9, user_id: 'u1', name: 'Dr Secret' }],
  saved_patients: [{ id: 3, user_id: 'u1', name: 'Pat One', notes: 'chart note' }],
  user_settings: [{ user_id: 'u1', weekly_target: 27, home_label: 'Home', home_lat: 35.1, home_lng: -80.8 }],
};
let down = false, writes = [], reject = null, hold = null;
ctx.__from = table => {
  let rows = (db[table] || []).slice(), single = false, count = false, last = null, write = null;
  const q = {
    select(_, o) { count = !!(o && o.count); return q; }, order() { return q; }, limit() { return q; },
    eq(k, v) { if (write) write.where = { ...write.where, [k]: v }; else rows = rows.filter(r => r[k] === v); return q; },
    gt(k, v) { rows = rows.filter(r => r[k] > v); return q; }, maybeSingle() { single = true; return q; },
    update(p) { write = { op: 'update', table, p }; return q; },
    upsert(p) { write = { op: 'upsert', table, p }; return q; }, insert(p) { write = { op: 'insert', table, p }; return q; },
    async result() {
      if (hold) await hold;
      if (down) return { data: null, error: { message: 'TypeError: Load failed', code: '' }, count: null };
      if (write) {
        if (reject) return { error: reject };
        writes.push(write);
        if (write.op === 'update') for (const r of db[table]) if (r.id === write.where.id) Object.assign(r, write.p);
        if (write.op === 'upsert' && table === 'user_settings') db[table] = [{ ...write.p }];
        return { data: null, error: null };
      }
      return single ? { data: rows[0] || null, error: null } : { data: rows, error: null, count: count ? rows.length : null };
    },
    then(a, b) { return q.result().then(a, b); },
  };
  return q;
};
run(`sb.from=__from; globalThis.authCb=null; globalThis.reloads=0; location.reload=()=>{reloads++}; toasts=[]; showToast=m=>toasts.push(m);
  sb.auth.onAuthStateChange=f=>{authCb=f}; sb.auth.refreshSession=async()=>{globalThis.refreshes=(globalThis.refreshes||0)+1;return {}};
  sb.auth.signOut=async()=>({error:{message:'Load failed'}}); renderAll=()=>{}; setupStaticUI=()=>{}; buildFromSettings=()=>{globalThis.built=(globalThis.built||0)+1};`);
const KEY = run(`SESSION_KEY`);
const signedIn = () => { store[KEY] = JSON.stringify({ refresh_token: 'r', access_token: 'a', user }); };
// What a restart loses: everything in memory.
const restart = () => run(`currentUser=null; visits=[]; extraPoints=[]; savedPatients=[]; outbox=[]; settingsLoaded=false; patientsLoaded=false; usingCopy=false; loadFailed=false; loadedForUid=null; weeklyTarget=30; clearTimeout(loadRetry); loadRetry=null; clearTimeout(outboxTimer); outboxTimer=null; pinHash=null; toasts.length=0;`);
const app = on => { ctx.Capacitor = on ? { isNativePlatform: () => true, Plugins: { Filesystem: {
  writeFile: async o => { files[o.directory + '/' + o.path] = o.data; return {}; },
  readFile: async o => { const d = files[o.directory + '/' + o.path]; if (d == null) throw new Error('File does not exist'); return { data: d }; },
  deleteFile: async o => { delete files[o.directory + '/' + o.path]; },
} } } : undefined; };
const COPY = 'LIBRARY_NO_CLOUD/offline-copy.json';
const start = async (session = { user }) => { run(`globalThis.__session=${JSON.stringify(session)}; sb.auth.getSession=async()=>({data:{session:__session}})`); await run(`initAuthFlow()`); await wait(20); };

(async () => {
  console.log('Starting with no signal');
  ok(KEY === 'sb-wxhjfeorwwvruibuvgta-auth-token', 'reads the login where Supabase keeps it');
  signedIn(); down = true; restart(); await start(null);
  ok(run(`currentUser&&currentUser.id`) === 'u1' && els['signin-screen'].style.display === 'none', 'a login that cannot be renewed offline still opens the app');
  ok(els.app.style.display === 'flex' && run(`loadFailed`), 'the app shows, not an endless loading screen');
  ok(!run(`globalThis.refreshes`), 'and does not wait on renewing the login');
  delete store[KEY]; restart(); await start(null);
  ok(!run(`currentUser`) && els['signin-screen'].style.display === 'flex', 'nobody signed in: the sign-in screen');

  signedIn(); let free; hold = new Promise(r => { free = r; }); down = false; restart(); await start();
  ok(els.app.style.display === 'flex' && run(`loadFailed`) && run(`loadedForUid`) === null, 'a load that drags on does not hold the app back');
  run(`renderList()`); ok(els['visit-list-container'].innerHTML.includes("haven't loaded"), 'and the day says so, not "no visits"');
  free(); hold = null; await wait(10);
  ok(run(`visits.length`) === 2 && !run(`loadFailed`), 'then fills in when it finishes');
  hold = new Promise(r => { free = r; }); const old = run(`loadAllDataFromSupabase()`); hold = null; const was = db.visits; db.visits = was.slice(0, 1);
  await run(`loadAllDataFromSupabase()`); db.visits = was; free(); await old;
  ok(run(`visits.length`) === 1, 'a slow older load never replaces a newer one');

  console.log('The day saved on the phone');
  app(true); signedIn(); down = false; restart(); await start();
  const copy = files[COPY] || '';
  ok(copy.includes('Pat One') && copy.includes('gate code'), 'saved after a full load, outside iCloud backups');
  ok(!copy.includes('Old Visit') && !copy.includes('chart note') && !copy.includes('Dr Secret'), 'only recent visits: no old ones, patient notes or doctors');
  down = true; restart(); await start(null);
  ok(run(`visits.map(v=>v.name).join()`) === 'Pat One' && run(`weeklyTarget`) === 27, 'reopened with no signal: visits and settings are there');
  ok(run(`usingCopy`) && !run(`settingsLoaded`) && !run(`patientsLoaded`), 'but settings and patient notes stay locked until a real load');
  await run(`downloadBackup()`);
  ok(run(`toasts.join()`).includes('Not everything is loaded'), 'and no partial backup can be made');

  console.log('Changes made with no signal');
  await run(`markDone(1)`);
  ok(run(`outbox.length`) === 1, 'Done waits to be sent');
  restart(); await start(null);
  ok(run(`visits[0].status`) === 'done', 'and is still Done after another restart');
  for (let i = 0; i < 15; i++) await run(`flushOutbox()`);
  ok(run(`outbox.length`) === 1, 'no number of failed tries drops it');
  down = false; restart(); await start(); await wait(20);
  ok(db.visits[0].status === 'done' && run(`outbox.length`) === 0 && !run(`usingCopy`), 'sent when the signal returns');
  ok(run(`visits.length`) === 2 && run(`savedPatients[0].notes`) === 'chart note', 'and everything is loaded again');
  reject = { code: '23514', message: 'check failed' };
  run(`queueWrite({kind:'visit-update',id:1,payload:{status:'zzz'}})`); for (let i = 0; i < 12; i++) await run(`flushOutbox()`);
  ok(run(`outbox.length`) === 0, 'a change the server refuses is still given up on');
  reject = null;

  db.visits[0].status = 'pending'; await run(`loadAllDataFromSupabase()`);
  const stale = db.visits.map(v => ({ ...v })), live = db.visits; db.visits = stale; // what a slow read already picked up
  hold = new Promise(r => { free = r; }); const slowRead = run(`loadAllDataFromSupabase()`); hold = null; db.visits = live;
  await run(`markDone(1)`); free(); await slowRead;
  ok(run(`visits[0].status`) === 'done', 'Done tapped while the day is loading does not flip back');

  console.log('Settings changed with no signal');
  await run(`lastLoadAt=0,refreshIfStale()`); down = true;
  await run(`weeklyTarget=33, saveUserSettings()`); restart(); down = false; await start(); await wait(20);
  ok(db.user_settings[0].weekly_target === 33 && run(`weeklyTarget`) === 33, 'the change survives a restart and is sent');
  restart(); run(`currentUser={id:'u1'}; outbox=[{kind:'settings-upsert'}]`); await run(`flushOutbox()`);
  ok(db.user_settings[0].weekly_target === 33, 'an old queued entry never sends the defaults over real settings');
  await run(`loadAllDataFromSupabase()`); run(`outbox=[{kind:'settings-upsert',row:{...settingsRow(),weekly_target:12}}]; weeklyTarget=40`); await run(`saveUserSettings()`); await run(`flushOutbox()`);
  ok(db.user_settings[0].weekly_target === 40, 'an older queued change cannot land on a newer one');

  console.log('Signing out');
  signedIn(); await run(`loadAllDataFromSupabase()`); await wait(5);
  store.roundlyPinHash_u1 = 'x'; ok(!!files[COPY], '(a saved day exists)');
  run(`forgotPin()`);
  ok(ctx.reloads === 0, 'Forgot PIN waits for the login to go before reloading');
  await wait(30);
  ok(!store[KEY] && ctx.reloads === 1, 'and the login is gone even with no signal');
  ok(!files[COPY] && !('roundlyPinHash_u1' in store), 'with the saved day and the PIN');
  signedIn(); restart(); await start(); ok(!!files[COPY], '(saved again)');
  run(`authCb('SIGNED_OUT',null)`); await wait(5);
  ok(!files[COPY], 'a login ended by the server removes the saved day');
  let go; hold = new Promise(r => { go = r; }); restart(); run(`currentUser={id:'u1'}`);
  const slow = run(`loadAllDataFromSupabase()`); run(`currentUser=null`); go(); hold = null; await slow;
  ok(run(`visits.length`) === 0 && !files[COPY], 'a load that finishes after signing out leaves nothing');
  files[COPY] = JSON.stringify({ v: 1, uid: 'someone', visits: [{ name: 'Theirs' }], extraPoints: [], settings: {} });
  down = true; signedIn(); restart(); await start(null); await wait(5);
  ok(run(`visits.length`) === 0 && !files[COPY], "never shows another account's day");
  app(false); down = false; restart(); for (const k in files) delete files[k]; await start();
  ok(Object.keys(files).length === 0 && !JSON.stringify(store).includes('Pat One'), 'the website saves no visits on the device');
  finish();
})().catch(crash);

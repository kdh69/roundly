// Each account is its own: new ones start empty, labs belong to one person, and
// nothing carries over when someone else signs in on the same phone.
// Run: node tests/account_tests.js
const { ctx, els, run, ok, finish, crash } = require('./harness');
const db = {}, sent = [];
let fail = false, noRow = false;
ctx.__from = table => {
  const w = {}; let single = false;
  const q = {
    select() { return q; }, order() { return q; }, limit() { return q; }, gt() { return q; },
    eq(k, v) { w[k] = v; return q; }, maybeSingle() { single = true; return q; },
    update(p) { q.w = { op: 'update', p }; return q; }, insert(p) { q.w = { op: 'insert', p }; return q; }, upsert(p) { q.w = { op: 'upsert', p }; return q; },
    then(res, rej) {
      const rows = (db[table] || []).filter(r => Object.entries(w).every(([k, v]) => r[k] === v));
      let out;
      if (fail) out = { data: null, error: { message: 'network' } };
      else if (q.w) {
        sent.push({ table, ...q.w, where: { ...w } });
        if (q.w.op === 'insert') (db[table] = db[table] || []).push({ ...q.w.p }); else if (!noRow) rows.forEach(r => Object.assign(r, q.w.p));
        out = { data: noRow ? [] : rows, error: null };
      } else out = single ? { data: rows[0] || null, error: null } : { data: rows, error: null, count: rows.length };
      return Promise.resolve(out).then(res, rej);
    },
  };
  return q;
};
const lab = (n, x = {}) => ({ n, addr: n + ' St', lat: 35, lng: -80, hrs: 'Mon–Fri 8–5', h: [{ d: [1, 2, 3, 4, 5], o: 480, c: 1020 }], ...x });
const book = { info: 'My Lab Group', phone: '555-0100', sites: [lab('North', { h: [{ d: [1, 2, 3, 4, 5], o: 480, c: 1020, l: 1 }], hrs: 'closed 1–2' }), lab('South')] };
const signIn = id => run(`currentUser=null; onSignedIn({id:'${id}',email:'${id}@example.com',app_metadata:{},user_metadata:{}})`);

(async () => {
  run(`sb.from=__from; sb.auth.refreshSession=async()=>({}); toasts=[]; showToast=m=>toasts.push(m); showUndoToast=(m,f)=>{undo=f}; var undo=null;
    setupStaticUI=()=>{}; buildFromSettings=()=>{}; updateDateStripLabel=()=>{}; renderStats=()=>{}; osrmRoute=async()=>null;`);
  db.user_settings = [{ user_id: 'old', weekly_target: 25, home_label: 'Old home', home_lat: 35.1, home_lng: -80.9, labs: book }];
  db.visits = [{ id: 1, user_id: 'old', num: 1, name: 'Pat', addr: '1 Main', date: run(`todayStr()`), time: '09:00', dur: 30, cat: 'routine', type: 'x', status: 'pending', lat: 35.2, lng: -80.8 }];

  console.log('An account that already exists');
  await signIn('old');
  ok(run(`homeCoords.label`) === 'Old home' && run(`weeklyTarget`) === 25, 'keeps its home base and settings');
  ok(run(`JSON.stringify(labBook.sites)`) === JSON.stringify(book.sites) && run(`labBook.info`) === 'My Lab Group', 'keeps every lab exactly, with hours and contact line');
  run(`renderLabs()`);
  ok(els['labs-list'].innerHTML.includes('North') && els['labs-foot'].innerHTML.includes('555-0100'), 'and shows them');

  console.log('Someone new signs in on the same phone, without a restart');
  await signIn('new');
  const row = db.user_settings.find(r => r.user_id === 'new');
  ok(row && row.home_lat === null && row.home_label === null, "the last person's home address is not saved into the new account");
  ok(run(`homeCoords`) === null && run(`visits.length`) === 0 && run(`labBook.sites.length`) === 0, 'no home base, visits or labs');
  ok(run(`weeklyTarget`) === 30, 'default weekly goal');
  run(`renderLabs();renderList()`);
  ok(els['labs-list'].innerHTML.includes('No labs yet') && !/tel:/.test(els['labs-foot'].innerHTML), 'the Labs tab is empty and says how to start');
  ok(els['visit-list-container'].innerHTML.includes('Set your home base'), 'asks for a home base');
  fail = true; await signIn('third');
  ok(run(`homeCoords`) === null && run(`visits.length+labBook.sites.length`) === 0, "a failed load never leaves the last person's details showing");
  fail = false; run(`clearTimeout(loadRetry)`);

  console.log('Without a home base');
  await signIn('new');
  const v = (id, lat, t) => `{id:${id},num:${id},name:'P${id}',addr:'${id} St',date:todayStr(),time:'${t}',dur:30,type:'x',cat:'routine',notes:'',status:'pending',phone:'',pay:null,coords:{lat:${lat},lng:-80}}`;
  run(`listSelectedDate=todayStr(); visits=[${v(1, 35, '09:00')},${v(2, 35.1, '10:00')},${v(3, 35.2, '11:00')}]`);
  const leg = run(`haversine({lat:35,lng:-80},{lat:35.1,lng:-80})`);
  ok(Math.abs(run(`calcTotalMiles()`) - 2 * leg) < 0.01, 'mileage is only between stops');
  ok(run(`legInfoFor(visits[0])`) === null && Math.abs(run(`legInfoFor(visits[1]).miles`) - leg) < 0.01, 'the first stop has no distance');
  run(`roadRouteState={key:routeKeyFor(currentRouteCoords()),data:{miles:9,legMiles:[4,5],legSecs:[60,120],geometry:[]}}`);
  ok(run(`legInfoFor(visits[1]).miles`) === 4 && run(`legInfoFor(visits[2]).miles`) === 5, 'road miles line up with the right stops');
  ok(run(`Object.values(computeEtas(todayStr()).etas).every(Number.isFinite)`), 'arrival times still work');
  run(`renderDaySub()`); ok(/done ~/.test(els['date-strip-sub'].textContent), 'the header says done, not home');
  let url = ''; ctx.open = u => { url = u; };
  run(`openFullRoute()`); ok(!/origin=/.test(url) && /destination=3%20St/.test(url), 'Google Maps starts from where they are and ends at the last stop');
  let asked = 0; ctx.fetch = async () => { asked++; throw new Error('offline'); };
  await run(`fetchWeather(todayStr())`); ok(asked === 0, 'no weather request, so no location is sent');
  run(`homeCoords={lat:34.9,lng:-80,label:'H'}`);
  ok(Math.abs(run(`calcTotalMiles()`) - 6 * leg) < 0.01, 'setting one counts the round trip again');
  run(`homeCoords=null`);

  console.log('Changing labs');
  await signIn('old'); sent.length = 0;
  const F = (o) => Object.entries(o).forEach(([k, x]) => { ctx.document.getElementById('lab-' + k).value = x; });
  run(`openLabPanel()`); F({ name: 'East', addr: '9 East St', open: '08:30', close: '17:00' }); run(`window._pendingLabCoords={lat:35.3,lng:-80.7}`);
  await run(`saveLab()`);
  ok(sent.length === 1 && Object.keys(sent[0].p).join() === 'labs' && sent[0].where.user_id === 'old', 'adding writes only the labs, only to their own row');
  ok(run(`labBook.sites.length`) === 3 && run(`labBook.sites[2].hrs`) === 'Mon–Fri 8:30 AM–5 PM', 'with readable hours');
  run(`openLabPanel(0)`); F({ name: 'North 2' }); await run(`saveLab()`);
  ok(run(`JSON.stringify([labBook.sites[0].n,labBook.sites[0].hrs,labBook.sites[0].h])`) === JSON.stringify(['North 2', 'closed 1–2', book.sites[0].h]), 'renaming keeps hours the form cannot show');
  run(`openLabPanel(1)`); await run(`removeLab()`);
  ok(run(`labBook.sites.map(l=>l.n).join()`) === 'North 2,East', 'remove'); await run(`undo()`);
  ok(run(`labBook.sites.map(l=>l.n).join()`) === 'North 2,South,East', 'and undo');
  noRow = true; run(`openLabPanel(1)`); await run(`removeLab()`); noRow = false;
  ok(run(`labBook.sites.length`) === 3, 'nothing changes on screen if nothing was saved');
  sent.length = 0; await run(`saveUserSettings()`);
  ok(sent.length === 1 && !('labs' in sent[0].p), 'saving other settings never touches labs');
  run(`outbox=[{kind:'settings-upsert',row:settingsRow()}]`); await run(`loadAllDataFromSupabase()`);
  ok(run(`labBook.sites.length`) === 3, 'nor does a settings change still waiting to be sent'); run(`outbox=[]`);
  run(`labBook=cleanLabs({sites:[{n:'<img src=x>',addr:'<b>a</b>',lat:1,lng:2,note:'<i>'},{n:'bad'}],info:'<u>'});renderLabs()`);
  ok(run(`labBook.sites.length`) === 1 && !/<img|<b>a|<i>|<u>/.test(els['labs-list'].innerHTML + els['labs-foot'].innerHTML), 'lab text is escaped and broken entries are dropped');
  finish();
})().catch(crash);

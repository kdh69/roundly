// The iPhone app loads this same page inside a Capacitor shell. These tests
// fake the shell and check each path that differs there, and that a browser
// still gets the normal behaviour.
const { ctx, els, run, ok, finish, crash } = require('./harness.js');
const npi = require('../netlify/functions/npi.js');
ctx.Blob = Blob;
const wait = ms => new Promise(r => setTimeout(r, ms));
const fire = {}, calls = [];
const rec = (name, ret) => async (...a) => { calls.push([name, ...a]); return typeof ret === 'function' ? ret(...a) : ret; };
const last = name => [...calls].reverse().find(c => c[0] === name);

(async () => {
  console.log('In a browser');
  ok(run(`isNativeApp()`) === false && run(`nativePlugin('Share')`) === undefined, 'not the app');
  run(`globalThis.clicked=''; URL.createObjectURL=()=>'blob:x'; document.createElement=()=>({click(){clicked=this.download}})`);
  ok(await run(`saveFile('a.txt','text/plain','hi')`) === true && ctx.clicked === 'a.txt', 'files download');
  run(`navigator.geolocation={watchPosition:()=>7,clearWatch:id=>{globalThis.cleared=id},getCurrentPosition:ok=>ok({web:1})}`);
  ok(run(`geoWatch(()=>{},{})`) === 7, 'web location is used');
  run(`geoStop(7)`); ok(ctx.cleared === 7, 'and stopped');

  let shareFails = null, cb;
  ctx.Capacitor = {
    isNativePlatform: () => true,
    Plugins: {
      App: { addListener: (e, f) => { fire[e] = f; } },
      Browser: { addListener: (e, f) => { fire[e] = f; }, open: rec('open'), close: rec('close') },
      Filesystem: { writeFile: rec('write', { uri: 'file:///c/a.json' }), deleteFile: rec('delete') },
      Share: { share: rec('share', () => { if (shareFails) throw new Error(shareFails); return {}; }) },
      KeepAwake: { keepAwake: rec('awake'), allowSleep: rec('sleep') },
      Geolocation: { watchPosition: (o, f) => { cb = f; return 'w1'; }, clearWatch: rec('clearWatch'), getCurrentPosition: rec('pos', { coords: { latitude: 1, longitude: 2 } }) },
      SystemBars: { setStyle: rec('bars') },
      AppleSignIn: { signIn: rec('apple', { identityToken: 'tok', name: 'Test Person' }) },
    },
  };
  Object.assign(ctx.location, { protocol: 'capacitor:', host: 'localhost', origin: 'null' });
  ctx.crypto = require('crypto').webcrypto;

  console.log('Signing in with Google in the app');
  run(`globalThis.auth=[]; Object.assign(sb.auth,{
    signInWithOAuth:async o=>{auth.push(['oauth',o]);return {data:{url:'https://accounts.example/x'},error:null}},
    exchangeCodeForSession:async c=>{auth.push(['code',c]);return {error:null}},
    signInWithIdToken:async o=>{auth.push(['idtoken',o]);return {error:null}},
    updateUser:async o=>{auth.push(['name',o]);return {}}}); setupNativeSignIn();`);
  ok(els['signin-apple-btn'].style.display === 'flex', 'the Apple button shows');
  await run(`signInWithGoogle()`);
  const o = ctx.auth[0][1].options;
  ok(o.redirectTo === 'app.roundly.mobile://signed-in' && o.skipBrowserRedirect === true, 'returns to the app');
  ok(last('open')[1].url === 'https://accounts.example/x', 'on a browser sheet, not inside the page');
  await fire.appUrlOpen({ url: 'evil://signed-in?code=1' });
  ok(ctx.auth.length === 1, 'other links are ignored');
  await fire.appUrlOpen({ url: 'app.roundly.mobile://signed-in?code=abc#' });
  ok(ctx.auth[1].join() === 'code,abc' && last('close'), 'the code is exchanged and the sheet closes');
  await fire.appUrlOpen({ url: 'app.roundly.mobile://signed-in?error=x&error_description=Access+denied' });
  ok(els['signin-error'].textContent === 'Sign-in failed: Access denied', 'a refusal is explained');
  run(`signInBusy('Google')`); fire.browserFinished();
  ok(!els['signin-loading'].classList.contains('show'), 'closing the sheet clears "Connecting…"');

  console.log('Signing in with Apple');
  ctx.auth.length = 0;
  await run(`signInWithApple()`);
  const sent = last('apple')[1].nonce, raw = ctx.auth[0][1].nonce;
  ok(sent === require('crypto').createHash('sha256').update(raw).digest('hex') && raw !== sent, 'Apple gets the hash, Supabase the original');
  ok(ctx.auth[0][1].token === 'tok' && ctx.auth[1][1].data.full_name === 'Test Person', 'token and first-time name are used');
  ctx.Capacitor.Plugins.AppleSignIn.signIn = async () => { throw Object.assign(new Error('x'), { code: 'CANCELED' }); };
  await run(`signInWithApple()`);
  ok(!els['signin-error'].classList.contains('show'), 'cancelling is not an error');

  console.log('Files, screen and location');
  ok(await run(`saveFile('a.json','application/json','{}')`) === true && last('share')[1].files[0] === 'file:///c/a.json', 'files go to the share sheet');
  await wait(5); ok(last('delete')[1].path === 'a.json', 'the temporary copy is deleted');
  calls.length = 0; shareFails = 'Share canceled';
  ok(await run(`saveFile('a.json','application/json','{}')`) === false && last('delete'), 'cancelling still deletes it, and says nothing was saved');
  run(`acquireWakeLock()`); ok(last('awake'), 'Drive Mode keeps the screen on');
  run(`releaseWakeLock()`); ok(last('sleep'), 'and lets it sleep after');
  run(`globalThis.got=[]; globalThis.wid=geoWatch(p=>got.push(p),{})`);
  cb(null, new Error('x')); cb({ coords: { latitude: 1 } });
  ok(ctx.got.length === 1, 'location errors are not mistaken for positions');
  run(`geoStop(wid)`); await wait(5); ok(last('clearWatch')[1].id === 'w1', 'watching stops');
  run(`themeMode='dark'; applyTheme()`); ok(last('bars')[1].style === 'DARK', 'status bar follows the theme');
  run(`document.getElementById('signin-screen').style.display='none'; themeMode='light'; applyTheme()`); ok(last('bars')[1].style === 'LIGHT', 'dark clock on the light theme');
  run(`showLockScreen()`); ok(last('bars')[1].style === 'DARK', 'white clock on the lock screen');
  run(`hideLockScreen()`); ok(last('bars')[1].style === 'LIGHT', 'and back after unlocking');
  let asked = ''; ctx.fetch = async u => { asked = String(u); return { ok: true, status: 200, json: async () => ({ results: [] }) }; };
  await run(`npiSearch('smith')`).catch(() => {});
  ok(asked.startsWith('https://roundly-app.netlify.app/.netlify/functions/npi?'), 'doctor search calls the website, not the phone');

  console.log('Error reports from the app');
  ok(run(`scrubErrStack('renderList@capacitor://localhost/index.html:10:5')`).ours === true, 'our own code is recognised');
  ok(run(`errPlatform()`).endsWith(' App Store'), 'and labelled as the App Store build');

  console.log('Doctor search server');
  const h = async origin => (await npi.handler({ httpMethod: 'OPTIONS', headers: { origin } })).headers['Access-Control-Allow-Origin'];
  ok(await h('capacitor://localhost') === 'capacitor://localhost', 'the app is allowed');
  ok(await h('https://evil.example') === 'https://roundly-app.netlify.app', 'other sites are not');

  finish();
})().catch(crash);

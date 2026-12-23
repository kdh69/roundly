// Everything that must pass before a deploy. Netlify runs this as the build
// command, so a failure stops the deploy and the last good version stays live.
// Run locally: node tests/check.js   (no deps; Node 18+)
const fs = require('fs');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const root = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const problems = [];

// 1. index.html: inline JS parses, <div>s balance, nothing loads from a CDN.
const html = read('index.html');
const js = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n;\n');
if (js.length < 1000) problems.push('index.html: inline script is missing');
try { new Function(js); } catch (e) { problems.push('index.html: script does not parse: ' + e.message); }
const open = (html.match(/<div\b/g) || []).length, close = (html.match(/<\/div>/g) || []).length;
if (open !== close) problems.push(`index.html: ${open} <div> vs ${close} </div>`);
for (const tag of html.match(/<(script|link)\b[^>]*(src|href)=["'](https?:)?\/\/[^>]*>/g) || []) problems.push('index.html: loads from another host (self-host it under vendor/): ' + tag);

// 2. sw.js parses and every file it precaches exists.
const sw = read('sw.js');
try { new Function(sw); } catch (e) { problems.push('sw.js does not parse: ' + e.message); }
for (const m of sw.matchAll(/'(\/(?:vendor\/|manifest)[^']+)'/g)) {
  if (m[1] !== '/vendor/' && !fs.existsSync(path.join(root, m[1]))) problems.push('sw.js precaches a missing file: ' + m[1]);
}

// 3. The repo root is the public site: every internal root file needs a 404 rule.
const toml = read('netlify.toml');
const internal = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n')
  .filter(f => /^[^/.]+\.(md|sql|json)$/.test(f) && f !== 'manifest.json');
for (const f of internal) if (!toml.includes(`from = "/${f}"`)) problems.push(`netlify.toml: /${f} would be public, add a 404 rule`);

// 4. No server-side secrets in the page (the anon key is meant to be public).
for (const t of html.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g) || []) {
  if (Buffer.from(t.split('.')[1], 'base64').toString().includes('service_role')) problems.push('index.html: contains a service_role key');
}

// 5. Pop-up messages must fade out when hidden. Sliding them off the top isn't
// enough on an iPhone, where the safe area pushes them down over the clock.
for (const c of ['toast', 'undo-bar']) {
  const hidden = (html.match(new RegExp('^\\.' + c + '\\{([^}]*)\\}', 'm')) || [])[1] || '';
  const shown = (html.match(new RegExp('^\\.' + c + '\\.show\\{([^}]*)\\}', 'm')) || [])[1] || '';
  if (!/opacity:0/.test(hidden) || !/opacity:1/.test(shown)) problems.push(`index.html: .${c} must be invisible until .show`);
}

// 6. One set of text sizes, and no emoji (they look different on every phone;
// use a line icon from ICONS). ✓ and ✕ are ordinary text and fine.
for (const m of html.matchAll(/font-size:(?!var\(--fs-(?:tiny|small|body|large|title|big|huge)\)|inherit)[^;}"]*/g)) problems.push(`index.html: ${m[0]} is not one of the --fs- sizes`);
for (const m of html.matchAll(/(?![✓✕⌫⛶▾])[\p{Extended_Pictographic}\uFE0F]/gu)) if (!/[©®™]/.test(m[0])) problems.push(`index.html: emoji ${m[0]} on line ${html.slice(0, m.index).split('\n').length}`);

// 7. Every database table is locked to its owner. A table without row level
// security would be readable by anyone holding the public key in this page.
const migDir = path.join(__dirname, '..', 'supabase', 'migrations');
const sql = fs.readdirSync(migDir).sort().map(f => fs.readFileSync(path.join(migDir, f), 'utf8')).join('\n').replace(/--.*$/gm, '').toLowerCase();
const tables = [...sql.matchAll(/create table (?:if not exists )?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/g)];
if (tables.length < 6 || tables.length !== (sql.match(/create table/g) || []).length) problems.push('migrations: could not read every create table');
for (const [, name, body] of tables) {
  if (!new RegExp(`alter table (?:public\\.)?${name} enable row level security`).test(sql)) problems.push(`migrations: ${name} has no row level security`);
  if (!/user_id uuid[^,]*references auth\.users\(id\) on delete cascade/.test(body)) problems.push(`migrations: ${name} needs user_id ... references auth.users(id) on delete cascade`);
  if (!new RegExp(`revoke all on [^;]*\\b${name}\\b[^;]* from [^;]*\\banon\\b`).test(sql)) problems.push(`migrations: ${name} is not closed to signed-out visitors (revoke all ... from anon)`);
}
for (const [p] of sql.matchAll(/create policy[^;]*;/g)) for (const [, rule] of p.matchAll(/(?:using|with check) (\(.*?\))(?= with check|;|$)/g))
  if (!/^\(\(?(?:select )?auth\.uid\(\)\)? = user_id\)$/.test(rule)) problems.push(`migrations: policy is not "only my own rows": ${p.slice(0, 90)}`);
if (/disable row level security|no force row level|security definer(?! set search_path = '')/.test(sql) || /grant [^;]* to [^;]*\banon\b/.test(sql)) problems.push('migrations: something loosens access');

if (problems.length) { console.error('CHECK FAILED\n - ' + problems.join('\n - ')); process.exit(1); }
console.log('Static checks passed');

// 8. Behaviour tests, side by side.
Promise.all(['hipaa_tests.js', 'error_tests.js', 'visits_tests.js', 'native_tests.js', 'offline_tests.js', 'account_tests.js'].map(f => new Promise(done => {
  const p = spawn(process.execPath, [path.join(__dirname, f)]);
  let out = '';
  p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
  p.on('close', code => { console.log(`\n── ${f}\n${out.trimEnd()}`); done(code); });
}))).then(codes => process.exit(codes.some(Boolean) ? 1 : 0));

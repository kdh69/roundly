// Error reports carry a "version": the first 8 hex of the page script's SHA-256.
//   node tests/version.js            → version of the working copy
//   node tests/version.js 1a2b3c4d   → the commit that produced it
// Then open index.html at that commit; report line numbers match it exactly.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const git = (...a) => execFileSync('git', a, { cwd: require('path').join(__dirname, '..'), encoding: 'utf8', maxBuffer: 1e8 });
const versionOf = html => {
  const js = [...html.replace(/\r\n/g, '\n').matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('');
  return crypto.createHash('sha256').update(js).digest('hex').slice(0, 8);
};
if (require.main === module) {
  const want = process.argv[2];
  if (!want) console.log(versionOf(require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8')));
  else {
    const hit = git('log', '--format=%h %ad %s', '--date=short', '--', 'index.html').trim().split('\n')
      .find(l => versionOf(git('show', l.split(' ')[0] + ':index.html')) === want);
    console.log(hit || 'No commit has that version');
    process.exit(hit ? 0 : 1);
  }
}
module.exports = { versionOf };

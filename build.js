// Runs on Vercel at build time: hashes the admin codes from environment
// variables and writes a deployable copy of index.html into dist/.
const fs = require('fs');
const crypto = require('crypto');

const sha256 = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

const admin = process.env.ADMIN_CODE;
const editor = process.env.EDITOR_CODE;

if (!admin || !editor) {
  console.error('Missing env var: set ADMIN_CODE and EDITOR_CODE in Vercel (Settings -> Environment Variables).');
  process.exit(1);
}

const html = fs
  .readFileSync('index.html', 'utf8')
  .replaceAll('__ADMIN_CODE_HASH__', sha256(admin))
  .replaceAll('__EDITOR_CODE_HASH__', sha256(editor));

fs.mkdirSync('dist', { recursive: true });
fs.writeFileSync('dist/index.html', html);
console.log('Built dist/index.html');

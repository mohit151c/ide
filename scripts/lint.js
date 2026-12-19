// Syntax-checks every JavaScript file (main, preload and renderer modules).
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const roots = ['src', 'test', 'scripts'];
let failed = 0;
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (p.endsWith('.js')) {
      try { execFileSync(process.execPath, ['--check', p], { stdio: 'pipe' }); } catch (err) { failed++; console.error(String(err.stderr || err.message)); }
    }
  }
};
for (const r of roots) if (fs.existsSync(r)) walk(r);
if (failed) { console.error(`${failed} file(s) failed`); process.exit(1); }
console.log('lint ok');

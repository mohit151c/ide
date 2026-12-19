'use strict';
// Apps started from the GNOME app grid do not get the PATH that a terminal has
// (~/.local/bin, pyenv shims, npm globals...). Like VS Code, we ask the user's
// login shell for its environment once at startup and merge it in.
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');

function resolveShellEnv(timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (process.platform === 'win32') return resolve({});
    const shell = process.env.SHELL || '/bin/bash';
    const mark = '__AETHER_ENV_' + Date.now() + '__';
    let out = '';
    let done = false;
    let child;
    const finish = (env) => {
      if (done) return;
      done = true;
      try { child && child.kill(); } catch (_) { /* ignore */ }
      resolve(env || {});
    };
    try {
      child = spawn(shell, ['-ilc', `echo -n ${mark}; env -0; echo -n ${mark}`], {
        stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, AETHER_RESOLVING_ENV: '1' },
        detached: false,
      });
    } catch (_) {
      return finish({});
    }
    child.stdout.on('data', (d) => { out += d.toString('utf8'); });
    child.on('error', () => finish({}));
    child.on('close', () => {
      const parts = out.split(mark);
      if (parts.length < 3) return finish({});
      const env = {};
      for (const entry of parts[1].split('\0')) {
        const i = entry.indexOf('=');
        if (i > 0) env[entry.slice(0, i)] = entry.slice(i + 1);
      }
      finish(env);
    });
    setTimeout(() => finish({}), timeoutMs);
  });
}

function extraPathDirs() {
  const h = os.homedir();
  return [
    path.join(h, '.local', 'bin'),
    path.join(h, '.claude', 'local'),
    path.join(h, '.pyenv', 'shims'),
    path.join(h, '.pyenv', 'bin'),
    path.join(h, '.npm-global', 'bin'),
    path.join(h, '.cargo', 'bin'),
    path.join(h, 'go', 'bin'),
    '/usr/local/bin',
  ];
}

async function applyShellEnv() {
  const env = await resolveShellEnv();
  const skip = new Set(['PWD', 'OLDPWD', 'SHLVL', '_', 'AETHER_RESOLVING_ENV']);
  for (const [k, v] of Object.entries(env)) {
    if (!skip.has(k)) process.env[k] = v;
  }
  const parts = (process.env.PATH || '/usr/bin:/bin').split(':');
  for (const d of extraPathDirs()) if (!parts.includes(d)) parts.push(d);
  process.env.PATH = parts.filter(Boolean).join(':');
  return env;
}

module.exports = { applyShellEnv, resolveShellEnv };

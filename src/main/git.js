'use strict';
const { execFile } = require('child_process');
const path = require('path');

function git(cwd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd, timeout: opts.timeout || 60000, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || stdout || err.message || '').toString().trim();
        const e = new Error(msg || 'git failed');
        e.code = err.code;
        return reject(e);
      }
      resolve(stdout.toString());
    });
  });
}

async function root(cwd) {
  try { return (await git(cwd, ['rev-parse', '--show-toplevel'], { timeout: 5000 })).trim(); } catch (_) { return null; }
}

function parseStatus(out) {
  const lines = out.split('\n');
  const info = { branch: '', upstream: '', ahead: 0, behind: 0, files: [] };
  for (const line of lines) {
    if (!line) continue;
    if (line.startsWith('## ')) {
      const head = line.slice(3);
      const m = head.match(/^(?:No commits yet on |Initial commit on )?([^.\s]+)(?:\.\.\.(\S+))?(?: \[(.*)\])?/);
      if (m) {
        info.branch = m[1];
        info.upstream = m[2] || '';
        const ab = m[3] || '';
        const a = ab.match(/ahead (\d+)/); const b = ab.match(/behind (\d+)/);
        info.ahead = a ? +a[1] : 0; info.behind = b ? +b[1] : 0;
      }
      if (head.startsWith('HEAD (no branch)')) info.branch = 'detached';
      continue;
    }
    const x = line[0]; const y = line[1];
    let file = line.slice(3);
    let from = null;
    const arrow = file.indexOf(' -> ');
    if (arrow >= 0) { from = file.slice(0, arrow); file = file.slice(arrow + 4); }
    file = file.replace(/^"(.*)"$/, '$1');
    info.files.push({ path: file, from, index: x, work: y, staged: x !== ' ' && x !== '?', untracked: x === '?' });
  }
  return info;
}

async function status(cwd) {
  const r = await root(cwd);
  if (!r) return { repo: false };
  const out = await git(r, ['status', '--porcelain=v1', '-b', '-uall']);
  return { repo: true, root: r, ...parseStatus(out) };
}

async function headContent(repoRoot, file) {
  const rel = path.relative(repoRoot, file);
  try { return await git(repoRoot, ['show', `HEAD:${rel}`]); } catch (_) { return ''; }
}

async function stage(repoRoot, files) { await git(repoRoot, ['add', '--', ...files]); }
async function unstage(repoRoot, files) {
  try { await git(repoRoot, ['restore', '--staged', '--', ...files]); } catch (_) { await git(repoRoot, ['rm', '--cached', '-r', '--', ...files]); }
}
async function discard(repoRoot, files, untracked) {
  if (untracked) await git(repoRoot, ['clean', '-f', '--', ...files]);
  else await git(repoRoot, ['restore', '--worktree', '--', ...files]);
}
async function commit(repoRoot, message, all) {
  const args = ['commit', '-m', message];
  if (all) args.splice(1, 0, '-a');
  return git(repoRoot, args);
}
async function branches(repoRoot) {
  const out = await git(repoRoot, ['branch', '--format=%(refname:short)%09%(HEAD)']);
  return out.split('\n').filter(Boolean).map((l) => { const [name, head] = l.split('\t'); return { name, current: head === '*' }; });
}
async function checkout(repoRoot, branch, create) { return git(repoRoot, create ? ['checkout', '-b', branch] : ['checkout', branch]); }
async function pull(repoRoot) { return git(repoRoot, ['pull', '--ff-only'], { timeout: 120000 }); }
async function push(repoRoot) {
  try { return await git(repoRoot, ['push'], { timeout: 120000 }); } catch (e) {
    if (/no upstream branch/i.test(e.message)) {
      const b = (await git(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim();
      return git(repoRoot, ['push', '-u', 'origin', b], { timeout: 120000 });
    }
    throw e;
  }
}
async function fetch(repoRoot) { return git(repoRoot, ['fetch', '--all', '--prune'], { timeout: 120000 }); }
async function init(dir) { return git(dir, ['init']); }
async function log(repoRoot, n = 30) {
  const out = await git(repoRoot, ['log', `-n${n}`, '--pretty=format:%h%x09%an%x09%ar%x09%s']);
  return out.split('\n').filter(Boolean).map((l) => { const [hash, author, when, subject] = l.split('\t'); return { hash, author, when, subject }; });
}

module.exports = { status, parseStatus, headContent, stage, unstage, discard, commit, branches, checkout, pull, push, fetch, init, log, root };

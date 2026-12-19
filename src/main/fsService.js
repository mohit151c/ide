'use strict';
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');

const MAX_EDIT_SIZE = 25 * 1024 * 1024;
const MAX_SEARCH_FILE = 2 * 1024 * 1024;
const BIN_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp', '.pdf', '.zip', '.gz', '.xz', '.tar',
  '.7z', '.so', '.o', '.a', '.out', '.exe', '.dll', '.class', '.jar', '.pyc', '.vvp', '.fst', '.bin', '.mp3', '.mp4',
  '.woff', '.woff2', '.ttf', '.otf']);

async function readDir(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const out = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    let isDir = e.isDirectory();
    const isSymlink = e.isSymbolicLink();
    if (isSymlink) {
      try { isDir = (await fsp.stat(full)).isDirectory(); } catch (_) { isDir = false; }
    }
    out.push({ name: e.name, path: full, isDir, isSymlink });
  }
  out.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : a.isDir ? -1 : 1));
  return out;
}

function looksBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

async function readFile(file) {
  const st = await fsp.stat(file);
  if (st.isDirectory()) throw new Error('Is a directory');
  if (st.size > MAX_EDIT_SIZE) return { tooLarge: true, size: st.size, content: '' };
  const buf = await fsp.readFile(file);
  if (looksBinary(buf)) return { binary: true, size: st.size, content: '' };
  return { content: buf.toString('utf8'), size: st.size, mtime: st.mtimeMs };
}

async function readFileBase64(file) {
  const st = await fsp.stat(file);
  if (st.size > MAX_EDIT_SIZE) throw new Error('File too large');
  return (await fsp.readFile(file)).toString('base64');
}

async function writeFile(file, content) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, content, 'utf8');
  const st = await fsp.stat(file);
  return { mtime: st.mtimeMs };
}

async function create(target, isDir) {
  if (fs.existsSync(target)) throw new Error(`${path.basename(target)} already exists`);
  if (isDir) await fsp.mkdir(target, { recursive: true });
  else {
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, '', { flag: 'wx' });
  }
  return true;
}

async function rename(from, to) {
  if (from === to) return true;
  if (fs.existsSync(to)) throw new Error(`${path.basename(to)} already exists`);
  await fsp.rename(from, to);
  return true;
}

async function copy(from, to) {
  let dest = to;
  let i = 1;
  while (fs.existsSync(dest)) {
    const ext = path.extname(to);
    dest = path.join(path.dirname(to), `${path.basename(to, ext)} copy${i > 1 ? ' ' + i : ''}${ext}`);
    i++;
  }
  await fsp.cp(from, dest, { recursive: true, errorOnExist: true });
  return dest;
}

async function remove(target, trashFn) {
  if (trashFn) {
    try { await trashFn(target); return true; } catch (_) { /* fall back to delete */ }
  }
  await fsp.rm(target, { recursive: true, force: true });
  return true;
}

function isExcluded(name, excludes) {
  return excludes.includes(name);
}

async function listFiles(root, excludes, limit = 30000) {
  const out = [];
  async function walk(dir, depth) {
    if (out.length >= limit || depth > 25) return;
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entries) {
      if (out.length >= limit) return;
      if (isExcluded(e.name, excludes)) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (e.isFile() || e.isSymbolicLink()) out.push(full);
    }
  }
  await walk(root, 0);
  return out;
}

function escapeRegExp(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

async function search(root, query, opts, excludes) {
  const { regex = false, caseSensitive = false, wholeWord = false, include = '' } = opts || {};
  if (!query) return { results: [], truncated: false };
  let source = regex ? query : escapeRegExp(query);
  if (wholeWord) source = `\\b${source}\\b`;
  let re;
  try { re = new RegExp(source, caseSensitive ? 'g' : 'gi'); } catch (e) { throw new Error('Invalid regular expression: ' + e.message); }
  const includeExts = include.split(',').map((s) => s.trim()).filter(Boolean).map((s) => s.replace(/^\*/, ''));
  const files = await listFiles(root, excludes);
  const results = [];
  let matches = 0;
  const LIMIT = 5000;
  for (const f of files) {
    if (matches >= LIMIT) break;
    if (BIN_EXT.has(path.extname(f).toLowerCase())) continue;
    if (includeExts.length && !includeExts.some((x) => f.endsWith(x))) continue;
    let st;
    try { st = await fsp.stat(f); } catch (_) { continue; }
    if (!st.isFile() || st.size > MAX_SEARCH_FILE) continue;
    let buf;
    try { buf = await fsp.readFile(f); } catch (_) { continue; }
    if (looksBinary(buf)) continue;
    const lines = buf.toString('utf8').split(/\r?\n/);
    const fileMatches = [];
    for (let i = 0; i < lines.length && matches < LIMIT; i++) {
      re.lastIndex = 0;
      const line = lines[i];
      let m;
      while ((m = re.exec(line)) !== null) {
        fileMatches.push({ line: i + 1, col: m.index + 1, len: Math.max(1, m[0].length), text: line.length > 300 ? line.slice(0, 300) : line });
        matches++;
        if (m[0].length === 0) re.lastIndex++;
        if (matches >= LIMIT) break;
      }
    }
    if (fileMatches.length) results.push({ file: f, matches: fileMatches });
  }
  return { results, truncated: matches >= LIMIT, total: matches };
}

async function replaceAll(root, query, replacement, opts, excludes) {
  const { results } = await search(root, query, opts, excludes);
  const { regex = false, caseSensitive = false, wholeWord = false } = opts || {};
  let source = regex ? query : escapeRegExp(query);
  if (wholeWord) source = `\\b${source}\\b`;
  const re = new RegExp(source, caseSensitive ? 'g' : 'gi');
  let changed = 0;
  for (const r of results) {
    const text = await fsp.readFile(r.file, 'utf8');
    const next = text.replace(re, regex ? replacement : () => replacement);
    if (next !== text) { await fsp.writeFile(r.file, next, 'utf8'); changed++; }
  }
  return { files: changed };
}

// One non-recursive watcher per directory the UI cares about.
class Watcher {
  constructor(onChange) {
    this.onChange = onChange;
    this.watchers = new Map();
    this.timers = new Map();
  }
  watch(dir) {
    if (this.watchers.has(dir)) return;
    try {
      const w = fs.watch(dir, { persistent: false }, (_type, name) => {
        const key = dir;
        clearTimeout(this.timers.get(key));
        this.timers.set(key, setTimeout(() => {
          this.timers.delete(key);
          this.onChange({ dir, name: name ? String(name) : null });
        }, 120));
      });
      w.on('error', () => this.unwatch(dir));
      this.watchers.set(dir, w);
    } catch (_) { /* dir may not exist */ }
  }
  unwatch(dir) {
    const w = this.watchers.get(dir);
    if (w) { try { w.close(); } catch (_) { /* ignore */ } }
    this.watchers.delete(dir);
  }
  dispose() { for (const d of [...this.watchers.keys()]) this.unwatch(d); }
}

module.exports = { readDir, readFile, readFileBase64, writeFile, create, rename, copy, remove, listFiles, search, replaceAll, Watcher, looksBinary };

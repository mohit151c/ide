'use strict';
const os = require('os');
const fs = require('fs');

let pty = null;
let ptyError = null;
try {
  pty = require('node-pty');
} catch (e) {
  ptyError = e;
}

class PtyService {
  constructor() {
    this.terms = new Map();
    this.nextId = 1;
  }

  available() { return { ok: !!pty, error: ptyError ? String(ptyError.message || ptyError) : null }; }

  defaultShell(pref) {
    const candidates = [pref, process.env.SHELL, '/bin/bash', '/usr/bin/bash', '/bin/sh'];
    for (const c of candidates) {
      if (c && fs.existsSync(c)) return c;
    }
    return '/bin/sh';
  }

  /**
   * opts: { cwd, cols, rows, shell, command } — if command is set, it is run with
   * `shell -lc command` (so login PATH applies) and the pty ends when it finishes.
   */
  create(webContents, opts) {
    if (!pty) throw new Error('Terminal backend (node-pty) failed to load: ' + (ptyError && ptyError.message));
    const id = this.nextId++;
    const shell = this.defaultShell(opts.shell);
    let cwd = opts.cwd && fs.existsSync(opts.cwd) ? opts.cwd : os.homedir();
    const args = opts.command ? ['-lc', opts.command] : [];
    const env = { ...process.env, ...(opts.env || {}), TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'AetherIDE' };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.ELECTRON_NO_ATTACH_CONSOLE;
    delete env.CHROME_DESKTOP;
    const p = pty.spawn(shell, args, {
      name: 'xterm-256color',
      cols: Math.max(2, opts.cols || 80),
      rows: Math.max(1, opts.rows || 24),
      cwd,
      env,
    });
    const entry = { p, wc: webContents, buffer: '', flushTimer: null };
    this.terms.set(id, entry);
    // Batch output so a chatty program cannot flood the IPC channel.
    p.onData((data) => {
      entry.buffer += data;
      if (!entry.flushTimer) {
        entry.flushTimer = setTimeout(() => {
          entry.flushTimer = null;
          const chunk = entry.buffer;
          entry.buffer = '';
          if (!entry.wc.isDestroyed()) entry.wc.send('pty:data', { id, data: chunk });
        }, 8);
      }
    });
    p.onExit(({ exitCode, signal }) => {
      const send = () => {
        if (!entry.wc.isDestroyed()) {
          if (entry.buffer) entry.wc.send('pty:data', { id, data: entry.buffer });
          entry.buffer = '';
          entry.wc.send('pty:exit', { id, code: exitCode, signal });
        }
        this.terms.delete(id);
      };
      if (entry.flushTimer) { clearTimeout(entry.flushTimer); entry.flushTimer = null; }
      setTimeout(send, 20);
    });
    return { id, shell, pid: p.pid };
  }

  write(id, data) { const t = this.terms.get(id); if (t) t.p.write(data); }

  resize(id, cols, rows) {
    const t = this.terms.get(id);
    if (t && cols > 1 && rows > 0) { try { t.p.resize(cols, rows); } catch (_) { /* ignore */ } }
  }

  kill(id) {
    const t = this.terms.get(id);
    if (!t) return;
    try { process.kill(-t.p.pid, 'SIGTERM'); } catch (_) { /* not a group leader */ }
    try { t.p.kill(); } catch (_) { /* ignore */ }
  }

  killAllFor(webContents) {
    for (const [id, t] of this.terms) if (t.wc === webContents) this.kill(id);
  }

  killAll() { for (const id of [...this.terms.keys()]) this.kill(id); }
}

module.exports = { PtyService };

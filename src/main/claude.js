'use strict';
// Talks to the user's own Claude Code CLI in print mode with streaming JSON,
// so the chat panel shows text, tool calls and sub-agents live.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { which } = require('./runner');
const { findClaude } = require('./toolchains');

const SYSTEM_HINT = 'You are running inside Aether IDE, a desktop code editor. The user sees your replies in a chat panel beside their editor. ' +
  'When you change files, edit them directly with your tools; the editor reloads changed files automatically. Keep answers focused and use fenced code blocks with a language tag.';

class ClaudeService {
  constructor(getSetting) {
    this.getSetting = getSetting;
    this.procs = new Map(); // chatId -> child
    this.features = null;
  }

  binary() {
    const pref = this.getSetting('claude.path');
    if (pref && fs.existsSync(pref)) return pref;
    return which('claude') || findClaude();
  }

  async info() {
    const bin = this.binary();
    if (!bin) return { installed: false };
    const version = await new Promise((resolve) => {
      execFile(bin, ['--version'], { timeout: 8000, env: cleanEnv() }, (err, out) => resolve(err ? '' : String(out).trim()));
    });
    if (!this.features) {
      const help = await new Promise((resolve) => {
        execFile(bin, ['--help'], { timeout: 8000, env: cleanEnv(), maxBuffer: 4 * 1024 * 1024 }, (err, out) => resolve(String(out || '')));
      });
      const modesMatch = help.match(/--permission-mode[\s\S]*?\(choices:([\s\S]*?)\)/);
      const modes = modesMatch ? [...modesMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]) : ['acceptEdits', 'bypassPermissions', 'default', 'plan'];
      this.features = {
        partial: help.includes('--include-partial-messages'),
        appendSystem: help.includes('--append-system-prompt'),
        modes,
      };
    }
    return { installed: true, path: bin, version, features: this.features };
  }

  agents(workspace) {
    const dirs = [];
    if (workspace) dirs.push({ dir: path.join(workspace, '.claude', 'agents'), scope: 'project' });
    dirs.push({ dir: path.join(os.homedir(), '.claude', 'agents'), scope: 'user' });
    const out = [];
    for (const { dir, scope } of dirs) {
      let files = [];
      try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')); } catch (_) { continue; }
      for (const f of files) {
        let name = f.replace(/\.md$/, '');
        let description = '';
        try {
          const txt = fs.readFileSync(path.join(dir, f), 'utf8');
          const fm = txt.match(/^---\n([\s\S]*?)\n---/);
          if (fm) {
            const n = fm[1].match(/^name:\s*(.+)$/m); if (n) name = n[1].trim().replace(/^["']|["']$/g, '');
            const d = fm[1].match(/^description:\s*(.+)$/m); if (d) description = d[1].trim().replace(/^["']|["']$/g, '');
          }
        } catch (_) { /* ignore */ }
        out.push({ name, description, scope });
      }
    }
    return out;
  }

  async send(webContents, req) {
    const { chatId, prompt, cwd, sessionId, model, permissionMode, allowedTools } = req;
    if (this.procs.has(chatId)) throw new Error('Claude is still answering in this chat.');
    const bin = this.binary();
    if (!bin) throw new Error('Claude Code is not installed.');
    if (!this.features) await this.info();
    const args = ['-p', '--output-format', 'stream-json', '--verbose'];
    if (this.features.partial) args.push('--include-partial-messages');
    if (permissionMode && permissionMode !== 'default' && this.features.modes.includes(permissionMode)) args.push('--permission-mode', permissionMode);
    if (model) args.push('--model', model);
    if (sessionId) args.push('--resume', sessionId);
    if (this.features.appendSystem) args.push('--append-system-prompt', SYSTEM_HINT);
    if (Array.isArray(allowedTools) && allowedTools.length) args.push('--allowedTools', ...allowedTools);

    const send = (type, payload) => { if (!webContents.isDestroyed()) webContents.send('claude:event', { chatId, type, payload }); };
    let child;
    try {
      child = spawn(bin, args, { cwd: cwd && fs.existsSync(cwd) ? cwd : os.homedir(), env: cleanEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      throw new Error('Could not start Claude Code: ' + e.message);
    }
    this.procs.set(chatId, child);
    let buf = '';
    let stderr = '';
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        try { send('message', JSON.parse(line)); } catch (_) { send('text', line); }
      }
    });
    child.stderr.on('data', (d) => { stderr += d.toString('utf8'); if (stderr.length > 20000) stderr = stderr.slice(-20000); });
    child.on('error', (e) => { send('error', e.message); });
    child.on('close', (code, signal) => {
      if (buf.trim()) { try { send('message', JSON.parse(buf.trim())); } catch (_) { send('text', buf.trim()); } }
      this.procs.delete(chatId);
      send('exit', { code, signal, stderr: stderr.trim() });
    });
    child.stdin.on('error', () => { /* process may exit early */ });
    child.stdin.end(prompt);
    return { started: true };
  }

  stop(chatId) {
    const c = this.procs.get(chatId);
    if (!c) return false;
    try { c.kill('SIGINT'); } catch (_) { /* ignore */ }
    setTimeout(() => { try { if (this.procs.get(chatId) === c) c.kill('SIGKILL'); } catch (_) { /* ignore */ } }, 3000);
    return true;
  }

  stopAll() { for (const id of [...this.procs.keys()]) this.stop(id); }
}

function cleanEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.CLAUDECODE; // don't make Claude think it's nested inside another Claude Code session
  delete env.CLAUDE_CODE_ENTRYPOINT;
  return env;
}

module.exports = { ClaudeService };

import { api, el, icon, basename, dirname, join, relative, fileBadge } from './util.js';
import { toast, confirm, prompt, quickPick } from './ui.js';

const LABEL = { M: 'Modified', A: 'Added', D: 'Deleted', R: 'Renamed', C: 'Copied', U: 'Conflict', '?': 'Untracked' };

export class GitView {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('view-git');
    this.status = { repo: false };
    this.busy = false;
    this.timer = null;
  }

  scheduleRefresh(ms = 600) { clearTimeout(this.timer); this.timer = setTimeout(() => this.refresh(), ms); }

  async refresh() {
    if (!this.app.folder) { this.status = { repo: false }; this.render(); this.publish(); return; }
    try { this.status = await api.call('git:status'); } catch (e) { this.status = { repo: false, error: e.message }; }
    this.render();
    this.publish();
  }

  publish() {
    const s = this.status;
    const badge = document.getElementById('git-badge');
    const n = s.repo ? s.files.length : 0;
    badge.hidden = !n; badge.textContent = n > 99 ? '99+' : n;
    const sb = document.getElementById('sb-branch');
    sb.hidden = !s.repo;
    if (s.repo) sb.querySelector('span:last-child').textContent = `${s.branch || '…'}${s.ahead ? ' ↑' + s.ahead : ''}${s.behind ? ' ↓' + s.behind : ''}${n ? ' •' : ''}`;
    this.app.explorer.setGitStatus(s);
  }

  async act(label, fn) {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try { const out = await fn(); if (label) toast(label, 'success', 2500); return out; } catch (e) { toast(e.message.split('\n').slice(0, 4).join('\n'), 'error', 8000); } finally { this.busy = false; await this.refresh(); }
  }

  render() {
    const s = this.status;
    this.root.innerHTML = '';
    const head = el('div', { class: 'view-head' }, el('span', { class: 'view-title', text: 'Source Control' }));
    this.root.append(head);
    if (!this.app.folder) { this.root.append(el('div', { class: 'empty-view' }, el('p', { text: 'Open a folder to use Git.' }))); return; }
    if (!s.repo) {
      this.root.append(el('div', { class: 'empty-view' }, el('p', { text: 'This folder is not a Git repository.' }),
        el('button', { class: 'btn primary block', onclick: () => this.act('Repository created', () => api.call('git:init')) }, 'Initialize Repository')));
      return;
    }
    head.append(el('div', { class: 'view-actions' },
      el('button', { class: 'icon-btn', title: 'Pull', html: icon('down'), onclick: () => this.act('Pulled', () => api.call('git:pull', s.root)) }),
      el('button', { class: 'icon-btn', title: 'Push', html: icon('up'), onclick: () => this.act('Pushed', () => api.call('git:push', s.root)) }),
      el('button', { class: 'icon-btn', title: 'Refresh', html: icon('refresh'), onclick: () => this.refresh() })));
    const branchBtn = el('button', { class: 'branch-btn', title: 'Switch branch', html: `${icon('branch')} <span>${s.branch || 'no branch'}</span>${s.upstream ? `<span class="muted"> → ${s.upstream}</span>` : ''}` });
    branchBtn.addEventListener('click', () => this.switchBranch());
    const msg = el('textarea', { class: 'input commit-msg', placeholder: `Message (Ctrl+Enter to commit on "${s.branch}")`, rows: '3', spellcheck: 'true' });
    msg.value = this.draft || '';
    msg.addEventListener('input', () => { this.draft = msg.value; });
    const staged = s.files.filter((f) => f.staged);
    const changes = s.files.filter((f) => !f.staged || (f.work !== ' ' && f.work !== '?' && f.index !== '?'));
    const doCommit = async () => {
      const text = msg.value.trim();
      if (!text) { toast('Write a commit message first.', 'warn'); msg.focus(); return; }
      const all = !staged.length;
      if (all && !changes.length) { toast('Nothing to commit.', 'info'); return; }
      if (all && changes.some((f) => f.untracked)) {
        const ok = await confirm('Stage all changes and commit?', 'Nothing is staged. Aether will stage every change, including new files, and commit them.', 'Stage all & commit');
        if (!ok) return;
        await api.call('git:stage', s.root, ['.']);
      }
      await this.act('Committed', () => api.call('git:commit', s.root, text, all && !changes.some((f) => f.untracked)));
      this.draft = '';
    };
    msg.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); doCommit(); } });
    const commitBtn = el('button', { class: 'btn primary block', disabled: this.busy, html: `${icon('check')} Commit${staged.length ? '' : ' all'}` });
    commitBtn.addEventListener('click', doCommit);
    const ask = el('button', { class: 'btn block ghost', html: `${icon('sparkle')} Write message with Claude` });
    ask.addEventListener('click', () => this.app.chat.quickAsk('Look at my staged changes (or all uncommitted changes if nothing is staged) with git diff and write a concise, conventional commit message. Reply with only the message.'));
    const body = el('div', { class: 'view-body' });
    body.append(el('div', { class: 'pad' }, branchBtn, msg, commitBtn, ask));
    if (s.ahead || s.behind) body.append(el('div', { class: 'pad muted small', text: `${s.ahead ? s.ahead + ' commit(s) to push. ' : ''}${s.behind ? s.behind + ' commit(s) to pull.' : ''}` }));
    if (staged.length) body.append(this.section('Staged Changes', staged, true, s));
    if (changes.length) body.append(this.section('Changes', changes, false, s));
    if (!s.files.length) body.append(el('div', { class: 'empty-note', text: 'No changes. Your working tree is clean.' }));
    const logBtn = el('button', { class: 'btn sm ghost', html: `${icon('history')} Recent commits` });
    logBtn.addEventListener('click', () => this.showLog());
    body.append(el('div', { class: 'pad' }, logBtn));
    this.root.append(body);
  }

  section(title, files, stagedSection, s) {
    const wrap = el('div', { class: 'scm-section' });
    const head = el('div', { class: 'scm-head' }, el('span', { text: `${title}` }), el('span', { class: 'count', text: files.length }), el('span', { class: 'grow' }));
    if (stagedSection) head.append(el('button', { class: 'icon-btn', title: 'Unstage all', html: icon('min'), onclick: () => this.act(null, () => api.call('git:unstage', s.root, files.map((f) => f.path))) }));
    else head.append(el('button', { class: 'icon-btn', title: 'Stage all', html: icon('plus'), onclick: () => this.act(null, () => api.call('git:stage', s.root, files.map((f) => f.path))) }));
    wrap.append(head);
    for (const f of files) {
      const code = stagedSection ? f.index : (f.untracked ? '?' : f.work);
      const abs = join(s.root, f.path);
      const b = fileBadge(basename(f.path), false);
      const row = el('div', { class: `scm-row code-${code === '?' ? 'U' : code}`, title: `${LABEL[code] || code} · ${f.path}` },
        el('span', { class: `fbadge ${b.cls}`, text: b.label }),
        el('span', { class: 'scm-name', text: basename(f.path) }),
        el('span', { class: 'muted small scm-dir', text: dirname(f.path) === '.' || dirname(f.path) === '/' ? '' : dirname(f.path) }),
        el('span', { class: 'grow' }),
        el('span', { class: 'scm-actions' },
          !stagedSection ? el('button', { class: 'icon-btn', title: 'Discard changes', html: icon('refresh'), onclick: (e) => { e.stopPropagation(); this.discard(s, f); } }) : null,
          el('button', { class: 'icon-btn', title: stagedSection ? 'Unstage' : 'Stage', html: icon(stagedSection ? 'min' : 'plus'),
            onclick: (e) => { e.stopPropagation(); this.act(null, () => api.call(stagedSection ? 'git:unstage' : 'git:stage', s.root, [f.path])); } })),
        el('span', { class: 'scm-code', text: code === '?' ? 'U' : code }));
      row.addEventListener('click', () => this.openDiff(s, abs, f));
      wrap.append(row);
    }
    return wrap;
  }

  async openDiff(s, abs, f) {
    if (f.untracked || f.index === 'A') { this.app.editors.open(abs); return; }
    if (f.work === 'D' || f.index === 'D') { toast(`${basename(abs)} was deleted.`, 'info'); return; }
    try {
      const original = await api.call('git:head', s.root, abs);
      let modified = '';
      try { modified = (await api.call('fs:readFile', abs)).content; } catch (_) { /* deleted */ }
      const existing = this.app.editors.tabs.find((t) => t.kind === 'diff' && t.path === abs);
      if (existing) { existing.original = original; existing.modified = modified; }
      this.app.editors.openSpecial('diff', abs, { original, modified });
      if (existing) this.app.editors.renderSpecial(existing);
    } catch (e) { toast(e.message, 'error'); }
  }

  async discard(s, f) {
    const ok = await confirm(`Discard changes in ${basename(f.path)}?`, f.untracked ? 'This deletes the new file. This cannot be undone.' : 'Your changes to this file will be lost. This cannot be undone.', 'Discard', true);
    if (!ok) return;
    await this.act(null, () => api.call('git:discard', s.root, [f.path], f.untracked));
  }

  async switchBranch() {
    const s = this.status;
    const pick = await quickPick({
      placeholder: 'Switch to branch, or type a new branch name',
      items: async () => {
        const list = await api.call('git:branches', s.root);
        return [{ label: '+ Create new branch…', value: '__new', icon: 'plus' }, ...list.map((b) => ({ label: b.name, description: b.current ? 'current' : '', value: b.name, icon: 'branch' }))];
      },
    });
    if (!pick) return;
    if (pick.value === '__new') {
      const name = await prompt({ title: 'New branch name', placeholder: 'feature/my-change', okLabel: 'Create', validate: (v) => (/^[\w./-]+$/.test(v.trim()) ? null : 'Use letters, numbers, / . - _') });
      if (name) await this.act(`Switched to ${name}`, () => api.call('git:checkout', s.root, name.trim(), true));
    } else if (pick.description !== 'current') await this.act(`Switched to ${pick.value}`, () => api.call('git:checkout', s.root, pick.value, false));
  }

  async showLog() {
    try {
      const log = await api.call('git:log', this.status.root);
      await quickPick({ placeholder: 'Recent commits', items: log.map((c) => ({ label: c.subject, description: `${c.hash} · ${c.author} · ${c.when}`, icon: 'history' })) });
    } catch (e) { toast(e.message, 'error'); }
  }
}
void relative;

import { api, el, icon, basename, dirname, join, relative, fileBadge, bus, tildify } from './util.js';
import { prompt, confirm, contextMenu, toast } from './ui.js';

export class Explorer {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('view-explorer');
    this.expanded = new Set();
    this.children = new Map(); // dir -> entries
    this.selected = null;
    this.gitStatus = new Map(); // abs path -> code
    this.clipboard = null;
    this.render();
  }

  get folder() { return this.app.folder; }

  async setFolder(folder) {
    this.expanded = new Set(folder ? [folder] : []);
    this.children.clear();
    this.selected = null;
    if (folder) await this.load(folder);
    this.render();
  }

  async load(dir) {
    try {
      const entries = await api.call('fs:readDir', dir);
      const ex = this.app.settings['files.exclude'] || [];
      this.children.set(dir, entries.filter((e) => !(e.name === '.git' && ex.includes('.git'))));
      api.call('fs:watch', dir).catch(() => {});
    } catch (e) {
      this.children.set(dir, []);
    }
  }

  async onDiskChange(dir) {
    if (this.children.has(dir)) { await this.load(dir); this.renderTree(); }
  }

  async refresh() {
    const dirs = [...this.expanded];
    for (const d of dirs) await this.load(d);
    this.renderTree();
  }

  async toggle(dir, open) {
    const isOpen = this.expanded.has(dir);
    if (open === undefined) open = !isOpen;
    if (open) {
      this.expanded.add(dir);
      if (!this.children.has(dir)) await this.load(dir);
    } else {
      this.expanded.delete(dir);
      api.call('fs:unwatch', dir).catch(() => {});
    }
    this.renderTree();
  }

  async reveal(path) {
    if (!this.folder || !path.startsWith(this.folder)) return;
    let d = dirname(path);
    const chain = [];
    while (d.length >= this.folder.length) { chain.unshift(d); if (d === this.folder) break; d = dirname(d); }
    for (const c of chain) { this.expanded.add(c); if (!this.children.has(c)) await this.load(c); }
    this.selected = path;
    this.app.showView('explorer');
    this.renderTree();
    this.treeEl.querySelector('.tree-row.selected')?.scrollIntoView({ block: 'center' });
  }

  render() {
    this.root.innerHTML = '';
    const head = el('div', { class: 'view-head' }, el('span', { class: 'view-title', text: 'Explorer' }));
    if (this.folder) {
      head.append(el('div', { class: 'view-actions' },
        el('button', { class: 'icon-btn', title: 'New File', html: icon('newfile'), onclick: () => this.newItem(this.targetDir(), false) }),
        el('button', { class: 'icon-btn', title: 'New Folder', html: icon('newfolder'), onclick: () => this.newItem(this.targetDir(), true) }),
        el('button', { class: 'icon-btn', title: 'Refresh', html: icon('refresh'), onclick: () => this.refresh() }),
        el('button', { class: 'icon-btn', title: 'Collapse All', html: icon('collapse'), onclick: () => { this.expanded = new Set([this.folder]); this.renderTree(); } })));
    }
    this.root.append(head);
    if (!this.folder) {
      this.root.append(el('div', { class: 'empty-view' },
        el('p', { text: 'No folder is open in this window.' }),
        el('button', { class: 'btn primary block', onclick: () => this.app.openFolder() }, 'Open Folder'),
        el('button', { class: 'btn block', onclick: () => this.app.newWindow() }, 'New Window'),
        el('p', { class: 'muted small', text: 'Each window can hold a different project. Use File → New Window to work on several at once.' })));
      return;
    }
    const proj = el('div', { class: 'project-title', title: this.folder },
      el('span', { html: icon('folder') }), el('span', { text: basename(this.folder) }), el('span', { class: 'muted small', text: tildify(dirname(this.folder), this.app.home) }));
    proj.addEventListener('contextmenu', (e) => { e.preventDefault(); this.menuFor({ path: this.folder, isDir: true, name: basename(this.folder) }, e); });
    this.treeEl = el('div', { class: 'tree', tabindex: '0' });
    this.treeEl.addEventListener('contextmenu', (e) => { if (e.target === this.treeEl) { e.preventDefault(); this.menuFor({ path: this.folder, isDir: true, name: basename(this.folder) }, e); } });
    this.treeEl.addEventListener('keydown', (e) => this.onKey(e));
    this.treeEl.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('text/aether-path')) e.preventDefault(); });
    this.treeEl.addEventListener('drop', (e) => { if (e.target === this.treeEl) this.onDrop(e, this.folder); });
    this.root.append(proj, this.treeEl);
    this.renderTree();
  }

  targetDir() {
    if (!this.selected) return this.folder;
    const entry = this.findEntry(this.selected);
    if (entry && entry.isDir) return entry.path;
    return dirname(this.selected);
  }

  findEntry(p) {
    for (const list of this.children.values()) { const e = list.find((x) => x.path === p); if (e) return e; }
    return null;
  }

  renderTree() {
    if (!this.treeEl) return;
    const frag = document.createDocumentFragment();
    const active = this.app.editors ? this.app.editors.activePath : null;
    const walk = (dir, depth) => {
      const list = this.children.get(dir) || [];
      const ex = this.app.settings['files.exclude'] || [];
      for (const e of list) {
        if (ex.includes(e.name) && e.name !== '.venv') continue;
        const open = this.expanded.has(e.path);
        const badge = fileBadge(e.name, e.isDir);
        const g = this.gitStatus.get(e.path) || (e.isDir ? this.dirGit(e.path) : '');
        const row = el('div', {
          class: `tree-row ${this.selected === e.path ? 'selected' : ''} ${active === e.path ? 'active' : ''} ${g ? 'git-' + g : ''} ${e.name.startsWith('.') ? 'dotfile' : ''}`,
          style: { paddingLeft: 10 + depth * 14 + 'px' }, draggable: 'true', title: e.path,
        },
        el('span', { class: `twisty ${e.isDir ? (open ? 'open' : '') : 'none'}`, html: e.isDir ? icon('chevright') : '' }),
        e.isDir ? el('span', { class: `folder-ico ${open ? 'open' : ''}`, html: icon('folder') }) : el('span', { class: `fbadge ${badge.cls}`, text: badge.label }),
        el('span', { class: 'tree-name', text: e.name }),
        g ? el('span', { class: 'git-mark', text: g === 'untracked' ? 'U' : g === 'modified' ? 'M' : g === 'added' ? 'A' : g === 'deleted' ? 'D' : g === 'conflict' ? '!' : '' }) : null);
        row.addEventListener('click', (ev) => {
          this.selected = e.path;
          if (e.isDir) this.toggle(e.path);
          else { this.renderTree(); this.app.editors.open(e.path, { preview: !ev.detail || ev.detail < 2 }); }
        });
        row.addEventListener('dblclick', () => { if (!e.isDir) this.app.editors.open(e.path, { preview: false }); });
        row.addEventListener('contextmenu', (ev) => { ev.preventDefault(); this.selected = e.path; this.renderTree(); this.menuFor(e, ev); });
        row.addEventListener('dragstart', (ev) => { ev.dataTransfer.setData('text/aether-path', e.path); });
        if (e.isDir) {
          row.addEventListener('dragover', (ev) => { if (ev.dataTransfer.types.includes('text/aether-path')) { ev.preventDefault(); row.classList.add('drop'); } });
          row.addEventListener('dragleave', () => row.classList.remove('drop'));
          row.addEventListener('drop', (ev) => { row.classList.remove('drop'); this.onDrop(ev, e.path); });
        }
        frag.append(row);
        if (e.isDir && open) walk(e.path, depth + 1);
      }
      if (!list.length && depth > 0 && this.children.has(dir)) frag.append(el('div', { class: 'tree-empty', style: { paddingLeft: 24 + depth * 14 + 'px' }, text: 'empty' }));
    };
    walk(this.folder, 0);
    this.treeEl.innerHTML = '';
    this.treeEl.append(frag);
  }

  dirGit(dir) {
    for (const [p, code] of this.gitStatus) if (p.startsWith(dir + '/')) return code === 'untracked' ? 'untracked' : 'modified';
    return '';
  }

  setGitStatus(status) {
    this.gitStatus.clear();
    if (status && status.repo) {
      for (const f of status.files) {
        const abs = join(status.root, f.path);
        let code = 'modified';
        if (f.untracked) code = 'untracked';
        else if (f.index === 'A') code = 'added';
        else if (f.index === 'D' || f.work === 'D') code = 'deleted';
        else if (f.index === 'U' || f.work === 'U') code = 'conflict';
        this.gitStatus.set(abs, code);
      }
    }
    this.renderTree();
  }

  async onDrop(ev, targetDir) {
    ev.preventDefault();
    const from = ev.dataTransfer.getData('text/aether-path');
    if (!from || from === targetDir || targetDir.startsWith(from + '/') || dirname(from) === targetDir) return;
    const to = join(targetDir, basename(from));
    try {
      await api.call('fs:rename', from, to);
      this.app.editors.onRename(from, to);
      await this.load(dirname(from)); await this.load(targetDir); this.renderTree();
    } catch (e) { toast(e.message, 'error'); }
  }

  onKey(e) {
    const rows = [...this.treeEl.querySelectorAll('.tree-row')];
    const paths = this.visiblePaths();
    let i = paths.indexOf(this.selected);
    if (e.key === 'ArrowDown') { e.preventDefault(); this.selected = paths[Math.min(paths.length - 1, i + 1)]; this.renderTree(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); this.selected = paths[Math.max(0, i - 1)]; this.renderTree(); }
    else if (e.key === 'Enter' && this.selected) { const en = this.findEntry(this.selected); if (en) { if (en.isDir) this.toggle(en.path); else this.app.editors.open(en.path); } }
    else if (e.key === 'ArrowRight' && this.selected) { const en = this.findEntry(this.selected); if (en && en.isDir) this.toggle(en.path, true); }
    else if (e.key === 'ArrowLeft' && this.selected) { const en = this.findEntry(this.selected); if (en && en.isDir && this.expanded.has(en.path)) this.toggle(en.path, false); else if (dirname(this.selected) !== this.folder) { this.selected = dirname(this.selected); this.renderTree(); } }
    else if (e.key === 'F2' && this.selected) { const en = this.findEntry(this.selected); if (en) this.rename(en); }
    else if (e.key === 'Delete' && this.selected) { const en = this.findEntry(this.selected); if (en) this.remove(en); }
    void rows;
    this.treeEl.querySelector('.tree-row.selected')?.scrollIntoView({ block: 'nearest' });
  }

  visiblePaths() {
    const out = [];
    const walk = (dir) => { for (const e of this.children.get(dir) || []) { out.push(e.path); if (e.isDir && this.expanded.has(e.path)) walk(e.path); } };
    walk(this.folder);
    return out;
  }

  menuFor(e, ev) {
    const dir = e.isDir ? e.path : dirname(e.path);
    const ws = this.folder;
    const isRoot = e.path === ws;
    contextMenu(ev.clientX, ev.clientY, [
      { label: 'New File…', icon: 'newfile', action: () => this.newItem(dir, false) },
      { label: 'New Folder…', icon: 'newfolder', action: () => this.newItem(dir, true) },
      { separator: true },
      !e.isDir ? { label: 'Run File', icon: 'play', action: async () => { await this.app.editors.open(e.path); this.app.runner.run(); } } : null,
      !e.isDir && /\.vcd$/i.test(e.name) ? { label: 'Open in GTKWave', icon: 'wave', action: () => api.call('tool:openGtkwave', e.path).catch((x) => toast(x.message, 'warn')) } : null,
      !e.isDir ? { label: 'Open as Text', action: () => this.app.editors.open(e.path, { forceText: true }) } : null,
      { label: 'Open in Terminal', icon: 'terminal', action: () => this.app.terminals.create({ cwd: dir }) },
      e.isDir ? { label: 'Open Folder in New Window', icon: 'window', action: () => this.app.newWindow(e.path) } : null,
      { label: 'Ask Claude about this', icon: 'sparkle', action: () => this.app.chat.addFileContext(e.path, true) },
      { separator: true },
      { label: 'Copy', keys: 'Ctrl+C', action: () => { this.clipboard = e.path; toast(`Copied ${e.name}`, 'info', 1500); } },
      this.clipboard ? { label: `Paste "${basename(this.clipboard)}"`, keys: 'Ctrl+V', action: () => this.paste(dir) } : null,
      { label: 'Copy Path', action: () => api.call('clipboard:write', e.path) },
      { label: 'Copy Relative Path', action: () => api.call('clipboard:write', relative(ws, e.path) || '.') },
      { label: 'Show in Files', action: () => api.call('shell:showItem', e.path) },
      { separator: true },
      !isRoot ? { label: 'Rename…', keys: 'F2', action: () => this.rename(e) } : null,
      !isRoot ? { label: 'Duplicate', action: () => this.duplicate(e) } : null,
      !isRoot ? { label: 'Move to Trash', keys: 'Delete', icon: 'trash', action: () => this.remove(e) } : null,
    ]);
  }

  async paste(dir) {
    if (!this.clipboard) return;
    try {
      const dest = await api.call('fs:copy', this.clipboard, join(dir, basename(this.clipboard)));
      await this.load(dir); this.expanded.add(dir); this.selected = dest; this.renderTree();
    } catch (e) { toast(e.message, 'error'); }
  }

  async duplicate(e) {
    try {
      const dest = await api.call('fs:copy', e.path, e.path);
      await this.load(dirname(e.path)); this.selected = dest; this.renderTree();
    } catch (x) { toast(x.message, 'error'); }
  }

  async newItem(dir, isDir) {
    const name = await prompt({ title: isDir ? 'New folder name' : 'New file name', placeholder: isDir ? 'rtl' : 'main.cpp   (use a/b/c.sv to create folders too)', okLabel: 'Create',
      validate: (v) => (!v.trim() ? 'Enter a name' : /(^|\/)\.\.?(\/|$)/.test(v) ? 'Invalid name' : null) });
    if (!name) return;
    const target = join(dir, name.trim());
    try {
      await api.call('fs:create', target, isDir);
      let d = dirname(target);
      while (d.length >= dir.length) { this.expanded.add(d); await this.load(d); if (d === dir) break; d = dirname(d); }
      this.expanded.add(dir);
      await this.load(dir);
      this.selected = target;
      this.renderTree();
      if (!isDir) this.app.editors.open(target);
    } catch (e) { toast(e.message, 'error'); }
  }

  async rename(e) {
    const name = await prompt({ title: `Rename ${e.isDir ? 'folder' : 'file'}`, value: e.name, okLabel: 'Rename', select: [0, e.isDir || e.name.lastIndexOf('.') <= 0 ? e.name.length : e.name.lastIndexOf('.')],
      validate: (v) => (!v.trim() || v.includes('/') ? 'Enter a name without slashes' : null) });
    if (!name || name === e.name) return;
    const to = join(dirname(e.path), name.trim());
    try {
      await api.call('fs:rename', e.path, to);
      this.app.editors.onRename(e.path, to);
      if (this.expanded.has(e.path)) { this.expanded.delete(e.path); this.expanded.add(to); }
      await this.load(dirname(e.path));
      this.selected = to;
      this.renderTree();
    } catch (x) { toast(x.message, 'error'); }
  }

  async remove(e) {
    const ok = await confirm(`Move "${e.name}" to the trash?`, e.isDir ? 'The folder and everything in it will be moved to the trash.' : 'You can restore it from the trash.', 'Move to Trash', true);
    if (!ok) return;
    try {
      await api.call('fs:delete', e.path);
      this.app.editors.onDelete(e.path);
      await this.load(dirname(e.path));
      this.renderTree();
      bus.emit('fs:deleted', e.path);
    } catch (x) { toast(x.message, 'error'); }
  }
}

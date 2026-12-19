// Claude chat panel on the right, like Copilot Chat in VS Code. It drives the
// user's own Claude Code CLI (print mode + streaming JSON), so tools, file
// edits, sub-agents and sessions all behave exactly as in Claude Code.
import { api, el, esc, icon, basename, relative, bus } from './util.js';
import { toast, quickPick } from './ui.js';

const BUILTIN_AGENTS = [
  { name: 'general-purpose', description: 'Multi-step research and coding tasks', scope: 'built-in' },
  { name: 'Explore', description: 'Fast read-only search across the codebase', scope: 'built-in' },
  { name: 'Plan', description: 'Researches and drafts an implementation plan', scope: 'built-in' },
];
const MODES = [
  ['default', 'Ask', 'Claude asks before changing files (in chat it can only read)'],
  ['acceptEdits', 'Edit', 'Claude edits files directly; asks before shell commands'],
  ['plan', 'Plan', 'Claude plans and explains without changing anything'],
  ['bypassPermissions', 'Agent', 'Full auto: edits files and runs commands without asking'],
];
const MODELS = [['', 'Default model'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']];

function uid() { return Math.random().toString(36).slice(2, 10); }

export class ChatPanel {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('chat');
    this.info = null;
    this.chats = [];
    this.chat = null;
    this.running = false;
    this.contexts = []; // {kind:'file'|'selection', path, text, startLine, endLine, language}
    this.includeActive = true;
    this.agent = '';
    this.agents = [...BUILTIN_AGENTS];
    this.live = null;
    api.on('claude:event', (ev) => this.onEvent(ev));
    bus.on('editor:active', () => this.renderContext());
    this.build();
  }

  // ------------------------------------------------------------------ setup
  async init(chats) {
    this.chats = Array.isArray(chats) ? chats : [];
    this.newChat(false);
    try { this.info = await api.call('claude:info'); } catch (e) { this.info = { installed: false, error: e.message }; }
    this.loadAgents();
    this.renderState();
  }

  async loadAgents() {
    try { const list = await api.call('claude:agents'); this.agents = [...list, ...BUILTIN_AGENTS]; } catch (_) { this.agents = [...BUILTIN_AGENTS]; }
  }

  onFolderChanged(chats) {
    if (this.running) this.stop();
    this.chats = Array.isArray(chats) ? chats : [];
    this.newChat(false);
    this.loadAgents();
  }

  build() {
    this.root.innerHTML = '';
    this.titleEl = el('span', { class: 'chat-title', text: 'New chat' });
    const head = el('div', { class: 'chat-head' },
      el('span', { class: 'chat-logo', html: icon('sparkle') }), el('span', { class: 'chat-brand', text: 'Claude' }), this.titleEl, el('span', { class: 'grow' }),
      el('button', { class: 'icon-btn', title: 'New chat', html: icon('plus'), onclick: () => this.newChat(true) }),
      el('button', { class: 'icon-btn', title: 'Chat history', html: icon('history'), onclick: () => this.showHistory() }),
      el('button', { class: 'icon-btn', title: 'Open Claude Code in a terminal (full interactive mode, /agents, /login…)', html: icon('terminal'), onclick: () => this.openInteractive() }),
      el('button', { class: 'icon-btn', title: 'Hide (Ctrl+Alt+I)', html: icon('x'), onclick: () => this.app.toggleChat(false) }));
    this.log = el('div', { class: 'chat-log' });
    this.log.addEventListener('click', (e) => this.onLogClick(e));
    this.statusEl = el('div', { class: 'chat-status', hidden: true });
    this.ctxEl = el('div', { class: 'chat-ctx' });
    this.input = el('textarea', { class: 'chat-input', rows: '1', placeholder: 'Ask Claude to explain, fix, build or test anything…  (Enter to send, Shift+Enter for a new line)', spellcheck: 'true' });
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.input.addEventListener('input', () => this.autosize());
    this.agentBtn = el('button', { class: 'pill', title: 'Send this request to a sub-agent', onclick: (e) => this.pickAgent(e) });
    this.modeSel = el('select', { class: 'pill-select', title: 'What Claude may do without asking' });
    for (const [v, label, desc] of MODES) this.modeSel.append(el('option', { value: v, title: desc }, label));
    this.modeSel.addEventListener('change', () => { this.app.setSetting('claude.permissionMode', this.modeSel.value); this.updateModeHint(); });
    this.modelSel = el('select', { class: 'pill-select', title: 'Model' });
    for (const [v, label] of MODELS) this.modelSel.append(el('option', { value: v }, label));
    this.modelSel.addEventListener('change', () => this.app.setSetting('claude.model', this.modelSel.value));
    this.sendBtn = el('button', { class: 'send-btn', title: 'Send (Enter)', html: icon('send'), onclick: () => (this.running ? this.stop() : this.send()) });
    this.modeHint = el('div', { class: 'mode-hint' });
    const composer = el('div', { class: 'composer' }, this.ctxEl, this.input,
      el('div', { class: 'composer-bar' }, this.agentBtn, this.modeSel, this.modelSel, el('span', { class: 'grow' }),
        el('button', { class: 'icon-btn', title: 'Attach a file', html: icon('at'), onclick: () => this.pickFile() }), this.sendBtn), this.modeHint);
    this.root.append(head, this.log, this.statusEl, composer);
    this.syncSettings();
  }

  syncSettings() {
    const s = this.app.settings;
    this.modeSel.value = s['claude.permissionMode'] || 'acceptEdits';
    if (!this.modeSel.value) this.modeSel.value = 'acceptEdits';
    this.modelSel.value = s['claude.model'] || '';
    this.agentBtn.innerHTML = `${icon('bot')} <span>${this.agent ? esc(this.agent) : 'Auto'}</span>`;
    this.updateModeHint();
  }

  updateModeHint() {
    const m = MODES.find((x) => x[0] === this.modeSel.value);
    this.modeHint.textContent = m ? m[2] : '';
    this.modeHint.classList.toggle('danger', this.modeSel.value === 'bypassPermissions');
  }

  autosize() {
    this.input.style.height = 'auto';
    const h = this.input.scrollHeight;
    this.input.style.height = Math.min(220, h) + 'px';
    this.input.style.overflowY = h > 220 ? 'auto' : 'hidden';
  }

  // ------------------------------------------------------------------ state rendering
  renderState() {
    if (!this.info) return;
    this.log.querySelector('.chat-setup')?.remove();
    const sb = document.getElementById('sb-claude');
    if (!this.info.installed) {
      sb.classList.add('warn');
      sb.title = 'Claude Code is not installed';
      const card = el('div', { class: 'chat-setup' },
        el('div', { class: 'hero-orb', html: icon('sparkle') }),
        el('h3', { text: 'Connect Claude Code' }),
        el('p', { text: 'The chat uses the Claude Code command-line tool and your own Claude account. Install it once, then sign in.' }),
        el('button', { class: 'btn primary block', onclick: () => this.installClaude() }, 'Install Claude Code'),
        el('button', { class: 'btn block', onclick: () => this.recheck() }, 'I installed it, check again'),
        el('p', { class: 'muted small', text: 'Installs with: curl -fsSL https://claude.ai/install.sh | bash' }));
      this.log.prepend(card);
      return;
    }
    sb.classList.remove('warn');
    sb.title = `Claude Code ${this.info.version || ''}`;
    if (!this.chat.items.length) this.renderWelcome();
  }

  renderWelcome() {
    if (this.log.querySelector('.chat-welcome')) return;
    const ideas = [
      ['Explain this file', 'Explain what the current file does, step by step.'],
      ['Find bugs', 'Review the current file for bugs and fix them.'],
      ['Write a UVM testbench', 'Write a complete UVM testbench (interface, agent, driver, monitor, sequence, scoreboard, test and top) for the DUT in the current file, then run it.'],
      ['Add tests', 'Write unit tests for the current file and run them.'],
    ];
    const w = el('div', { class: 'chat-welcome' },
      el('div', { class: 'hero-orb', html: icon('sparkle') }),
      el('h3', { text: 'How can I help?' }),
      el('p', { class: 'muted', text: `Claude works in ${this.app.folder ? basename(this.app.folder) : 'your home folder'} and can read, edit and run code there.` }),
      el('div', { class: 'idea-grid' }, ideas.map(([t, p]) => el('button', { class: 'idea', onclick: () => { this.input.value = p; this.autosize(); this.input.focus(); } }, t))));
    this.log.append(w);
  }

  async recheck() {
    try { this.info = await api.call('claude:info'); } catch (_) { /* ignore */ }
    this.renderState();
    if (this.info && this.info.installed) toast(`Claude Code ${this.info.version || ''} found.`, 'success');
    else toast('Claude Code still not found. If you installed it, restart Aether so it picks up your PATH.', 'warn', 7000);
  }

  async installClaude() {
    const cmd = await api.call('toolchains:installCommand', 'claude');
    await this.app.terminals.runCommand(cmd, { title: 'Install Claude Code', kind: 'task', banner: '\x1b[38;5;213m✦ Installing Claude Code\x1b[0m\r\n\r\n',
      onExit: async (code) => { await this.recheck(); if (code === 0 && this.info && this.info.installed) this.openLoginTerminal(); } });
  }

  openLoginTerminal() {
    const bin = (this.info && this.info.path) || 'claude';
    this.app.terminals.runCommand(`'${bin.replace(/'/g, `'\\''`)}'`, { title: 'Claude Code', kind: 'claude', cwd: this.app.folder || this.app.home,
      banner: '\x1b[38;5;213m✦ Claude Code. Type /login to sign in, or just start chatting. Close this tab when done.\x1b[0m\r\n\r\n' });
  }

  openInteractive() {
    if (!this.info || !this.info.installed) { this.installClaude(); return; }
    const bin = this.info.path || 'claude';
    const resume = this.chat && this.chat.sessionId ? ` --resume ${this.chat.sessionId}` : '';
    this.app.terminals.runCommand(`'${bin.replace(/'/g, `'\\''`)}'${resume}`, { title: 'Claude Code', kind: 'claude', cwd: this.app.folder || this.app.home });
  }

  // ------------------------------------------------------------------ chats
  newChat(focus) {
    if (this.running) this.stop();
    this.chat = { id: uid(), sessionId: null, title: 'New chat', updated: Date.now(), items: [], allowedTools: [] };
    this.log.innerHTML = '';
    this.titleEl.textContent = 'New chat';
    this.live = null;
    this.renderState();
    if (this.info && this.info.installed) this.renderWelcome();
    if (focus) { this.app.toggleChat(true); this.input.focus(); }
  }

  persist() {
    if (!this.chat || !this.chat.items.length) return;
    this.chat.updated = Date.now();
    const slim = { ...this.chat, items: this.chat.items.slice(-200) };
    this.chats = [slim, ...this.chats.filter((c) => c.id !== this.chat.id)].slice(0, 40);
    api.call('claude:saveChats', this.chats).catch(() => {});
  }

  async showHistory() {
    if (!this.chats.length) { toast('No earlier chats in this folder yet.', 'info'); return; }
    const pick = await quickPick({ placeholder: 'Open an earlier chat', items: this.chats.map((c) => ({ label: c.title, description: new Date(c.updated).toLocaleString(), value: c.id, icon: 'history' })) });
    if (!pick) return;
    const c = this.chats.find((x) => x.id === pick.value);
    if (!c) return;
    if (this.running) this.stop();
    this.chat = { allowedTools: [], ...JSON.parse(JSON.stringify(c)) };
    this.log.innerHTML = '';
    this.titleEl.textContent = c.title;
    for (const it of this.chat.items) this.renderItem(it, true);
    this.scroll(true);
  }

  // ------------------------------------------------------------------ context
  addFileContext(path, open) {
    if (!this.contexts.some((c) => c.kind === 'file' && c.path === path)) this.contexts.push({ kind: 'file', path });
    this.renderContext();
    if (open) { this.app.toggleChat(true); this.input.focus(); }
  }

  addSelectionContext(open) {
    const s = this.app.editors.selectionInfo();
    if (!s) { toast('Open a file first.', 'warn'); return; }
    if (!s.text) this.addFileContext(s.path, open);
    else {
      this.contexts.push({ kind: 'selection', ...s });
      this.renderContext();
    }
    if (open) { this.app.toggleChat(true); this.input.focus(); }
  }

  async pickFile() {
    if (!this.app.folder) { toast('Open a folder first.', 'warn'); return; }
    const pick = await quickPick({ placeholder: 'Attach a file to the conversation', items: async () => (await api.call('fs:listFiles', this.app.folder)).map((f) => ({ label: basename(f), description: relative(this.app.folder, f), value: f, icon: 'file' })) });
    if (pick) this.addFileContext(pick.value, true);
  }

  renderContext() {
    if (!this.ctxEl) return;
    this.ctxEl.innerHTML = '';
    const active = this.app.editors ? this.app.editors.activeTab : null;
    if (active && active.kind === 'file') {
      const chip = el('button', { class: `ctx-chip ${this.includeActive ? 'on' : 'off'}`, title: this.includeActive ? 'Current file is shared with Claude. Click to stop sharing.' : 'Click to share the current file' },
        el('span', { html: icon('file') }), el('span', { text: basename(active.path) }), el('span', { class: 'muted', text: this.includeActive ? 'current file' : 'not shared' }));
      chip.addEventListener('click', () => { this.includeActive = !this.includeActive; this.renderContext(); });
      this.ctxEl.append(chip);
    }
    this.contexts.forEach((c, i) => {
      const label = c.kind === 'selection' ? `${basename(c.path)}:${c.startLine}-${c.endLine}` : basename(c.path);
      const chip = el('span', { class: 'ctx-chip on', title: c.path }, el('span', { html: icon(c.kind === 'selection' ? 'insert' : 'file') }), el('span', { text: label }),
        el('button', { class: 'ctx-x', html: icon('x'), onclick: () => { this.contexts.splice(i, 1); this.renderContext(); } }));
      this.ctxEl.append(chip);
    });
  }

  buildPrompt(text) {
    const parts = [];
    const ws = this.app.folder;
    const rel = (p) => (ws && p.startsWith(ws + '/') ? relative(ws, p) : p);
    const active = this.app.editors.activeTab;
    if (this.includeActive && active && active.kind === 'file' && !this.contexts.some((c) => c.path === active.path)) {
      const sel = this.app.editors.selectionInfo();
      parts.push(`[Context: the user is looking at ${rel(active.path)} in the editor${this.app.editors.isDirty(active) ? ' (it has unsaved changes; the text on disk may be older)' : ''}.]`);
      if (sel && sel.text && sel.text.length < 20000) parts.push(`[Selected lines ${sel.startLine}-${sel.endLine} of ${rel(sel.path)}:]\n\`\`\`${sel.language}\n${sel.text}\n\`\`\``);
    }
    for (const c of this.contexts) {
      if (c.kind === 'file') parts.push(`[Attached file: ${rel(c.path)}]`);
      else parts.push(`[Selected lines ${c.startLine}-${c.endLine} of ${rel(c.path)}:]\n\`\`\`${c.language}\n${c.text}\n\`\`\``);
    }
    let body = text;
    if (this.agent) body = `Use the ${this.agent} subagent for this request.\n\n${text}`;
    return parts.length ? `${parts.join('\n')}\n\n${body}` : body;
  }

  async pickAgent() {
    await this.loadAgents();
    const pick = await quickPick({
      placeholder: 'Choose a sub-agent for the next messages (Auto lets Claude decide)',
      items: [{ label: 'Auto', description: 'Claude decides when to use agents', value: '', icon: 'sparkle' },
        ...this.agents.map((a) => ({ label: a.name, description: a.description, detail: a.scope, value: a.name, icon: 'bot' })),
        { label: 'Create or manage agents…', description: 'opens Claude Code /agents in a terminal', value: '__manage', icon: 'terminal' }],
    });
    if (!pick) return;
    if (pick.value === '__manage') {
      const bin = (this.info && this.info.path) || 'claude';
      this.app.terminals.runCommand(`'${bin.replace(/'/g, `'\\''`)}'`, { title: 'Claude Code · agents', kind: 'claude', cwd: this.app.folder || this.app.home,
        banner: '\x1b[38;5;213m✦ Type /agents to create, edit or delete sub-agents. Close this tab when done.\x1b[0m\r\n\r\n' });
      return;
    }
    this.agent = pick.value;
    this.syncSettings();
  }

  quickAsk(text, edit) {
    this.app.toggleChat(true);
    if (edit && this.modeSel.value === 'plan') this.modeSel.value = 'acceptEdits';
    this.includeActive = true;
    this.input.value = text;
    this.send();
  }

  // ------------------------------------------------------------------ sending
  onKey(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (!this.running) this.send();
    } else if (e.key === 'Escape' && this.running) { e.preventDefault(); this.stop(); }
  }

  slashCommand(text) {
    const cmd = text.trim().split(/\s+/)[0];
    if (cmd === '/clear' || cmd === '/new') { this.newChat(true); return true; }
    if (cmd === '/terminal' || cmd === '/agents' || cmd === '/login' || cmd === '/config' || cmd === '/mcp') { this.openInteractive(); return true; }
    if (cmd === '/help') {
      this.pushItem({ type: 'note', text: 'Chat commands: /clear starts a new chat · /terminal opens full Claude Code in a terminal (for /agents, /login, /mcp and other interactive commands). Use the agent button to send a request to a sub-agent, and the mode menu to choose what Claude may do without asking.' });
      return true;
    }
    return false;
  }

  async send() {
    const text = this.input.value.trim();
    if (!text || this.running) return;
    if (text.startsWith('/') && this.slashCommand(text)) { this.input.value = ''; this.autosize(); return; }
    if (!this.info || !this.info.installed) { await this.recheck(); if (!this.info || !this.info.installed) return; }
    await this.dispatch(text, this.buildPrompt(text));
    this.input.value = '';
    this.autosize();
    this.contexts = [];
    this.renderContext();
  }

  async dispatch(displayText, prompt, extraTools = []) {
    this.log.querySelector('.chat-welcome')?.remove();
    if (!this.chat.items.length) {
      this.chat.title = displayText.split('\n')[0].slice(0, 60);
      this.titleEl.textContent = this.chat.title;
    }
    this.pushItem({ type: 'user', text: displayText, agent: this.agent || undefined });
    this.running = true;
    this.turnStart = Date.now();
    this.live = { sigs: new Map(), drafts: new Map(), tools: new Map(), group: el('div', { class: 'turn' }), currentMsg: null, gotText: false };
    this.log.append(this.live.group);
    this.setStatus('Thinking…');
    this.updateSend();
    const allowed = [...new Set([...(this.chat.allowedTools || []), ...extraTools])];
    this.chat.allowedTools = allowed;
    try {
      await api.call('claude:send', { chatId: this.chat.id, prompt, sessionId: this.chat.sessionId, model: this.modelSel.value, permissionMode: this.modeSel.value, allowedTools: allowed });
    } catch (e) {
      this.running = false;
      this.setStatus(null);
      this.updateSend();
      this.pushItem({ type: 'error', text: e.message });
    }
  }

  stop() {
    if (!this.running) return;
    api.call('claude:stop', this.chat.id).catch(() => {});
    this.setStatus('Stopping…');
  }

  updateSend() {
    this.sendBtn.innerHTML = icon(this.running ? 'stop' : 'send');
    this.sendBtn.classList.toggle('stop', this.running);
    this.sendBtn.title = this.running ? 'Stop (Esc)' : 'Send (Enter)';
  }

  setStatus(text) {
    if (!text) { this.statusEl.hidden = true; return; }
    this.statusEl.hidden = false;
    this.statusEl.innerHTML = `<span class="orb-spin"></span><span>${esc(text)}</span>`;
  }

  // ------------------------------------------------------------------ streaming events
  onEvent({ chatId, type, payload }) {
    if (!this.chat || chatId !== this.chat.id) return;
    if (type === 'message') this.onMessage(payload);
    else if (type === 'text') { if (payload && payload.trim()) this.pushItem({ type: 'note', text: payload }); }
    else if (type === 'error') this.pushItem({ type: 'error', text: payload });
    else if (type === 'exit') this.onExit(payload);
  }

  onMessage(m) {
    if (!m || typeof m !== 'object') return;
    const live = this.live;
    if (m.type === 'system' && m.subtype === 'init') {
      if (m.session_id) this.chat.sessionId = m.session_id;
      this.chat.model = m.model;
      return;
    }
    if (!live) return;
    if (m.type === 'stream_event' && m.event) { this.onStreamEvent(m.event, m.parent_tool_use_id); return; }
    if (m.type === 'assistant' && m.message) {
      const container = this.containerFor(m.parent_tool_use_id);
      const id = m.message.id || uid();
      const content = Array.isArray(m.message.content) ? m.message.content : [];
      const sigs = live.sigs.get(id) || [];
      const sig = (b) => b.type + ':' + (b.id || (b.text || b.thinking || '').slice(0, 80) + (b.text || b.thinking || '').length);
      let fresh = content;
      if (sigs.length && content.length >= sigs.length && content.slice(0, sigs.length).every((b, i) => sig(b) === sigs[i])) fresh = content.slice(sigs.length);
      for (const d of live.drafts.get(id) || []) d.remove();
      live.drafts.delete(id);
      for (const b of fresh) {
        sigs.push(sig(b));
        this.renderBlock(b, container, !!m.parent_tool_use_id);
      }
      live.sigs.set(id, sigs);
      this.scroll();
      return;
    }
    if (m.type === 'user' && m.message && Array.isArray(m.message.content)) {
      for (const b of m.message.content) if (b.type === 'tool_result') this.onToolResult(b, m.tool_use_result);
      return;
    }
    if (m.type === 'result') this.onResult(m);
  }

  containerFor(parentId) {
    if (parentId) {
      const card = this.live.tools.get(parentId);
      if (card && card.inner) return card.inner;
    }
    return this.live.group;
  }

  onStreamEvent(ev, parentId) {
    const live = this.live;
    if (ev.type === 'message_start' && ev.message) { live.currentMsg = ev.message.id; return; }
    const id = live.currentMsg;
    if (!id || parentId) return; // sub-agent drafts are skipped; their final messages render anyway
    if (ev.type === 'content_block_start' && ev.content_block) {
      const t = ev.content_block.type;
      if (t === 'text' || t === 'thinking') {
        const d = el('div', { class: t === 'text' ? 'msg assistant draft' : 'thinking draft' });
        d._raw = '';
        d._kind = t;
        if (t === 'thinking') d.innerHTML = `<span class="think-label">${icon('sparkle')} Thinking…</span>`;
        if (!live.drafts.has(id)) live.drafts.set(id, []);
        live.drafts.get(id).push(d);
        live.lastDraft = d;
        this.containerFor(null).append(d);
        if (t === 'text') this.setStatus('Writing…');
      } else if (t === 'tool_use') this.setStatus(`Using ${ev.content_block.name}…`);
    } else if (ev.type === 'content_block_delta' && ev.delta && live.lastDraft) {
      const d = live.lastDraft;
      if (ev.delta.type === 'text_delta' && d._kind === 'text') {
        d._raw += ev.delta.text;
        if (!d._pending) {
          d._pending = true;
          requestAnimationFrame(() => { d._pending = false; d.innerHTML = this.md(d._raw); this.scroll(); });
        }
      }
    }
  }

  renderBlock(b, container, nested) {
    if (b.type === 'text') {
      if (!b.text || !b.text.trim()) return;
      const item = { type: 'assistant', text: b.text };
      if (!nested) this.chat.items.push(item);
      const node = el('div', { class: `msg assistant ${nested ? 'nested' : ''}` });
      node.innerHTML = this.md(b.text);
      container.append(node);
      this.decorateCode(node);
      this.live.gotText = true;
    } else if (b.type === 'thinking') {
      if (!b.thinking) return;
      const node = el('details', { class: 'thinking' }, el('summary', { html: `${icon('sparkle')} Thought process` }), el('div', { class: 'think-body', text: b.thinking }));
      container.append(node);
    } else if (b.type === 'tool_use') {
      const card = this.toolCard(b);
      container.append(card.el);
      this.live.tools.set(b.id, card);
      if (!nested) this.chat.items.push({ type: 'tool', name: b.name, input: b.input, id: b.id });
      this.setStatus(this.toolStatus(b));
    }
  }

  toolStatus(b) {
    const i = b.input || {};
    switch (b.name) {
      case 'Bash': return `Running ${String(i.command || '').slice(0, 60)}…`;
      case 'Edit': case 'MultiEdit': case 'Write': return `Editing ${basename(i.file_path || '')}…`;
      case 'Read': return `Reading ${basename(i.file_path || '')}…`;
      case 'Task': case 'Agent': return `Agent ${i.subagent_type || ''} working…`;
      default: return `Using ${b.name}…`;
    }
  }

  toolCard(b, restored) {
    const i = b.input || {};
    const ws = this.app.folder;
    const rel = (p) => (p && ws && p.startsWith(ws + '/') ? relative(ws, p) : p || '');
    const fileLink = (p) => (p ? `<a class="file-link" data-path="${esc(p)}">${esc(rel(p))}</a>` : '');
    let iconName = 'cube'; let title = esc(b.name); let detail = '';
    const isAgent = b.name === 'Task' || b.name === 'Agent';
    switch (b.name) {
      case 'Read': iconName = 'file'; title = `Read ${fileLink(i.file_path)}`; break;
      case 'Write': iconName = 'newfile'; title = `Created ${fileLink(i.file_path)}`; detail = this.codePreview(i.content); break;
      case 'Edit': iconName = 'diff'; title = `Edited ${fileLink(i.file_path)}`; detail = this.diffPreview(i.old_string, i.new_string); break;
      case 'MultiEdit': iconName = 'diff'; title = `Edited ${fileLink(i.file_path)} (${(i.edits || []).length} changes)`; detail = (i.edits || []).map((e) => this.diffPreview(e.old_string, e.new_string)).join(''); break;
      case 'Bash': iconName = 'terminal'; title = `<code>${esc(String(i.command || '').split('\n')[0].slice(0, 120))}</code>`; detail = i.description ? `<div class="muted">${esc(i.description)}</div>` : ''; break;
      case 'Glob': iconName = 'search'; title = `Find files <code>${esc(i.pattern || '')}</code>`; break;
      case 'Grep': iconName = 'search'; title = `Search <code>${esc(i.pattern || '')}</code>`; break;
      case 'WebFetch': iconName = 'external'; title = `Fetch ${esc(i.url || '')}`; break;
      case 'WebSearch': iconName = 'search'; title = `Web search: ${esc(i.query || '')}`; break;
      case 'TodoWrite': iconName = 'check'; title = 'Plan'; detail = `<ul class="todo">${(i.todos || []).map((t) => `<li class="${esc(t.status || '')}">${esc(t.content || t.activeForm || '')}</li>`).join('')}</ul>`; break;
      default:
        if (isAgent) { iconName = 'bot'; title = `Agent <b>${esc(i.subagent_type || 'general-purpose')}</b> · ${esc(i.description || '')}`; }
        else detail = `<pre class="tool-json">${esc(JSON.stringify(i, null, 2)).slice(0, 4000)}</pre>`;
    }
    const open = b.name === 'TodoWrite' || isAgent;
    const node = el('details', { class: `tool ${isAgent ? 'agent' : ''} ${restored ? 'done' : 'running'}`, open: open || undefined },
      el('summary', {}, el('span', { class: 'tool-ico', html: icon(iconName) }), el('span', { class: 'tool-title', html: title }), el('span', { class: 'tool-state' })));
    const body = el('div', { class: 'tool-body', html: detail });
    node.append(body);
    const inner = isAgent ? el('div', { class: 'agent-inner' }) : null;
    if (inner) node.append(inner);
    return { el: node, body, inner, name: b.name };
  }

  diffPreview(a = '', b = '') {
    const del = String(a).split('\n').slice(0, 40).map((l) => `<div class="d-del">- ${esc(l)}</div>`).join('');
    const add = String(b).split('\n').slice(0, 40).map((l) => `<div class="d-add">+ ${esc(l)}</div>`).join('');
    return `<div class="mini-diff">${del}${add}</div>`;
  }

  codePreview(content = '') {
    const lines = String(content).split('\n');
    return `<pre class="tool-code">${esc(lines.slice(0, 30).join('\n'))}${lines.length > 30 ? `\n… ${lines.length - 30} more lines` : ''}</pre>`;
  }

  onToolResult(b) {
    const card = this.live && this.live.tools.get(b.tool_use_id);
    if (!card) return;
    card.el.classList.remove('running');
    card.el.classList.add(b.is_error ? 'failed' : 'done');
    let text = '';
    if (typeof b.content === 'string') text = b.content;
    else if (Array.isArray(b.content)) text = b.content.map((c) => (c.type === 'text' ? c.text : '')).join('\n');
    if (card.name === 'Task' || card.name === 'Agent') {
      if (text) { const r = el('div', { class: 'agent-result' }); r.innerHTML = this.md(text.slice(0, 20000)); card.el.append(r); this.decorateCode(r); }
    } else if (text && !['Edit', 'MultiEdit', 'Write', 'TodoWrite'].includes(card.name)) {
      const lines = text.split('\n');
      card.body.append(el('pre', { class: `tool-out ${b.is_error ? 'err' : ''}`, text: lines.slice(0, 60).join('\n') + (lines.length > 60 ? `\n… ${lines.length - 60} more lines` : '') }));
    } else if (b.is_error && text) card.body.append(el('pre', { class: 'tool-out err', text: text.slice(0, 3000) }));
    this.setStatus('Thinking…');
  }

  onResult(m) {
    if (m.session_id) this.chat.sessionId = m.session_id;
    const denials = Array.isArray(m.permission_denials) ? m.permission_denials : [];
    if (m.is_error && m.result) this.pushItem({ type: 'error', text: m.result });
    else if (m.subtype && m.subtype !== 'success' && !m.result) this.pushItem({ type: 'error', text: `Claude stopped: ${m.subtype.replace(/_/g, ' ')}` });
    else if (!this.live.gotText && m.result && m.result.trim()) {
      const node = el('div', { class: 'msg assistant' });
      node.innerHTML = this.md(m.result);
      this.live.group.append(node);
      this.decorateCode(node);
      this.chat.items.push({ type: 'assistant', text: m.result });
    }
    if (denials.length) {
      const tools = [...new Set(denials.map((d) => d.tool_name))];
      const card = el('div', { class: 'perm-card' },
        el('div', { class: 'perm-title', html: `${icon('alert')} Claude needs your permission` }),
        el('div', { class: 'muted small', text: `It tried to use ${tools.join(', ')}, which the current mode doesn't allow.` }),
        el('ul', {}, denials.slice(0, 6).map((d) => el('li', { text: `${d.tool_name}: ${summarizeInput(d.tool_input)}` }))));
      const allow = el('button', { class: 'btn primary sm', text: `Allow ${tools.join(', ')} and continue` });
      allow.addEventListener('click', () => { card.remove(); this.dispatch(`Allowed ${tools.join(', ')}. Continue.`, 'Permission granted for the tools you asked for. Please continue where you stopped.', tools); });
      const agentMode = el('button', { class: 'btn sm', text: 'Switch to Agent mode' });
      agentMode.addEventListener('click', () => { this.modeSel.value = 'bypassPermissions'; this.app.setSetting('claude.permissionMode', 'bypassPermissions'); this.updateModeHint(); card.remove(); this.dispatch('Continue (Agent mode).', 'Please continue where you stopped.'); });
      card.append(el('div', { class: 'row gap' }, allow, agentMode));
      this.live.group.append(card);
    }
    const meta = [];
    if (m.duration_ms) meta.push(`${(m.duration_ms / 1000).toFixed(1)}s`);
    if (m.num_turns) meta.push(`${m.num_turns} step${m.num_turns === 1 ? '' : 's'}`);
    if (typeof m.total_cost_usd === 'number') meta.push(`$${m.total_cost_usd.toFixed(4)}`);
    if (this.chat.model) meta.push(this.chat.model);
    if (meta.length) this.live.group.append(el('div', { class: 'turn-meta', text: meta.join(' · ') }));
    if (needsLogin(m.result)) this.showLoginHint();
  }

  onExit({ code, stderr }) {
    const live = this.live;
    this.running = false;
    this.setStatus(null);
    this.updateSend();
    if (live) {
      for (const list of live.drafts.values()) for (const d of list) { d.classList.remove('draft'); if (d._raw) { this.decorateCode(d); this.chat.items.push({ type: 'assistant', text: d._raw }); } }
      live.group.querySelectorAll('.tool.running').forEach((t) => { t.classList.remove('running'); t.classList.add('stopped'); });
    }
    if (code !== 0 && code !== null && stderr) {
      this.pushItem({ type: 'error', text: stderr.split('\n').slice(-12).join('\n') });
      if (needsLogin(stderr)) this.showLoginHint();
    } else if (code === null || (code !== 0 && !stderr)) {
      this.pushItem({ type: 'note', text: 'Stopped.' });
    }
    this.live = null;
    this.persist();
    bus.emit('claude:turnDone');
    this.app.explorer.refresh();
    this.app.git.scheduleRefresh(300);
  }

  showLoginHint() {
    const card = el('div', { class: 'perm-card' }, el('div', { class: 'perm-title', html: `${icon('alert')} Sign in to Claude Code` }),
      el('div', { class: 'muted small', text: 'Claude Code needs you to sign in with your Claude account. A terminal will open; follow the steps there, then send your message again.' }),
      el('button', { class: 'btn primary sm', text: 'Sign in', onclick: () => this.openLoginTerminal() }));
    this.log.append(card);
    this.scroll(true);
  }

  // ------------------------------------------------------------------ rendering helpers
  pushItem(item) {
    this.chat.items.push(item);
    this.renderItem(item);
    this.scroll(true);
    if (item.type === 'user') this.persist();
  }

  renderItem(it, restoring) {
    let node;
    if (it.type === 'user') {
      node = el('div', { class: 'msg user' }, it.agent ? el('div', { class: 'agent-tag', html: `${icon('bot')} ${esc(it.agent)}` }) : null, el('div', { class: 'user-text', text: it.text }));
    } else if (it.type === 'assistant') {
      node = el('div', { class: 'msg assistant' }); node.innerHTML = this.md(it.text); this.decorateCode(node);
    } else if (it.type === 'tool') {
      node = this.toolCard({ name: it.name, input: it.input, id: it.id }, true).el;
      node.open = false;
    } else if (it.type === 'error') {
      node = el('div', { class: 'msg error', text: it.text });
    } else node = el('div', { class: 'msg note', text: it.text });
    (restoring || !this.live ? this.log : this.live.group).append(node);
  }

  md(text) {
    try { return window.DOMPurify.sanitize(window.marked.parse(String(text), { gfm: true, breaks: false })); } catch (_) { return esc(text); }
  }

  decorateCode(root) {
    root.querySelectorAll('pre > code').forEach((code) => {
      const pre = code.parentElement;
      if (pre.dataset.decorated) return;
      pre.dataset.decorated = '1';
      const lang = (code.className.match(/language-([\w+#-]+)/) || [])[1] || '';
      const raw = code.textContent;
      const bar = el('div', { class: 'code-bar' }, el('span', { class: 'code-lang', text: lang || 'code' }), el('span', { class: 'grow' }),
        el('button', { class: 'code-btn', 'data-act': 'copy', html: `${icon('copy')} Copy` }),
        el('button', { class: 'code-btn', 'data-act': 'insert', html: `${icon('insert')} Insert` }),
        /^(bash|sh|shell|console|zsh)$/.test(lang) ? el('button', { class: 'code-btn', 'data-act': 'run', html: `${icon('terminal')} Run` }) : null);
      pre.before(bar);
      pre._raw = raw;
      bar._pre = pre;
      const monacoLang = { 'c++': 'cpp', cpp: 'cpp', c: 'c', py: 'python', python: 'python', sv: 'systemverilog', systemverilog: 'systemverilog', verilog: 'verilog', v: 'verilog', js: 'javascript', javascript: 'javascript', ts: 'typescript', bash: 'shell', sh: 'shell', shell: 'shell', json: 'json', tcl: 'tcl', makefile: 'plaintext' }[lang.toLowerCase()];
      if (monacoLang && window.monaco) {
        window.monaco.editor.colorize(raw, monacoLang, { tabSize: 4 }).then((html) => { code.innerHTML = html; }).catch(() => {});
      }
    });
  }

  onLogClick(e) {
    const link = e.target.closest('a');
    if (link) {
      e.preventDefault();
      if (link.dataset.path) { this.app.editors.open(link.dataset.path); return; }
      const href = link.getAttribute('href') || '';
      if (/^https?:\/\//.test(href)) api.call('shell:openExternal', href).catch(() => {});
      return;
    }
    const btn = e.target.closest('.code-btn');
    if (btn) {
      const pre = btn.parentElement._pre;
      const raw = pre ? pre._raw : '';
      const act = btn.dataset.act;
      if (act === 'copy') { api.call('clipboard:write', raw); btn.innerHTML = `${icon('check')} Copied`; setTimeout(() => { btn.innerHTML = `${icon('copy')} Copy`; }, 1400); }
      else if (act === 'insert') this.app.editors.insertAtCursor(raw);
      else if (act === 'run') this.app.terminals.runCommand(raw.trim(), { title: 'Claude command', kind: 'task', cwd: this.app.folder || this.app.home, banner: `\x1b[2m$ ${raw.trim().replace(/\n/g, '\r\n$ ')}\x1b[0m\r\n` });
    }
  }

  scroll(force) {
    const nearBottom = this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight < 160;
    if (force || nearBottom) requestAnimationFrame(() => { this.log.scrollTop = this.log.scrollHeight; });
  }
}

function summarizeInput(i) {
  if (!i) return '';
  if (i.command) return String(i.command).slice(0, 120);
  if (i.file_path) return i.file_path;
  if (i.url) return i.url;
  return JSON.stringify(i).slice(0, 120);
}

function needsLogin(text) {
  return /invalid api key|please run \/login|not logged in|authentication_error|OAuth token has expired|login required|401/i.test(String(text || ''));
}

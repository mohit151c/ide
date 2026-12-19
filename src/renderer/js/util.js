// Small helpers shared by the renderer modules.
export const api = globalThis.window ? globalThis.window.aether : undefined;

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// --- POSIX path helpers (the renderer has no Node "path" module)
export const sep = '/';
export function basename(p) { p = String(p).replace(/\/+$/, ''); const i = p.lastIndexOf('/'); return i >= 0 ? p.slice(i + 1) : p; }
export function dirname(p) { p = String(p).replace(/\/+$/, ''); const i = p.lastIndexOf('/'); return i > 0 ? p.slice(0, i) : '/'; }
export function join(...parts) { return parts.filter(Boolean).join('/').replace(/\/+/g, '/'); }
export function extname(p) { const b = basename(p); const i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; }
export function relative(from, to) {
  if (!from) return to;
  if (to === from) return '';
  if (to.startsWith(from + '/')) return to.slice(from.length + 1);
  return to;
}
export function tildify(p, home) { return home && p && p.startsWith(home) ? '~' + p.slice(home.length) : p; }

const LANG_BY_EXT = {
  '.c': 'c', '.h': 'cpp', '.cpp': 'cpp', '.cc': 'cpp', '.cxx': 'cpp', '.hpp': 'cpp', '.hh': 'cpp', '.hxx': 'cpp', '.c++': 'cpp', '.ino': 'cpp',
  '.py': 'python', '.pyw': 'python', '.pyi': 'python',
  '.v': 'verilog', '.vh': 'verilog', '.vlog': 'verilog', '.sv': 'systemverilog', '.svh': 'systemverilog', '.svi': 'systemverilog',
  '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript', '.ts': 'typescript', '.tsx': 'typescript',
  '.json': 'json', '.jsonc': 'json', '.md': 'markdown', '.markdown': 'markdown', '.html': 'html', '.htm': 'html', '.css': 'css', '.scss': 'scss', '.less': 'less',
  '.java': 'java', '.go': 'go', '.rs': 'rust', '.rb': 'ruby', '.php': 'php', '.lua': 'lua', '.r': 'r', '.pl': 'perl', '.pm': 'perl',
  '.sh': 'shell', '.bash': 'shell', '.zsh': 'shell', '.fish': 'shell', '.tcl': 'tcl', '.do': 'tcl', '.xdc': 'tcl', '.sdc': 'tcl',
  '.yaml': 'yaml', '.yml': 'yaml', '.toml': 'ini', '.ini': 'ini', '.cfg': 'ini', '.conf': 'ini', '.xml': 'xml', '.svg': 'xml',
  '.sql': 'sql', '.kt': 'kotlin', '.swift': 'swift', '.cs': 'csharp', '.dart': 'dart', '.scala': 'scala', '.m': 'objective-c',
  '.dockerfile': 'dockerfile', '.bat': 'bat', '.ps1': 'powershell', '.graphql': 'graphql', '.proto': 'protobuf',
  '.vhd': 'plaintext', '.vhdl': 'plaintext', '.f': 'plaintext', '.txt': 'plaintext', '.log': 'plaintext',
};
export function languageFor(file) {
  const b = basename(file);
  if (/^(GNU)?[Mm]akefile$|\.mk$/.test(b)) return 'makefile';
  if (b === 'Dockerfile') return 'dockerfile';
  if (b === 'CMakeLists.txt') return 'cmake';
  return LANG_BY_EXT[extname(file).toLowerCase()] || 'plaintext';
}
export const LANG_NAMES = {
  c: 'C', cpp: 'C++', python: 'Python', verilog: 'Verilog', systemverilog: 'SystemVerilog', javascript: 'JavaScript', typescript: 'TypeScript',
  json: 'JSON', markdown: 'Markdown', html: 'HTML', css: 'CSS', java: 'Java', go: 'Go', rust: 'Rust', shell: 'Shell', plaintext: 'Plain Text',
  makefile: 'Makefile', yaml: 'YAML', tcl: 'Tcl', cmake: 'CMake', xml: 'XML', ini: 'INI', ruby: 'Ruby', php: 'PHP', lua: 'Lua', r: 'R', perl: 'Perl',
};

// File icon colour + short label for the explorer.
export function fileBadge(name, isDir) {
  if (isDir) return { cls: 'dir', label: '' };
  const e = extname(name).toLowerCase();
  const map = {
    '.c': ['c', 'C'], '.h': ['h', 'H'], '.cpp': ['cpp', '++'], '.cc': ['cpp', '++'], '.hpp': ['h', 'H+'], '.py': ['py', 'Py'],
    '.v': ['v', 'V'], '.sv': ['sv', 'SV'], '.svh': ['sv', 'SH'], '.vh': ['v', 'VH'], '.js': ['js', 'JS'], '.ts': ['ts', 'TS'],
    '.json': ['json', '{}'], '.md': ['md', 'M↓'], '.html': ['html', '<>'], '.css': ['css', '#'], '.java': ['java', 'J'], '.go': ['go', 'Go'],
    '.rs': ['rs', 'Rs'], '.sh': ['sh', '$'], '.vcd': ['vcd', '∿'], '.fst': ['vcd', '∿'], '.yml': ['yml', 'Y'], '.yaml': ['yml', 'Y'],
    '.txt': ['txt', '≡'], '.log': ['txt', '≡'], '.png': ['img', '▣'], '.jpg': ['img', '▣'], '.jpeg': ['img', '▣'], '.svg': ['img', '▣'], '.gif': ['img', '▣'],
    '.tcl': ['sh', 'Tc'], '.xdc': ['sh', 'X'], '.f': ['txt', 'F'],
  };
  if (/^(GNU)?[Mm]akefile$/.test(name)) return { cls: 'mk', label: 'M' };
  const m = map[e];
  return m ? { cls: m[0], label: m[1] } : { cls: 'file', label: '' };
}

// Inline SVG icons (stroke style). Hand-drawn to stay dependency free.
const P = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  sidebar: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 14h18"/>',
  sparkle: '<path d="M12 3c.6 4.2 2.8 6.4 7 7-4.2.6-6.4 2.8-7 7-.6-4.2-2.8-6.4-7-7 4.2-.6 6.4-2.8 7-7z"/><path d="M19 15c.3 1.6 1 2.4 2.5 2.7-1.5.3-2.2 1-2.5 2.6-.3-1.6-1-2.3-2.5-2.6 1.5-.3 2.2-1.1 2.5-2.7z"/>',
  min: '<path d="M5 12h14"/>',
  max: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  restore: '<rect x="5" y="8" width="11" height="11" rx="2"/><path d="M8 8V6a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-2"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  files: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  git: '<circle cx="6" cy="6" r="2.2"/><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="9" r="2.2"/><path d="M6 8.2v7.6M18 11.2c0 4-6 3-11 5.3"/>',
  rocket: '<path d="M12 15c-2-2-3-5-2-9 3-2 6-3 10-3 0 4-1 7-3 10-4 1-7 0-9-2z" transform="translate(-2 2)"/><circle cx="13" cy="9" r="1.6"/><path d="M6 14l-3 1 2-4M10 18l-1 3 4-2"/>',
  cube: '<path d="M12 3 20 7.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2.5 12h3M18.5 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  chevup: '<path d="m6 15 6-6 6 6"/>',
  chevdown: '<path d="m6 9 6 6 6-6"/>',
  chevright: '<path d="m9 6 6 6-6 6"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9c0 5-7 3-11 8"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  newfile: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 11v6M9 14h6"/>',
  newfolder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13h6"/>',
  collapse: '<path d="m7 15 5-5 5 5"/><path d="M5 19h14"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  window: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m7 9 3 3-3 3M12 15h5"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  send: '<path d="M4 12 20 4l-6 16-3-7z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  insert: '<path d="M4 6h16M4 12h9M4 18h16M17 9l3 3-3 3"/>',
  wave: '<path d="M3 12h3l2-6 4 12 3-9 2 3h4"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.3-5.7"/><path d="M4 4v4h4M12 8v4l3 2"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  at: '<circle cx="12" cy="12" r="4"/><path d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.5 7.1"/>',
  bot: '<rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 4v4M9 13v1M15 13v1"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  dot: '<circle cx="12" cy="12" r="4" fill="currentColor"/>',
  diff: '<path d="M6 3v12M12 9H6M18 21V9M12 15h6"/><circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  zoomin: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/>',
  zoomout: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
};
export function icon(name, cls = '') {
  const s = P[name] || P.dot;
  return `<svg class="ico ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${s}</svg>`;
}
export function hydrateIcons(root = document) {
  root.querySelectorAll('.i[data-icon]').forEach((n) => { if (!n.firstChild) n.innerHTML = icon(n.dataset.icon); });
}

// Tiny event bus.
const handlers = new Map();
export const bus = {
  on(evt, fn) { if (!handlers.has(evt)) handlers.set(evt, new Set()); handlers.get(evt).add(fn); return () => handlers.get(evt).delete(fn); },
  emit(evt, payload) { const set = handlers.get(evt); if (set) for (const fn of [...set]) { try { fn(payload); } catch (e) { console.error(evt, e); } } },
};

export function fuzzyScore(query, text) {
  if (!query) return 1;
  query = query.toLowerCase(); const t = text.toLowerCase();
  let qi = 0; let score = 0; let last = -1;
  for (let i = 0; i < t.length && qi < query.length; i++) {
    if (t[i] === query[qi]) {
      score += (i === last + 1 ? 5 : 1) + (i === 0 || '/_-. '.includes(t[i - 1]) ? 4 : 0);
      last = i; qi++;
    }
  }
  if (qi < query.length) return 0;
  return score - t.length * 0.01;
}

export function stripAnsi(s) {
  // eslint-disable-next-line no-control-regex
  return String(s).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[@-Z\\-_]/g, '');
}

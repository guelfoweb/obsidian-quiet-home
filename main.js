const {
  Component, FuzzySuggestModal, MarkdownRenderChild, MarkdownRenderer,
  MarkdownView, Modal, Notice, Platform, Plugin, Setting, TFile, TFolder,
  getFrontMatterInfo, getIcon, getIconIds, setIcon
} = require("obsidian");

const BLOCK = "quiet-home";
const DEFAULT_TITLE = "Quiet Home";
const INITIAL_SHORTCUTS = 1;
const SHORTCUT_LIMIT = 6;
let settingsModalCount = 0;
const calloutTypes = ["todo", "note", "info", "example", "tip"];
const defaultIcons = { todo: "check-circle-2", note: "pencil", info: "info", example: "list", tip: "flame" };
const folderTypes = new Map([
  ["tasks", "todo"], ["work", "note"], ["events", "info"],
  ["teaching", "example"], ["resources", "tip"]
]);
const folderOrder = new Map([...folderTypes.keys()].map((name, index) => [name, index]));
const alphabetical = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const quote = JSON.stringify;
const homeSections = new Map([
  ["quick-access", { label: "Quick Access", icon: "zap" }],
  ["next-actions", { label: "Next Actions", icon: "list-checks" }],
  ["recent-notes", { label: "Recent Notes", icon: "table-2" }],
  ["folders", { label: "Folders", icon: "folder-open" }]
]);
const colors = new Map([
  ["", "Automatic"], ["red", "Red"], ["orange", "Orange"], ["yellow", "Yellow"],
  ["green", "Green"], ["cyan", "Cyan"], ["blue", "Blue"], ["purple", "Purple"], ["pink", "Pink"]
]);

const asText = value => typeof value === "string" ? value : "";
const folderRank = folder => folderOrder.get(folder.name.toLowerCase()) ?? folderOrder.size;

function applyColor(element, color) {
  if (!color || !colors.has(color)) return;
  element.addClass("portable-home-custom-color");
  element.style.setProperty("--portable-home-color", `var(--color-${color})`);
}

function readSettings(saved) {
  const priorities = saved?.priorities;
  const sectionOrder = Array.isArray(saved?.sectionOrder) ? saved.sectionOrder : [];
  return {
    title: asText(saved?.title).trim() || DEFAULT_TITLE,
    openOnStartup: saved?.openOnStartup === true,
    startupPath: asText(saved?.startupPath),
    captureFolder: asText(saved?.captureFolder),
    sectionOrder: [...new Set([...sectionOrder.filter(section => homeSections.has(section)), ...homeSections.keys()])],
    shortcuts: Array.from({ length: SHORTCUT_LIMIT }, (_, index) => {
      const shortcut = saved?.shortcuts?.[index];
      return {
        path: asText(shortcut?.path),
        icon: asText(shortcut?.icon).trim(),
        label: asText(shortcut?.label).trim(),
        color: colors.has(shortcut?.color) ? shortcut.color : "",
        preview: !!asText(shortcut?.path) && shortcut.preview === true
      };
    }),
    quickAccessEnabled: saved?.quickAccessEnabled !== false,
    priorities: {
      path: asText(priorities?.path),
      heading: priorities?.headingEnabled === false ? "" : asText(priorities?.heading),
      enabled: priorities?.enabled !== false
    },
    recentNotesEnabled: saved?.recentNotesEnabled !== false,
    foldersEnabled: saved?.foldersEnabled !== false,
    folderIcons: (Array.isArray(saved?.folderIcons) ? saved.folderIcons : [])
      .filter(entry => typeof entry?.path === "string" && entry.path && typeof entry.icon === "string" && entry.icon)
      .map(({ path, icon }) => ({ path, icon })),
    folderColors: (Array.isArray(saved?.folderColors) ? saved.folderColors : [])
      .filter(entry => typeof entry?.path === "string" && entry.path && entry.color && colors.has(entry.color))
      .map(({ path, color }) => ({ path, color })),
    excludedFolders: (Array.isArray(saved?.excludedFolders) ? saved.excludedFolders : [])
      .filter(path => typeof path === "string" && path)
  };
}

// Compare normalized settings only. Object keys and shortcut slots have a stable order.
const sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function parseSettings(text) {
  const data = JSON.parse(text);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid settings.");
  const defaults = readSettings();
  let known = false;
  for (const [key, fallback] of Object.entries(defaults)) {
    if (!(key in data)) continue;
    known = true;
    const value = data[key];
    if (value === null || typeof value !== typeof fallback || Array.isArray(value) !== Array.isArray(fallback)) {
      throw new Error("Invalid setting: " + key);
    }
  }
  if (!known) throw new Error("No Quiet Home settings found.");
  return data;
}

// Resolve only values changed differently by both editors. Never mix a new
// note path with a heading or shortcut label intended for a different note.
function mergeSettings(base, mine, incoming, choices = []) {
  const conflicts = [];
  function pick(label, before, local, remote) {
    if (sameValue(local, before)) return remote;
    if (sameValue(remote, before) || sameValue(local, remote)) return local;
    const index = conflicts.length;
    conflicts.push({ label, local, remote });
    return choices[index] === "mine" ? local : remote;
  }
  const sources = [base, mine, incoming];
  const result = {};
  for (const [key, label] of Object.entries({
    title: "Home title", captureFolder: "New note folder", sectionOrder: "Section order",
    quickAccessEnabled: "Show Quick Access", recentNotesEnabled: "Show Recent Notes",
    foldersEnabled: "Show Folders"
  })) {
    result[key] = pick(label, base[key], mine[key], incoming[key]);
  }
  const startup = sources.map(({ openOnStartup, startupPath }) => ({ openOnStartup, startupPath }));
  Object.assign(result, pick("Open on startup", ...startup));
  const checklist = sources.map(({ priorities: { path, heading } }) => ({ path, heading }));
  result.priorities = {
    ...pick("Next Actions checklist", ...checklist),
    enabled: pick("Show Next Actions", ...sources.map(s => s.priorities.enabled))
  };

  result.shortcuts = mergeShortcuts(sources.map(s => s.shortcuts), pick);

  for (const [key, value] of [["folderIcons", "icon"], ["folderColors", "color"]]) {
    const maps = sources.map(s => new Map(s[key].map(entry => [entry.path, entry[value]])));
    result[key] = [];
    for (const path of new Set([...maps[2].keys(), ...maps[1].keys()])) {
      const selected = pick(path + " " + value, ...maps.map(map => map.get(path)));
      if (selected) result[key].push({ path, [value]: selected });
    }
  }
  const excluded = sources.map(s => new Set(s.excludedFolders));
  result.excludedFolders = [...new Set([...excluded[2], ...excluded[1]])]
    .filter(path => pick(path + " hidden", ...excluded.map(set => set.has(path))));
  return { settings: readSettings(result), conflicts };
}

// For a reorder, follow each shortcut by its note path so a label or color
// edited elsewhere stays attached to the right note.
function mergeShortcuts(lists, pick) {
  const paths = lists.map(list => list.map(s => s.path));
  const [before] = paths;
  const moved = paths.slice(1).some(order => order.some((path, i) =>
    path && path !== before[i] && before.includes(path)));
  let order = before;
  if (moved) {
    const used = before.filter(Boolean);
    const sorted = before.slice().sort();
    if (new Set(used).size !== used.length || paths.some(p => !sameValue(p.slice().sort(), sorted))) {
      // Reassigning or duplicating notes while reordering is ambiguous.
      return pick("Quick Access shortcuts and order", ...lists);
    }
    order = pick("Shortcut order", ...paths);
  }
  const unused = lists.map(list => list.filter(s => !s.path));
  return order.map((path, i) => {
    const items = lists.map((list, source) => {
      if (!moved) return list[i];
      return path ? list.find(s => s.path === path) : unused[source].shift();
    });
    const name = "Shortcut " + (i + 1);
    if (items.some(item => item.path !== path)) return pick(name, ...items);
    return {
      path,
      label: pick(name + " label", ...items.map(item => item.label)),
      icon: pick(name + " icon", ...items.map(item => item.icon)),
      color: pick(name + " color", ...items.map(item => item.color)),
      preview: pick(name + " preview", ...items.map(item => item.preview))
    };
  });
}

function describeChange(value) {
  if (Array.isArray(value)) return value.map(describeChange).filter(Boolean).join(" → ");
  if (value && typeof value === "object") {
    return Object.values(value).filter(v => v !== "").map(describeChange).join(" · ");
  }
  if (typeof value === "boolean") return value ? "On" : "Off";
  return value || "Default";
}

function settingsAfterRename(settings, oldPath, newPath) {
  const next = readSettings(settings);
  let changed = false;
  const renamePath = path => {
    if (path !== oldPath && !path.startsWith(`${oldPath}/`)) return path;
    changed = true;
    return newPath + path.slice(oldPath.length);
  };
  for (const entry of [...next.shortcuts, next.priorities, ...next.folderIcons, ...next.folderColors]) {
    entry.path = renamePath(entry.path);
  }
  next.captureFolder = renamePath(next.captureFolder);
  next.startupPath = renamePath(next.startupPath);
  next.excludedFolders = next.excludedFolders.map(renamePath);
  return changed ? next : null;
}

function checklistItems(cache, heading) {
  if (!cache) return null;
  const headings = cache.headings ?? [];
  const section = heading ? headings.find(entry => entry.heading === heading) : undefined;
  if (heading && !section) return null;

  const start = section?.position.start.line ?? -1;
  const end = section
    ? headings.find(entry => entry.position.start.line > start && entry.level <= section.level)
      ?.position.start.line ?? Infinity
    : Infinity;
  return (cache.listItems ?? []).filter(({ task, position }) =>
    typeof task === "string" && position.start.line > start && position.start.line < end);
}

function taskChange(snapshot, task) {
  if (!task) return null;
  const lines = snapshot.split("\n");
  const index = task.position.start.line;
  const line = lines[index] ?? "";
  const marker = /^(\s*(?:>\s*)*(?:[-+*]|\d+[.)])\s+\[)([^\]\r\n])\]/.exec(line);
  if (!marker || marker[2] !== task.task) return null;

  const offset = marker[1].length;
  const next = /x/i.test(marker[2]) ? " " : "x";
  lines[index] = line.slice(0, offset) + next + line.slice(offset + 1);
  return { content: lines.join("\n"), next };
}

function callout(type, title, expanded, body) {
  const opening = `[!${type}]${expanded ? "+" : "-"} ${title}`;
  return [opening, "", body].join("\n").split("\n").map(line => `> ${line}`).join("\n");
}

function base(body) {
  return ["```base", body, "```"].join("\n");
}

function filters(expressions) {
  return expressions.map(expression => `    - ${quote(expression)}`).join("\n");
}

function isIndexedNote(file, homePath) {
  return file instanceof TFile && file.extension === "md" && file.path !== homePath;
}

function folderGroups(folder, root, homePath) {
  const groups = [];
  const pending = [folder ?? root];
  while (pending.length) {
    const current = pending.pop();
    const notes = [];
    for (const child of current.children) {
      if (child.name.startsWith(".")) continue;
      if (isIndexedNote(child, homePath)) notes.push(child);
      // Vault Root contains only notes directly in the root.
      if (folder && child instanceof TFolder) pending.push(child);
    }
    if (!notes.length) continue;
    notes.sort((a, b) => alphabetical.compare(a.basename, b.basename));
    const label = current === folder || current === root
      ? "General" : current.path.slice(folder.path.length + 1);
    groups.push({ label, notes });
  }
  return groups.sort((a, b) => alphabetical.compare(a.label, b.label));
}

function recentBase(homePath, prioritiesPath) {
  const conditions = ['file.ext == "md"', `file.path != ${quote(homePath)}`];
  if (prioritiesPath) conditions.push(`file.path != ${quote(prioritiesPath)}`);
  return base(`filters:
  and:
${filters(conditions)}
formulas:
  note_link: file.asLink(file.basename)
  modified_short: file.mtime.format("DD/MM/YY HH:mm")
properties:
  file.folder:
    displayName: Folder
  formula.note_link:
    displayName: Note
  formula.modified_short:
    displayName: Modified
views:
  - type: table
    name: Recent Notes
    order:
      - file.folder
      - formula.note_link
      - formula.modified_short
    sort:
      - property: file.mtime
        direction: DESC
      - property: file.name
        direction: ASC
    limit: 5
    columnSize:
      file.folder: ${Platform.isPhone ? 100 : 300}
      formula.note_link: ${Platform.isPhone ? 134 : 174}
      formula.modified_short: ${Platform.isPhone ? 112 : 208}`);
}

// QH1 fixes the KDF, tag size and associated data. A new format needs a new version.
const SECRET_BLOCK = "quiet-home-secret";
const SECRET_FENCE = "```" + SECRET_BLOCK;
const SECRET_AAD = new TextEncoder().encode("Quiet Home secret note v1");
const SECRET_LIMIT = 4 * 1024 * 1024;
const encryptText = new TextEncoder();
const decodeText = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function toBase64(bytes) {
  const parts = [];
  for (let i = 0; i < bytes.length; i += 16384) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
  }
  return btoa(parts.join(""));
}

function fromBase64(value) {
  const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0));
  if (toBase64(bytes) !== value) throw new Error("Invalid encoding.");
  return bytes;
}

function readSecret(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines[0] !== SECRET_FENCE || lines[1] !== "QH1" || lines.at(-1) !== "```") {
    throw new Error("Unknown secret note format.");
  }
  const salt = fromBase64(lines[2]);
  const iv = fromBase64(lines[3]);
  const ciphertext = fromBase64(lines.slice(4, -1).join(""));
  if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 16 ||
      ciphertext.length > SECRET_LIMIT + 16) throw new Error("Invalid secret note.");
  return { salt, iv, ciphertext };
}

async function secretKey(password, salt) {
  const bytes = encryptText.encode(password.normalize("NFC"));
  try {
    const material = await crypto.subtle.importKey("raw", bytes, "PBKDF2", false, ["deriveKey"]);
    return await crypto.subtle.deriveKey(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 }, material,
      { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]
    );
  } finally {
    bytes.fill(0);
  }
}

function secretParams(iv) {
  return { name: "AES-GCM", iv, tagLength: 128, additionalData: SECRET_AAD };
}

async function readCleartext({ iv, ciphertext }, key) {
  const bytes = new Uint8Array(await crypto.subtle.decrypt(secretParams(iv), key, ciphertext));
  try {
    return decodeText.decode(bytes);
  } finally {
    bytes.fill(0);
  }
}

async function sealNote(text, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await secretKey(password, salt);
  return sealWithKey(text, key, salt);
}

// Each edit keeps the note's salt and derived key, but always gets a new IV.
async function encryptWithKey(text, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = encryptText.encode(text);
  try {
    const sealed = await crypto.subtle.encrypt(secretParams(iv), key, bytes);
    return { iv, ciphertext: new Uint8Array(sealed) };
  } finally {
    bytes.fill(0);
  }
}

async function sealWithKey(text, key, salt) {
  if (new Blob([text]).size > SECRET_LIMIT) throw new RangeError("Note too large.");
  const { iv, ciphertext } = await encryptWithKey(text, key);
  const payload = toBase64(ciphertext).match(/.{1,96}/g);
  const envelope = [SECRET_FENCE, "QH1", toBase64(salt), toBase64(iv), ...payload, "```", ""].join("\n");
  // Verify the exact serialized form before replacing the note.
  if (await readCleartext(readSecret(envelope), key) !== text) throw new Error("Verification failed.");
  return envelope;
}

// A card is one link. Extract plain text instead of running a second Markdown
// renderer, which could execute code blocks, fetch remote images or embed Home.
const PREVIEW_BYTES = 1024 * 1024;
const PREVIEW_LINES = 4;

function previewExcerpt(text, basename, title) {
  const start = getFrontMatterInfo(text).contentStart;
  const body = text.slice(start, start + 8192)
    .replace(/%%[\s\S]*?(?:%%|$)|<!--[\s\S]*?(?:-->|$)/g, "");
  const lines = [];
  let fence = "";
  let coverSource = "";
  for (const raw of body.split(/\r?\n/)) {
    let line = raw.trim().replace(/^(?:>\s*)+/, "");
    if (!line) continue;
    if (fence) {
      if (line.startsWith(fence) && !line.replace(/^[~\x60]+/, "").trim()) fence = "";
      continue;
    }
    const opening = /^(\x60{3,}|~{3,})/.exec(line);
    if (opening) {
      fence = opening[1];
      continue;
    }
    if (/^(?:[-=_* ]{3,}|[| :\t-]*\|[| :\t-]*)$/.test(line)) continue;
    if (line.includes("![")) coverSource += line + "\n";
    line = line.slice(0, 512)
      .replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, path, alias) => alias || path)
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>|\*\*|__|\x60|~~/g, "")
      .replace(/^#{1,6}\s+|^\[![^\]]+\][+-]?\s*|^\||\|$/g, "")
      .replace(/\s*\|\s*/g, " · ").trim();
    if (!line || (!lines.length && (line === basename || line === title))) continue;
    const task = /^[-+*]\s+\[([ xX])\]\s+/.exec(line);
    if (task) line = line.slice(task[0].length);
    else line = line.replace(/^[-+*]\s+/, "• ");
    lines.push({ text: line, done: task ? task[1] !== " " : null });
    if (lines.length === PREVIEW_LINES) break;
  }
  return { lines, coverSource };
}

function previewImage(app, file, source) {
  if (!source) return null;
  const embeds = app.metadataCache.getFileCache(file)?.embeds ?? [];
  for (const { link, original } of embeds) {
    if (!source.includes(original) || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(link)) continue;
    if (!/\.(?:png|jpe?g|webp|gif|avif)$/i.test(link)) continue;
    const image = app.metadataCache.getFirstLinkpathDest(link, file.path);
    if (image instanceof TFile && image.stat.size <= 8 * 1024 * 1024) return image;
  }
  return null;
}

class HomeBlock extends MarkdownRenderChild {
  constructor(plugin, element, source) {
    super(element);
    this.plugin = plugin;
    this.source = source;
    this.openFolders = new Set();
  }

  onload() {
    this.plugin.blocks.add(this);
    this.containerEl.addClass("portable-home");
    // Obsidian may render the block before attaching it to a note.
    const markHome = () => {
      const el = this.containerEl;
      const host = el.closest(".markdown-preview-sizer, .cm-sizer");
      const topLevel = el.matches(".markdown-preview-sizer > .el-pre > *, .cm-content > .cm-embed-block > *");
      this.setTitleHost(topLevel && !el.closest(".internal-embed") ? host : null);
    };
    this.register(this.containerEl.onNodeInserted(markHome));
    markHome();
    this.register(this.containerEl.onWindowMigrated(() => {
      if (!this.folderFrame) return;
      this.cancelFolderFrame();
      this.updateFolders();
    }));
    this.reset();
  }

  onunload() {
    this.cancelFolderFrame();
    this.plugin.blocks.delete(this);
    this.setTitleHost(null);
    this.previews = [];
    this.prioritiesComponent = null;
    this.folderViews.clear();
  }

  setTitleHost(host) {
    const previous = this.titleHost;
    if (previous === host) return;
    this.titleHost = host;
    // During a refresh two blocks can briefly share the same view.
    if (previous && ![...this.plugin.blocks].some(block => block.titleHost === previous)) {
      previous.removeClass("quiet-home-view");
    }
    host?.addClass("quiet-home-view");
  }

  reset() {
    this.cancelFolderFrame();
    this.previews = [];
    if (this.layout) this.removeChild(this.layout);
    this.layout = this.addChild(new Component());
    this.containerEl.empty();
    this.folderViews = new Map();

    const settings = this.plugin.settings;
    this.priorities = null;
    this.prioritiesComponent = null;
    this.folders = null;
    this.renderHeader(settings.title);

    const visible = {
      "quick-access": settings.quickAccessEnabled,
      "next-actions": settings.priorities.enabled,
      "recent-notes": settings.recentNotesEnabled,
      folders: settings.foldersEnabled
    };
    for (const section of settings.sectionOrder) {
      if (!visible[section]) continue;

      const container = this.containerEl.createDiv({
        cls: "portable-home-content-section", attr: { "data-section": section }
      });
      switch (section) {
        case "quick-access":
          this.renderShortcuts(container);
          if (!container.childElementCount) container.remove();
          break;
        case "next-actions":
          this.priorities = container.createDiv("portable-home-priorities");
          this.renderPriorities();
          break;
        case "recent-notes": {
          const recent = container.createDiv("portable-home-recent");
          const checklist = this.plugin.note(settings.priorities.path);
          void this.render(recentBase(this.source, checklist?.path), recent);
          break;
        }
        case "folders":
          this.folders = container.createDiv("portable-home-folders");
          this.updateFolders();
          break;
      }
    }
  }

  renderPriorities() {
    const source = this.plugin.settings.priorities;
    if (!source.enabled || !this.priorities) return;
    const file = this.plugin.note(source.path);
    const previous = this.priorities.querySelector(".callout");
    const expanded = previous ? !previous.classList.contains("is-collapsed") : true;
    if (this.prioritiesComponent) this.layout.removeChild(this.prioritiesComponent);
    const component = this.layout.addChild(new Component());
    this.prioritiesComponent = component;
    this.priorities.empty();
    let body = "Choose a checklist in Home settings.";
    let heading = "";
    let hasChecklist = false;
    if (file && file.path !== this.source) {
      heading = source.heading;
      const cache = this.plugin.app.metadataCache.getFileCache(file);
      if (heading && cache && !cache.headings?.some(entry => entry.heading === heading)) {
        body = "Select a checklist heading in Home settings.";
      } else {
        const subpath = heading ? `#${heading}` : "";
        body = `!${this.plugin.app.fileManager.generateMarkdownLink(file, this.source, subpath, "next-actions")}`;
        hasChecklist = true;
      }
    }
    if (hasChecklist) this.configureTasks(this.priorities, component, file, heading);
    void this.render(callout("todo", "Next Actions", expanded, body), this.priorities, component).then(rendered => {
      if (!rendered || component !== this.prioritiesComponent) return;
      const box = this.priorities.querySelector(".callout");
      const control = box?.querySelector(".callout-title");
      if (!control) return;
      control.setAttrs({ role: "button", tabindex: "0", "aria-label": "Next Actions", title: "Next Actions" });
      const update = () => control.setAttribute("aria-expanded", String(!box.classList.contains("is-collapsed")));
      const observer = new MutationObserver(update);
      observer.observe(box, { attributes: true, attributeFilter: ["class"] });
      component.register(() => observer.disconnect());
      component.registerDomEvent(control, "keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        control.click();
      });
      update();
    });
  }

  async render(markdown, element, component = this.layout) {
    try {
      await MarkdownRenderer.render(this.plugin.app, markdown, element, this.source, component);
      return true;
    } catch (error) {
      console.error("Quiet Home could not render a section.", error);
      if (element.isConnected) element.setText("Could not display this section.");
      return false;
    }
  }

  renderHeader(title) {
    const header = this.containerEl.createDiv("portable-home-header");
    header.createEl("h1", { text: title, cls: "portable-home-title" });
    const actions = header.createDiv("portable-home-header-actions");
    const search = actions.createEl("button", {
      cls: "clickable-icon portable-home-search",
      attr: { type: "button", "aria-label": "Open Quick Switcher", title: "Open Quick Switcher" }
    });
    setIcon(search, "search");
    search.addEventListener("click", () => {
      if (!this.plugin.app.commands?.executeCommandById?.("switcher:open")) {
        new Notice("Enable Quick Switcher in Obsidian’s Core plugins settings.");
      }
    });
    this.privacyButton = actions.createEl("button", {
      cls: "clickable-icon portable-home-privacy", attr: { type: "button" }
    });
    this.privacyButton.addEventListener("click", () => this.plugin.togglePrivacy());
    this.updatePrivacy();
    const add = actions.createEl("button", {
      cls: "clickable-icon portable-home-new-note",
      attr: { type: "button", "aria-label": "New note", title: "New note" }
    });
    setIcon(add, "plus");
    add.addEventListener("click", () => {
      const leaf = this.plugin.app.workspace.getLeavesOfType("markdown")
        .find(item => item.view.containerEl.contains(this.containerEl));
      void this.plugin.captureNote(leaf);
    });
    const lock = actions.createEl("button", {
      cls: "clickable-icon portable-home-secret",
      attr: { type: "button", "aria-label": "Secret note", title: "Secret note" }
    });
    setIcon(lock, "lock");
    lock.addEventListener("click", () => this.plugin.chooseSecret(this.source));
    const configure = actions.createEl("button", {
      cls: "clickable-icon portable-home-configure",
      attr: { type: "button", "aria-label": "Configure Home", title: "Configure Home" }
    });
    setIcon(configure, "settings");
    configure.addEventListener("click", () => this.plugin.configure(this.source));
  }

  updatePrivacy() {
    const hidden = this.plugin.privacyEnabled;
    this.containerEl.classList.toggle("portable-home-private", hidden);
    for (const card of this.previews) void this.refreshPreview(card);
    const label = hidden ? "Show Home content" : "Hide Home content";
    this.privacyButton.setAttrs({ "aria-label": label, title: label, "aria-pressed": String(hidden) });
    setIcon(this.privacyButton, hidden ? "eye-off" : "eye");
  }

  noteLink(container, file, className) {
    const link = container.createEl("a", {
      cls: `internal-link ${className}`,
      attr: { "data-href": file.path, href: `./${file.path.split("/").map(encodeURIComponent).join("/")}` }
    });
    link.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      const { workspace } = this.plugin.app;
      const target = workspace.getLeaf(event.ctrlKey || event.metaKey);
      void target.openFile(file).catch(error => {
        new Notice("Could not open this note.");
        console.warn("Quiet Home could not open a note.", error);
      });
    });
    return link;
  }

  renderShortcuts(container) {
    const row = container.createDiv("portable-home-shortcuts");
    const grid = container.createDiv("portable-home-previews");
    for (const shortcut of this.plugin.settings.shortcuts) {
      const file = this.plugin.note(shortcut.path);
      if (!file || file.path === this.source) continue;
      const link = this.noteLink(shortcut.preview ? grid : row, file, "portable-home-shortcut");
      applyColor(link, shortcut.color);
      const title = shortcut.label || file.basename;
      const heading = shortcut.preview ? link.createSpan("portable-home-preview-heading") : link;
      if (shortcut.icon) {
        const glyph = heading.createSpan({ cls: "portable-home-shortcut-icon", attr: { "aria-hidden": "true" } });
        const svg = getIcon(shortcut.icon);
        if (svg) glyph.appendChild(svg);
        else glyph.setText(shortcut.icon);
      }
      if (!shortcut.preview) {
        link.appendText(title);
        continue;
      }
      heading.createSpan({ cls: "portable-home-preview-title", text: title });
      setIcon(heading.createSpan({ cls: "portable-home-preview-pin", attr: { "aria-hidden": "true" } }), "pin");
      const body = link.createSpan("portable-home-preview-body");
      const card = { file, link, title, body };
      this.previews.push(card);
      void this.refreshPreview(card);
    }
    if (!row.childElementCount) row.remove();
    if (this.previews.length > 4) grid.addClass("is-multirow");
    if (!grid.childElementCount) grid.remove();
  }

  async refreshPreview(card) {
    const { file, link, body, title } = card;
    const { app, unlocked } = this.plugin;
    const request = Symbol();
    card.request = request;
    const clear = () => {
      body.empty();
      card.cover?.remove();
      card.cover = null;
    };
    if (this.plugin.privacyEnabled) return clear();
    const isCurrent = () => !this.plugin.disposed && card.request === request && this.previews.includes(card);
    try {
      const read = !unlocked.isProtected(file) && file.stat.size <= PREVIEW_BYTES;
      const text = read ? await app.vault.cachedRead(file) : null;
      if (!isCurrent()) return;
      clear();
      if (unlocked.isProtected(file) || (text !== null && hasEnvelope(text))) {
        setIcon(body.createSpan({ attr: { "aria-hidden": "true" } }), "lock");
        body.appendText("Preview hidden");
        return;
      }
      if (text === null) return body.setText("Open note to read");
      const { lines, coverSource } = previewExcerpt(text, file.basename, title);
      const image = previewImage(app, file, coverSource);
      if (image) {
        const cover = link.createEl("img", {
          cls: "portable-home-preview-cover", attr: { alt: "", loading: "lazy", decoding: "async" }
        });
        card.cover = cover;
        link.prepend(cover);
        cover.addEventListener("error", () => cover.remove(), { once: true });
        cover.src = app.vault.getResourcePath(image);
      }
      if (!lines.length && !image) body.setText(text.trim() ? "Open note to read" : "Empty note");
      for (const line of lines) {
        const item = body.createSpan("portable-home-preview-line");
        if (line.done !== null) {
          item.addClass("is-task");
          if (line.done) item.addClass("is-done");
          const icon = item.createSpan({ attr: { role: "img", "aria-label": line.done ? "Completed" : "To do" } });
          setIcon(icon, line.done ? "square-check" : "square");
        }
        item.createSpan({ text: line.text });
      }
    } catch {
      if (!isCurrent()) return;
      clear();
      body.setText("Preview unavailable");
    }
  }

  configureTasks(container, component, file, heading) {
    // Programmatically rendered embeds have no editor section to handle task clicks.
    const { vault, metadataCache } = this.plugin.app;
    const cache = metadataCache.getFileCache(file);
    const tasks = checklistItems(cache, heading);
    const snapshot = vault.cachedRead(file).catch(() => null);
    let saving = false;
    component.registerDomEvent(container, "click", event => {
      const checkbox = event.target.closest?.("input.task-list-item-checkbox");
      const embed = container.querySelector(".internal-embed");
      if (!checkbox || !embed || checkbox.closest(".internal-embed") !== embed) return;

      event.preventDefault();
      event.stopPropagation();
      if (saving) return;
      const boxes = [...embed.querySelectorAll("input.task-list-item-checkbox")]
        .filter(input => input.closest(".internal-embed") === embed);
      if (cache !== metadataCache.getFileCache(file) || !tasks || boxes.length !== tasks.length) {
        new Notice("Open the checklist note to update this task.");
        return;
      }
      saving = true;
      void this.toggleTask(file, snapshot, tasks[boxes.indexOf(checkbox)], component).then(next => {
        if (!next || !checkbox.isConnected) return;
        const item = checkbox.closest(".task-list-item");
        if (!item) return;
        item.dataset.task = next;
        item.classList.toggle("is-checked", next === "x");
        checkbox.checked = next === "x";
      }).finally(() => { saving = false; });
    }, true);

    const update = () => {
      const embed = container.querySelector(".internal-embed");
      if (!embed) return;
      const items = [...embed.querySelectorAll(".task-list-item")]
        .filter(item => item.closest(".internal-embed") === embed);
      const open = items.filter(item => !item.matches('.is-checked, [data-task="x" i]'));
      const visible = new Set(open.slice(0, 3));
      for (const item of [...visible]) {
        for (let parent = item.parentElement?.closest(".task-list-item");
          parent && container.contains(parent); parent = parent.parentElement?.closest(".task-list-item")) {
          visible.add(parent);
        }
      }
      for (const item of items) item.classList.toggle("portable-home-hidden-task", !visible.has(item));
    };
    const observer = new MutationObserver(update);
    observer.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-task"] });
    component.register(() => observer.disconnect());
  }

  async toggleTask(file, snapshotPromise, task, component) {
    try {
      const vault = this.plugin.app.vault;
      const snapshot = await snapshotPromise;
      const change = snapshot === null ? null : taskChange(snapshot, task);
      if (!change) throw new Error("The checklist changed.");
      await vault.process(file, current => {
        if (current !== snapshot || component !== this.prioritiesComponent) {
          throw new Error("The checklist changed.");
        }
        return change.content;
      });
      return change.next;
    } catch (error) {
      new Notice("The task could not be updated. Try again from the checklist note.");
      console.warn("Quiet Home could not update a task.", error);
    }
  }

  renderFolderNotes(content, folder) {
    content.empty();
    const groups = folderGroups(folder, this.plugin.app.vault.getRoot(), this.source);
    if (!groups.length) {
      content.createDiv({ cls: "portable-home-empty", text: "No notes yet." });
      return;
    }
    for (const { label, notes } of groups) {
      const group = content.createDiv("portable-home-group");
      const heading = group.createDiv("portable-home-group-name");
      heading.createSpan({ text: "📁", attr: { "aria-hidden": "true" } });
      heading.createSpan({ text: label });
      const list = group.createEl("ul", { attr: { "aria-label": label } });
      for (const file of notes) {
        const link = this.noteLink(list.createEl("li"), file, "portable-home-note");
        link.setText(file.basename);
      }
    }
  }

  createFolderView(folder) {
    const path = folder?.path ?? "";
    const type = folderTypes.get(folder?.name.toLowerCase())
      ?? calloutTypes[(folder?.name.codePointAt(0) ?? 0) % calloutTypes.length];
    const { folderIcons, folderColors } = this.plugin.settings;
    const element = this.folders.createDiv("portable-home-folder");
    const box = element.createEl("details", {
      cls: "callout is-collapsible", attr: { "data-callout": type }
    });
    const title = box.createEl("summary", { cls: "callout-title" });
    const icon = folderIcons.find(entry => entry.path === path)?.icon;
    const glyph = title.createDiv("callout-icon");
    const svg = icon && getIcon(icon);
    if (svg) glyph.appendChild(svg);
    else setIcon(glyph, defaultIcons[type]);
    title.createDiv({ cls: "callout-title-inner", text: folder?.name ?? "Vault Root" });
    setIcon(title.createDiv("callout-fold"), "chevron-down");
    applyColor(box, folderColors.find(entry => entry.path === path)?.color);
    const content = box.createDiv("callout-content");
    const view = { element, box, content, folder };
    box.addEventListener("toggle", () => {
      if (this.folderViews.get(path) !== view) return;
      if (box.open) {
        this.openFolders.add(path);
        this.renderFolderNotes(content, folder);
      } else {
        this.openFolders.delete(path);
        content.empty();
      }
    });
    box.open = this.openFolders.has(path);
    return view;
  }

  cancelFolderFrame() {
    if (!this.folderFrame) return;
    const { win, id } = this.folderFrame;
    this.folderFrame = null;
    win.cancelAnimationFrame(id);
  }

  queueFolderUpdate(path, oldPath) {
    if (!this.folders) return;
    // Each dashboard follows its own window, even while the main window is hidden.
    if (!this.folderFrame) {
      const win = this.containerEl.win;
      const paths = new Set();
      const id = win.requestAnimationFrame(() => {
        this.folderFrame = null;
        this.updateFolders(paths);
      });
      this.folderFrame = { win, id, paths };
    }
    for (const changed of [oldPath, path]) {
      if (changed) this.folderFrame.paths.add(changed.includes("/") ? changed.split("/")[0] : "");
    }
  }

  updateFolders(changedPaths) {
    if (!this.folders) return;
    const root = this.plugin.app.vault.getRoot();
    const excluded = new Set(this.plugin.settings.excludedFolders);
    const entries = this.plugin.mainFolders().filter(folder => !excluded.has(folder.path));
    if (root.children.some(entry => isIndexedNote(entry, this.source))) entries.push(null);
    this.folders.parentElement.hidden = entries.length === 0;
    const activePaths = new Set(entries.map(folder => folder?.path ?? ""));
    for (const [path, view] of this.folderViews) {
      if (activePaths.has(path)) continue;
      view.element.remove();
      this.folderViews.delete(path);
      this.openFolders.delete(path);
    }
    entries.forEach((folder, index) => {
      const path = folder?.path ?? "";
      let view = this.folderViews.get(path);
      if (!view || view.folder !== folder) {
        view?.element.remove();
        view = this.createFolderView(folder);
        this.folderViews.set(path, view);
      } else if (view.box.open && (!changedPaths || changedPaths.has(path))) {
        this.renderFolderNotes(view.content, folder);
      }
      if (this.folders.children[index] !== view.element) {
        this.folders.insertBefore(view.element, this.folders.children[index] ?? null);
      }
    });
  }
}

const UNLOCKED_PATHS = "quiet-home:unlocked-notes";
const hasEnvelope = text => /^(?:[ \t]*(?:\x60{3,}|~{3,})[ \t]*quiet-home-secret\b|QH\d+\r?$)/m.test(text);
const hasDashboard = text => /^[ \t]*(?:\x60{3,}|~{3,})[ \t]*quiet-home(?:[ \t\r\n]|$)/m.test(text);
const normalizedLines = text => text.replace(/\r\n?/g, "\n");

function noteViews(app, file) {
  return app.workspace.getLeavesOfType("markdown").map(leaf => leaf.view)
    .filter(view => view instanceof MarkdownView && view.file === file);
}

function editorsMatch(app, file, text) {
  const expected = normalizedLines(text);
  return noteViews(app, file).every(view =>
    view.getMode() !== "source" || view.editor.getValue() === expected);
}

// Only file paths survive a restart, in Obsidian's device-local vault storage.
// A null entry means the note is still readable, but the key is no longer available.
class UnlockedNotes {
  constructor(plugin) {
    this.plugin = plugin;
    this.app = plugin.app;
    this.entries = new Map();
    this.buttons = new Map();
    const paths = this.app.loadLocalStorage(UNLOCKED_PATHS);
    this.restoring = new Set(Array.isArray(paths) ? paths : []);
    const { workspace, vault } = this.app;
    plugin.registerEvent(workspace.on("file-open", () => this.updateButtons()));
    plugin.registerEvent(workspace.on("layout-change", () => this.updateButtons()));
    plugin.registerEvent(workspace.on("active-leaf-change", () => this.updateButtons()));
    plugin.registerEvent(vault.on("rename", file => {
      if (this.entries.has(file) || (file instanceof TFolder && this.entries.size)) this.changed();
    }));
    plugin.registerEvent(vault.on("delete", file => this.forget(file)));
    // Drop a stale reminder when sync brings in an already locked version.
    plugin.registerEvent(this.app.metadataCache.on("changed", (file, data) => {
      if (!this.entries.has(file) || !data?.startsWith(SECRET_FENCE)) return;
      const session = this.entries.get(file);
      void vault.cachedRead(file).then(current => {
        if (current !== data || this.entries.get(file) !== session) return;
        readSecret(current);
        this.forget(file);
      }).catch(() => { /* Keep the reminder if the file is unavailable or malformed. */ });
    }));
    plugin.register(() => {
      for (const button of this.buttons.values()) button.remove();
      this.buttons.clear();
      this.entries.clear();
    });
    workspace.onLayoutReady(() => void this.restore());
  }

  isProtected(file) {
    const target = this.plugin.secretModal?.target;
    return this.entries.has(file) || this.restoring.has(file.path) ||
      (target?.file === file && !!target.sealed);
  }

  async restore() {
    if (!this.restoring.size) return;
    let count = 0;
    for (const path of this.restoring) {
      if (this.plugin.disposed) return;
      const file = typeof path === "string" && this.plugin.note(path);
      if (!file) continue;
      try {
        const text = await this.app.vault.read(file);
        if (this.plugin.disposed) return;
        if (!hasEnvelope(text) && !this.entries.has(file)) {
          this.entries.set(file, null);
          count++;
        }
      } catch {
        // A missing file may still be arriving from sync.
        continue;
      }
    }
    if (this.plugin.disposed) return;
    this.restoring.clear();
    this.changed();
    if (count) new Notice(count === 1 ? "One note is still unlocked. Use Lock in its toolbar." :
      count + " notes are still unlocked. Use Lock in each note’s toolbar.");
  }

  remember(file, key, salt) {
    this.entries.set(file, { key, salt });
    this.changed();
  }

  forget(file) {
    if (this.entries.delete(file)) this.changed();
  }

  changed() {
    const paths = Array.from(this.entries.keys(), file => file.path);
    try {
      this.app.saveLocalStorage(UNLOCKED_PATHS, paths.length ? paths : null);
    } catch {
      new Notice("Quiet Home could not update the local reminder for unlocked notes.");
    }
    this.updateButtons();
  }

  updateButtons() {
    const visible = new Set();
    if (this.entries.size) {
      for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
        const view = leaf.view;
        if (!(view instanceof MarkdownView) || !this.entries.has(view.file)) continue;
        visible.add(view);
        if (this.buttons.get(view)?.parentElement) continue;
        const button = view.addAction("lock-open", "Lock note", () => {
          if (this.entries.has(view.file)) void this.plugin.openSecret(view.file, "lock");
        });
        button.addClass("quiet-secret-relock");
        button.createSpan({ text: "Lock" });
        this.buttons.set(view, button);
      }
    }
    for (const [view, button] of this.buttons) {
      if (visible.has(view)) continue;
      button.remove();
      this.buttons.delete(view);
    }
  }
}

class SecretNoteModal extends Modal {
  constructor(plugin, target) {
    super(plugin.app);
    this.plugin = plugin;
    this.target = target;
  }

  onOpen() {
    this.modalEl.addClass("quiet-secret");
    this.secretDocument = this.contentEl.ownerDocument;
    this.hidePrompt = () => { if (this.secretDocument.hidden) this.close(); };
    this.secretDocument.addEventListener("visibilitychange", this.hidePrompt);
    const { file, path, sealed } = this.target;
    this.setTitle(sealed ? "Unlock note" : "Lock note");
    this.contentEl.createDiv({ cls: "quiet-secret-path", text: path });
    const resume = this.plugin.unlocked.entries.has(file);
    const hint = sealed
      ? "This writes readable Markdown to your vault. The note stays unlocked after closing or restarting Obsidian. Sync and backups may keep readable copies."
      : (resume ? "The previous key is no longer in memory. " : "") +
        "Set a password of at least 15 characters. There is no password reset. File names, attachments and earlier copies may remain readable.";
    this.contentEl.createEl("p", { cls: "quiet-secret-hint", text: hint });
    const field = label => {
      const row = this.contentEl.createEl("label", { cls: "quiet-secret-field" });
      row.createSpan({ text: label });
      return row.createEl("input", { attr: {
        type: "password", "aria-label": label, autocomplete: "off", autocapitalize: "none",
        autocorrect: "off", spellcheck: "false"
      } });
    };
    const first = field("Password");
    const repeat = sealed ? null : field("Confirm password");
    const status = this.contentEl.createDiv({ cls: "quiet-secret-status", attr: { role: "alert" } });
    const actions = this.contentEl.createDiv("quiet-secret-actions");
    const cancel = actions.createEl("button", { text: "Cancel" });
    cancel.addEventListener("click", () => this.close());
    const submit = actions.createEl("button", { cls: "mod-cta", text: sealed ? "Unlock" : "Lock" });
    const run = async () => {
      if (this.closed || submit.disabled) return;
      if (!first.value || (!sealed && Array.from(first.value.normalize("NFC").trim()).length < 15)) {
        status.setText(sealed ? "Enter your password." : "Use at least 15 characters.");
        first.focus();
        return;
      }
      if (repeat && first.value !== repeat.value) {
        status.setText("The passwords don’t match.");
        repeat.focus();
        return;
      }
      submit.disabled = true;
      status.setText(sealed ? "Unlocking…" : "Locking…");
      const password = first.value;
      first.value = "";
      if (repeat) repeat.value = "";
      let value, key;
      try {
        if (sealed) {
          key = await secretKey(password, sealed.salt);
          value = await readCleartext(sealed, key);
        } else {
          value = await sealNote(this.target.snapshot, password);
        }
      } catch {
        if (!this.closed) {
          submit.disabled = false;
          status.setText(sealed ? "Incorrect password or damaged note." : "Encryption failed. The note was not replaced.");
          first.focus();
        }
        return;
      }
      if (this.closed) return;
      this.committing = true;
      cancel.disabled = true;
      try {
        await this.plugin.commitSecret(this.target, value, key);
      } finally {
        this.committing = false;
        this.close();
      }
    };
    submit.addEventListener("click", run);
    for (const input of [first, repeat].filter(Boolean)) {
      input.addEventListener("keydown", event => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (repeat && input === first) repeat.focus();
        else void run();
      });
    }
    first.focus();
  }

  close() {
    if (!this.committing || this.plugin.disposed) super.close();
  }

  onClose() {
    this.closed = true;
    this.secretDocument?.removeEventListener("visibilitychange", this.hidePrompt);
    for (const input of this.contentEl.querySelectorAll("input")) input.value = "";
    this.contentEl.empty();
    this.target = null;
    if (this.plugin.secretModal === this) this.plugin.secretModal = null;
  }
}

class NotePicker extends FuzzySuggestModal {
  constructor(plugin, source, onPick) {
    super(plugin.app);
    this.notes = plugin.app.vault.getMarkdownFiles().filter(file => file.path !== source);
    this.onPick = onPick;
    this.setPlaceholder("Search notes by name or folder…");
  }
  getItems() { return this.notes; }
  getItemText(file) { return file.path; }
  onChooseItem(file) { this.onPick(file); }
}

class CaptureFolderPicker extends FuzzySuggestModal {
  constructor(app, onPick) {
    super(app);
    this.root = app.vault.getRoot();
    const folders = app.vault.getAllLoadedFiles().filter(entry =>
      entry instanceof TFolder && entry !== this.root && !entry.path.split("/").some(part => part.startsWith(".")));
    this.folders = [this.root, ...folders.sort((a, b) => alphabetical.compare(a.path, b.path))];
    this.onPick = onPick;
    this.setPlaceholder("Search destination folders…");
  }
  getItems() { return this.folders; }
  getItemText(folder) { return folder === this.root ? "Vault root" : folder.path; }
  onChooseItem(folder) { this.onPick(folder === this.root ? "" : folder.path); }
}

class IconPicker extends FuzzySuggestModal {
  constructor(app, onPick, allowEmoji = false) {
    super(app);
    this.icons = getIconIds().sort(alphabetical.compare);
    this.onPick = onPick;
    this.allowEmoji = allowEmoji;
    this.setPlaceholder(allowEmoji ? "Search icons or paste an emoji…" : "Search icons…");
  }
  getItems() { return this.icons; }
  getItemText(icon) { return icon; }
  getSuggestions(query) {
    const emoji = query.trim();
    if (this.allowEmoji && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(emoji)) {
      return [{ item: emoji, match: { score: 0, matches: [] } }];
    }
    return super.getSuggestions(query);
  }
  renderSuggestion(match, element) {
    const row = element.createDiv("portable-home-icon-option");
    const svg = getIcon(match.item);
    if (svg) row.appendChild(svg);
    else row.createSpan({ text: match.item });
    row.createSpan({ text: svg ? match.item.replace(/^lucide-/, "") : "Use emoji" });
  }
  onChooseItem(icon) { this.onPick(icon); }
}

class ColorPicker extends FuzzySuggestModal {
  constructor(app, onPick) {
    super(app);
    this.onPick = onPick;
    this.setPlaceholder("Choose a color…");
  }
  getItems() { return [...colors.keys()]; }
  getItemText(color) { return colors.get(color); }
  renderSuggestion(match, element) {
    const row = element.createDiv("portable-home-icon-option");
    const swatch = row.createSpan({ cls: "portable-home-color-swatch", attr: { "aria-hidden": "true" } });
    applyColor(swatch, match.item);
    row.createSpan({ text: this.getItemText(match.item) });
  }
  onChooseItem(color) { this.onPick(color); }
}

function settingsSection(container, id, label, icon, open) {
  const row = container.createDiv("portable-home-settings-row");
  const panel = row.createEl("details", {
    cls: "portable-home-settings-section", attr: { "data-section": id, name: container.dataset.accordionGroup }
  });
  panel.open = open;
  const summary = panel.createEl("summary", { cls: "portable-home-section-title" });
  const glyph = summary.createSpan({
    cls: "portable-home-section-icon", attr: { "aria-hidden": "true" }
  });
  setIcon(glyph, icon);
  summary.createSpan({ text: label, cls: "portable-home-settings-label" });
  const chevron = summary.createSpan({
    cls: "portable-home-section-chevron", attr: { "aria-hidden": "true" }
  });
  setIcon(chevron, "chevron-right");
  return panel;
}

class HomeSettings extends Modal {
  constructor(plugin, source) {
    super(plugin.app);
    this.plugin = plugin;
    this.source = source;
    this.originalSettings = plugin.settings;
    this.draft = readSettings(this.originalSettings);
    this.updateShortcutCount();
  }

  updateShortcutCount() {
    const lastUsed = this.draft.shortcuts.reduce((last, shortcut, index) => shortcut.path ? index + 1 : last, 0);
    this.visibleShortcuts = Math.max(INITIAL_SHORTCUTS, lastUsed);
  }

  onOpen() {
    this.setTitle("Home settings");
    this.modalEl.addClass("portable-home-settings");
    this.contentEl.dataset.accordionGroup = `portable-home-settings-${++settingsModalCount}`;
    this.draw();
  }

  draw() {
    const scrollTop = this.contentEl.scrollTop;
    const open = this.contentEl.querySelector(".portable-home-settings-section[open]")?.dataset.section;
    this.contentEl.empty();
    this.contentEl.createDiv({
      cls: "portable-home-settings-version",
      text: `${this.plugin.manifest.name} · v${this.plugin.manifest.version}`
    });
    new Setting(this.contentEl).setName("Home title").addText(input => {
      input.inputEl.setAttribute("aria-label", "Home title");
      input.setPlaceholder(DEFAULT_TITLE).setValue(this.draft.title)
        .onChange(title => { this.draft.title = title; });
    });
    new Setting(this.contentEl).setName("Open on startup")
      .setDesc("Open Quiet Home when Obsidian starts.")
      .addToggle(toggle => toggle
        .setTooltip("Open Quiet Home on startup")
        .setValue(this.draft.openOnStartup)
        .onChange(enabled => {
          this.draft.openOnStartup = enabled;
          if (enabled && [...this.plugin.blocks].some(block => block.source === this.source)) {
            this.draft.startupPath = this.source;
          }
        }));
    new Setting(this.contentEl).setName("New note folder")
      .setDesc(this.draft.captureFolder || "Vault root")
      .addExtraButton(button => {
        button.setIcon("folder-open").setTooltip("Choose the new note folder").onClick(() => {
          new CaptureFolderPicker(this.app, path => {
            this.draft.captureFolder = path;
            this.draw();
          }).open();
        });
        button.extraSettingsEl.setAttribute("aria-label", "Choose the new note folder");
      });
    this.draft.sectionOrder.forEach((id, index) => {
      const { label, icon } = homeSections.get(id);
      const panel = settingsSection(this.contentEl, id, label, icon, open === id);
      this.addSectionMoveButtons(panel.parentElement, index, label);
      switch (id) {
        case "quick-access":
          this.drawShortcuts(panel);
          break;
        case "next-actions":
          this.drawPriorities(panel);
          break;
        case "recent-notes":
          new Setting(panel).setName("Show on Home").addToggle(toggle => toggle
            .setTooltip("Show Recent Notes on Home")
            .setValue(this.draft.recentNotesEnabled)
            .onChange(enabled => { this.draft.recentNotesEnabled = enabled; }));
          break;
        case "folders":
          this.drawFolders(this.visibleOptions(panel, "Folders", "foldersEnabled"));
          break;
      }
    });
    const footer = this.contentEl.createDiv("portable-home-settings-footer");
    footer.createSpan({
      cls: "portable-home-settings-credit",
      text: `By ${this.plugin.manifest.author}`
    });
    const actions = footer.createDiv("portable-home-footer-actions");
    const cancel = actions.createEl("button", { text: "Cancel", attr: { type: "button" } });
    cancel.addEventListener("click", () => this.close());
    const save = actions.createEl("button", { text: "Save", cls: "mod-cta", attr: { type: "button" } });
    save.addEventListener("click", () => this.save(save));
    this.contentEl.scrollTop = scrollTop;
  }

  async save(button) {
    button.disabled = true;
    try {
      const saved = await this.plugin.saveDraft(this.originalSettings, this.draft, review => {
        if (this.modalEl.isConnected) this.reviewChanges(review);
      });
      if (saved) this.close();
    } finally {
      button.disabled = false;
    }
  }

  reviewChanges({ base, mine, incoming, conflicts }) {
    this.contentEl.empty();
    this.contentEl.createEl("p", {
      text: "These settings changed in both copies. Choose a version for each. All other edits will be kept."
    });
    const choices = conflicts.map(() => "");
    const rows = this.contentEl.createDiv("portable-home-review");
    const actions = this.contentEl.createDiv("portable-home-footer-actions");
    const back = actions.createEl("button", { text: "Back" });
    const save = actions.createEl("button", { text: "Save", cls: "mod-cta" });
    save.disabled = true;
    conflicts.forEach(({ label, local, remote }, index) => {
      const setting = new Setting(rows).setName(label);
      setting.descEl.createDiv({ text: "Mine · " + describeChange(local) });
      setting.descEl.createDiv({ text: "Incoming · " + describeChange(remote) });
      setting.addDropdown(menu => {
        menu.addOptions({ "": "Choose…", mine: "Mine", incoming: "Incoming" }).onChange(choice => {
          choices[index] = choice;
          save.disabled = choices.includes("");
        });
      });
    });
    back.addEventListener("click", () => this.draw());
    save.addEventListener("click", () => {
      this.originalSettings = incoming;
      this.draft = mergeSettings(base, mine, incoming, choices).settings;
      this.updateShortcutCount();
      this.draw();
      // Recheck the file in case a third edit arrived during review.
      void this.save(this.contentEl.querySelector(".portable-home-footer-actions .mod-cta"));
    });
    this.contentEl.scrollTop = 0;
  }

  addSectionMoveButtons(row, index, label) {
    const order = this.draft.sectionOrder;
    const controls = row.createDiv("portable-home-section-order");
    for (const [direction, offset] of [["up", -1], ["down", 1]]) {
      const destination = index + offset;
      const tooltip = `Move ${label} ${direction}`;
      const button = controls.createEl("button", {
        cls: "clickable-icon", attr: {
          type: "button", "data-section-move": direction, "aria-label": tooltip, title: tooltip
        }
      });
      setIcon(button, `arrow-${direction}`);
      button.disabled = destination < 0 || destination >= order.length;
      button.addEventListener("click", () => {
        [order[index], order[destination]] = [order[destination], order[index]];
        this.draw();
        const movedRow = this.contentEl.querySelectorAll(".portable-home-settings-row")[destination];
        const sameDirection = movedRow?.querySelector(`[data-section-move="${direction}"]:enabled`);
        (sameDirection ?? movedRow?.querySelector("[data-section-move]:enabled"))?.focus();
      });
    }
  }

  drawShortcuts(quickAccess) {
    const shortcuts = this.visibleOptions(quickAccess, "Quick Access", "quickAccessEnabled");
    const entries = this.draft.shortcuts.slice(0, this.visibleShortcuts);
    const order = entries.flatMap((entry, index) =>
      this.plugin.note(entry.path) && entry.path !== this.source ? [index] : []);
    entries.forEach((shortcut, index) => {
      const title = `Shortcut ${index + 1}`;
      const card = shortcuts.createDiv({
        cls: "portable-home-shortcut-card", attr: { role: "group", "aria-label": title }
      });
      const note = this.noteSetting(card, title, shortcut);
      const position = order.indexOf(index);
      if (position !== -1 && order.length > 1) {
        this.addMoveButton(note, index, order[position - 1], "up");
        this.addMoveButton(note, index, order[position + 1], "down");
      }
      const options = new Setting(card).setName("Appearance");
      this.addIconButton(options, title, shortcut.icon, icon => { shortcut.icon = icon; }, true);
      if (shortcut.icon) options.addExtraButton(button => button.setIcon("x")
        .setTooltip(`Remove icon from ${title}`).onClick(() => {
          shortcut.icon = "";
          this.draw();
        }));
      this.addColorButton(options, title, shortcut.color, color => { shortcut.color = color; });
      options.addText(input => input.setPlaceholder("Default: note title").setValue(shortcut.label)
        .onChange(value => { shortcut.label = value; }));
      if (shortcut.path) {
        new Setting(card).setName("Pin with preview").addToggle(toggle => toggle
          .setTooltip(`Show a preview card for ${shortcut.label || shortcut.path}`)
          .setValue(shortcut.preview)
          .onChange(enabled => { shortcut.preview = enabled; }));
      }
    });
    if (this.visibleShortcuts < SHORTCUT_LIMIT) {
      new Setting(shortcuts).setClass("portable-home-add-shortcut")
        .addButton(button => button.setButtonText("+ Add shortcut").onClick(() => {
          const next = this.draft.shortcuts[this.visibleShortcuts];
          this.visibleShortcuts += 1;
          this.draw();
          this.chooseNote(next);
        }));
    }
  }

  addMoveButton(setting, index, destination, direction) {
    const label = `Move Shortcut ${index + 1} ${direction}`;
    setting.addExtraButton(button => {
      button.extraSettingsEl.dataset.shortcutMove = direction;
      button.extraSettingsEl.setAttribute("aria-label", label);
      button.setIcon(`arrow-${direction}`).setTooltip(label)
        .setDisabled(destination === undefined)
        .onClick(() => {
          const shortcuts = this.draft.shortcuts;
          [shortcuts[index], shortcuts[destination]] = [shortcuts[destination], shortcuts[index]];
          this.draw();
          const card = this.contentEl.querySelectorAll(".portable-home-shortcut-card")[destination];
          const sameDirection = card?.querySelector(`[data-shortcut-move="${direction}"]:not(.is-disabled)`);
          const availableDirection = card?.querySelector("[data-shortcut-move]:not(.is-disabled)");
          (sameDirection ?? availableDirection)?.focus();
        });
    });
  }

  addIconButton(setting, label, icon, onPick, allowEmoji = false) {
    const tooltip = `Choose icon for ${label}`;
    setting.addExtraButton(button => {
      button.setTooltip(tooltip).onClick(() => {
        new IconPicker(this.app, picked => {
          onPick(picked);
          this.draw();
        }, allowEmoji).open();
      });
      const element = button.extraSettingsEl;
      element.addClass("portable-home-icon-picker");
      element.setAttribute("aria-label", tooltip);
      if (icon && allowEmoji && !getIcon(icon)) element.setText(icon);
      else button.setIcon(icon || "shapes");
    });
  }

  addColorButton(setting, label, color, onPick) {
    const tooltip = `Color for ${label} · ${colors.get(color) ?? "Automatic"}`;
    setting.addExtraButton(button => {
      button.setIcon("palette").setTooltip(tooltip).onClick(() => {
        new ColorPicker(this.app, picked => {
          onPick(picked);
          this.draw();
        }).open();
      });
      button.extraSettingsEl.addClass("portable-home-color-picker");
      button.extraSettingsEl.setAttribute("aria-label", tooltip);
      applyColor(button.extraSettingsEl, color);
    });
  }

  visibleOptions(panel, name, key) {
    const visibility = new Setting(panel).setName("Show on Home");
    const options = panel.createDiv();
    options.hidden = !this.draft[key];
    visibility.addToggle(toggle => toggle
      .setTooltip(`Show ${name} on Home`)
      .setValue(this.draft[key])
      .onChange(enabled => {
        this.draft[key] = enabled;
        options.hidden = !enabled;
      }));
    return options;
  }

  drawFolders(panel) {
    panel.createEl("p", { text: "Choose which folders appear in the Home index." });
    const folders = this.plugin.mainFolders();
    for (const folder of folders) {
      const current = this.draft.folderIcons.find(entry => entry.path === folder.path);
      const excluded = this.draft.excludedFolders.includes(folder.path);
      const iconLabel = current ? current.icon.replace(/^lucide-/, "") : "Automatic icon";
      const setting = new Setting(panel).setName(folder.name)
        .setDesc(excluded ? `Hidden from Home · ${iconLabel}` : iconLabel);
      setting.addToggle(toggle => toggle
        .setTooltip(`Show ${folder.name} in the Home index`)
        .setValue(!excluded)
        .onChange(show => {
          if (show) this.draft.excludedFolders = this.draft.excludedFolders.filter(path => path !== folder.path);
          else this.draft.excludedFolders.push(folder.path);
          setting.setDesc(show ? iconLabel : `Hidden from Home · ${iconLabel}`);
        }));
      this.addIconButton(setting, folder.name, current?.icon, icon => {
        if (current) current.icon = icon;
        else this.draft.folderIcons.push({ path: folder.path, icon });
      });
      if (current) {
        setting.addExtraButton(button => {
          const tooltip = `Restore default icon for ${folder.name}`;
          button.setIcon("rotate-ccw").setTooltip(tooltip).onClick(() => {
            this.draft.folderIcons = this.draft.folderIcons.filter(entry => entry !== current);
            this.draw();
          });
          button.extraSettingsEl.setAttribute("aria-label", tooltip);
        });
      }
      const currentColor = this.draft.folderColors.find(entry => entry.path === folder.path);
      this.addColorButton(setting, folder.name, currentColor?.color, color => {
        this.draft.folderColors = this.draft.folderColors.filter(entry => entry.path !== folder.path);
        if (color) this.draft.folderColors.push({ path: folder.path, color });
      });
    }
    if (!folders.length) panel.createEl("p", { text: "Create a top-level folder to configure it here." });
  }

  drawPriorities(panel) {
    const source = this.draft.priorities;
    const visibility = new Setting(panel).setName("Show on Home");
    const options = panel.createDiv();
    options.hidden = !source.enabled;
    visibility.addToggle(toggle => toggle
      .setTooltip("Show Next Actions on Home")
      .setValue(source.enabled)
      .onChange(enabled => {
        source.enabled = enabled;
        options.hidden = !enabled;
      }));

    this.noteSetting(options, "Priority checklist (optional)", source);
    const file = this.plugin.note(source.path);
    const headings = [...new Set((file ? this.app.metadataCache.getFileCache(file)?.headings ?? [] : [])
      .map(entry => entry.heading).filter(Boolean))];
    new Setting(options).setName("Heading").setClass("portable-home-heading-setting")
      .setDesc(file ? "Choose a section or use the whole note." : "Choose a checklist first.")
      .addDropdown(dropdown => {
        dropdown.addOption("", "Whole note");
        if (source.heading && !headings.includes(source.heading)) {
          dropdown.addOption(source.heading, `${source.heading} (missing)`);
        }
        for (const heading of headings) dropdown.addOption(heading, heading);
        dropdown.selectEl.setAttribute("aria-label", "Checklist heading");
        dropdown.setValue(source.heading).setDisabled(!headings.length && !source.heading)
          .onChange(heading => { source.heading = heading; });
      });
  }

  chooseNote(target) {
    new NotePicker(this.plugin, this.source, file => this.setNote(target, file.path)).open();
  }

  setNote(target, path) {
    if (target === this.draft.priorities && target.path !== path) target.heading = "";
    if ("preview" in target && target.path !== path) target.preview = false;
    target.path = path;
    this.draw();
  }

  noteSetting(container, label, target) {
    const setting = new Setting(container).setName(label)
      .setDesc(target.path || "Choose a note");
    setting.addExtraButton(button => {
      const tooltip = `Choose note for ${label}`;
      button.setIcon("file-search").setTooltip(tooltip).onClick(() => this.chooseNote(target));
      button.extraSettingsEl.setAttribute("aria-label", tooltip);
    });
    if (target.path) setting.addExtraButton(button => {
      const tooltip = `Clear note for ${label}`;
      button.setIcon("unlink").setTooltip(tooltip).onClick(() => this.setNote(target, ""));
      button.extraSettingsEl.setAttribute("aria-label", tooltip);
    });
    return setting;
  }
}

module.exports = class PortableHome extends Plugin {
  async onload() {
    const { workspace } = this.app;
    const startingUp = !workspace.layoutReady;
    this.blocks = new Set();
    this.privacyEnabled = false;
    this.capturing = false;
    const dir = this.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.manifest.id}`;
    this.settingsPath = dir + "/data.json";
    this.settings = readSettings();
    this.settingsWrite = Promise.resolve();
    this.hasSettingsFile = false;
    this.register(() => {
      this.disposed = true;
      this.secretModal?.close();
    });
    await this.reloadSettings();
    this.unlocked = new UnlockedNotes(this);
    this.watchSettingsWindows(workspace);
    this.registerMarkdownCodeBlockProcessor(BLOCK, (_source, element, context) => {
      context.addChild(new HomeBlock(this, element, context.sourcePath));
    });
    this.registerMarkdownCodeBlockProcessor(SECRET_BLOCK, (_source, element, context) => {
      const card = element.createDiv("quiet-secret-locked");
      setIcon(card.createSpan(), "lock");
      card.createSpan({ text: "Encrypted note" });
      card.createEl("button", { text: "Unlock" }).addEventListener("click", () => {
        void this.openSecret(this.note(context.sourcePath), "unlock");
      });
    });
    this.addCommand({ id: "secret-note", name: "Choose a note to lock or unlock", callback: () => this.chooseSecret() });
    this.addCommand({
      id: "toggle-current-lock", name: "Lock or unlock current note",
      checkCallback: checking => {
        const file = workspace.getActiveFile();
        if (!file || file.extension !== "md") return false;
        if (!checking) void this.openSecret(file);
        return true;
      }
    });
    this.registerEvent(workspace.on("file-menu", (menu, file) => {
      if (!(file instanceof TFile) || file.extension !== "md") return;
      menu.addItem(item => item.setIcon("lock").setTitle("Lock or unlock note")
        .onClick(() => void this.openSecret(file)));
    }));

    this.addCommand({ id: "configure", name: "Configure Home", callback: () => this.configure() });
    if (startingUp && this.settings.openOnStartup) {
      workspace.onLayoutReady(() => { void this.openStartupHome(); });
    }
    const refresh = (file, oldPath) => {
      const configured = [...this.settings.shortcuts, this.settings.priorities]
        .some(entry => entry.path === file.path || entry.path.startsWith(`${file.path}/`));
      if (configured) {
        for (const block of this.blocks) block.reset();
        return;
      }
      for (const block of this.blocks) block.queueFolderUpdate(file.path, oldPath);
    };
    this.registerEvent(this.app.vault.on("create", refresh));
    this.registerEvent(this.app.vault.on("delete", refresh));
    this.registerEvent(this.app.metadataCache.on("changed", file => {
      this.refreshPreviews(file);
      if (file.path === this.settings.priorities.path) {
        for (const block of this.blocks) block.renderPriorities();
      }
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      const newPath = file.path;
      for (const block of this.blocks) {
        if (block.openFolders.delete(oldPath)) block.openFolders.add(newPath);
        if (block.source === oldPath) block.source = newPath;
      }
      void this.writeSettings(current => settingsAfterRename(current, oldPath, newPath))
        .then(saved => { if (!saved) refresh(file, oldPath); });
    }));
  }

  refreshPreviews(file) {
    for (const block of this.blocks) {
      for (const card of block.previews) {
        if (card.file === file) void block.refreshPreview(card);
      }
    }
  }

  watchSettingsWindows(workspace) {
    const watchers = new Map();
    const watch = ({ win, doc }) => {
      if (watchers.has(win)) return;
      const listener = this.addChild(new Component());
      watchers.set(win, listener);
      const resume = () => {
        if (!doc.hidden) void this.reloadSettings();
      };
      listener.registerDomEvent(win, "focus", resume);
      listener.registerDomEvent(doc, "visibilitychange", resume);
    };
    this.registerEvent(workspace.on("window-open", watch));
    this.registerEvent(workspace.on("window-close", (_, win) => {
      const listener = watchers.get(win);
      if (listener) this.removeChild(listener);
      watchers.delete(win);
    }));
    workspace.onLayoutReady(() => {
      if (this.disposed) return;
      watch(workspace.rootSplit);
      workspace.iterateAllLeaves(leaf => { watch(leaf.getContainer()); });
    });
  }

  async openStartupHome() {
    const { vault, workspace } = this.app;
    const file = this.note(this.settings.startupPath || "Home.md");
    try {
      if (!file || !/^[ \t]*(?:`{3,}|~{3,})[ \t]*quiet-home(?:[ \t\r\n]|$)/m.test(await vault.cachedRead(file))) {
        new Notice("Open the Quiet Home note and select Open on startup again to set its location.");
        return;
      }

      const existing = workspace.getLeavesOfType("markdown")
        .find(leaf => leaf.getViewState().state?.file === file.path);
      const leaf = existing ?? workspace.getLeaf("tab");
      await leaf.openFile(file, { active: true, state: { mode: "preview" } });
      await workspace.revealLeaf(leaf);
    } catch (error) {
      new Notice("Quiet Home could not open on startup.");
      console.warn("Quiet Home could not open on startup.", error);
    }
  }

  chooseSecret(source) {
    const picker = new NotePicker(this, source, file => void this.openSecret(file));
    picker.setPlaceholder("Choose a note to lock or unlock…");
    picker.open();
  }

  async openSecret(file, intent = "toggle") {
    if (this.secretModal || this.selectingSecret || this.disposed) return;
    if (!window.crypto?.subtle) {
      new Notice("Web Crypto is unavailable on this device.");
      return;
    }
    if (!(file instanceof TFile) || file.extension !== "md") {
      new Notice("Select an existing Markdown note.");
      return;
    }
    if (file.stat.size > SECRET_LIMIT * 2) {
      new Notice("Secret notes support up to 4 MiB of Markdown.");
      return;
    }
    this.selectingSecret = true;
    try {
      const path = file.path;
      const views = noteViews(this.app, file);
      const editors = views.filter(view => view.getMode() === "source");
      let snapshot = await this.app.vault.read(file);
      if (this.disposed || path !== file.path || this.note(path) !== file) return;
      // Flush pending native typing before locking, never a changed encrypted block.
      if (editors.length && !editorsMatch(this.app, file, snapshot)) {
        const typed = editors[0].editor.getValue();
        if (intent === "unlock" || hasEnvelope(snapshot) || hasEnvelope(typed) ||
            editors.some(view => view.file !== file || view.editor.getValue() !== typed)) {
          new Notice("The open note and the file differ. Check the latest version and try again.");
          return;
        }
        await editors[0].save();
        snapshot = await this.app.vault.read(file);
        if (normalizedLines(snapshot) !== typed || !editorsMatch(this.app, file, snapshot)) {
          new Notice("The note is still changing. Wait for it to save and try again.");
          return;
        }
      }
      if (this.disposed || path !== file.path || this.note(path) !== file) return;
      let sealed = null;
      if (hasEnvelope(snapshot)) {
        try {
          sealed = readSecret(snapshot);
        } catch {
          new Notice("Unsupported or damaged secret note. The file was left unchanged.");
          return;
        }
        this.unlocked.forget(file);
        if (intent === "lock") {
          new Notice("This note is already locked.");
          return;
        }
      } else if (intent === "unlock") {
        new Notice("The encrypted note changed. Check the latest version.");
        return;
      } else if (!this.unlocked.entries.has(file) && hasDashboard(snapshot)) {
        new Notice("Choose a note other than a Quiet Home dashboard.");
        return;
      } else if (new Blob([snapshot]).size > SECRET_LIMIT) {
        new Notice("The note exceeds 4 MiB and is still readable. Shorten it before locking.");
        return;
      }
      const target = { file, path, snapshot, sealed };
      const session = this.unlocked.entries.get(file);
      if (!sealed && session) {
        const encrypted = await sealWithKey(snapshot, session.key, session.salt);
        if (!this.disposed) await this.commitSecret(target, encrypted);
        return;
      }
      this.secretModal = new SecretNoteModal(this, target);
      this.secretModal.open();
    } catch {
      this.secretModal?.close();
      new Notice("Could not lock or unlock this note. Check the file and try again.");
    } finally {
      this.selectingSecret = false;
    }
  }

  async commitSecret({ file, path, snapshot, sealed }, value, key) {
    const { vault, workspace } = this.app;
    let reason = "The write failed. Check the note before trying again.";
    try {
      await vault.process(file, current => {
        if (this.disposed || this.note(path) !== file || path !== file.path ||
            current !== snapshot || !editorsMatch(this.app, file, snapshot)) {
          reason = "The note changed. Check the latest version and try again.";
          throw new Error(reason);
        }
        return value;
      });
    } catch {
      if (!this.disposed) new Notice(reason);
      return;
    }

    if (this.disposed) return;
    try {
      if (sealed) {
        this.unlocked.remember(file, key, sealed.salt);
        new Notice("Unlocked. This file stays readable until you choose Lock.");
      } else {
        this.unlocked.forget(file);
        new Notice("Note locked.");
      }
      this.refreshPreviews(file);
      const views = noteViews(this.app, file);
      const recent = workspace.getMostRecentLeaf();
      const destination = views.find(view => view.leaf === recent)?.leaf ?? views[0]?.leaf;
      const leaves = sealed ? [destination ?? workspace.getLeaf(false)] : views.map(view => view.leaf);
      // Use the ordinary Markdown view and discard the old editor undo history.
      for (const leaf of leaves) {
        if (this.disposed || file.path !== path) return;
        const view = leaf.view;
        if (view instanceof MarkdownView && view.file === file) {
          if (view.getMode() === "source" &&
              ![normalizedLines(snapshot), normalizedLines(value)].includes(view.editor.getValue())) {
            new Notice("This tab changed during the operation. Check the note before continuing.");
            continue;
          }
          view.setViewData(value, true);
        } else if (!sealed) {
          continue;
        }
        const state = { file: path, mode: sealed ? "source" : "preview", source: false };
        await leaf.setViewState({ type: "markdown", state, active: !!sealed });
        if (sealed) {
          await workspace.revealLeaf(leaf);
          if (leaf.view.file === file) leaf.view.editor?.focus();
        }
      }
      this.unlocked.updateButtons();
    } catch {
      new Notice(sealed ? "File unlocked. Reopen the note to edit it." : "File locked. Reopen the note to refresh this tab.");
    }
  }

  togglePrivacy() {
    this.privacyEnabled = !this.privacyEnabled;
    for (const block of this.blocks) block.updatePrivacy();
  }

  async captureNote(leaf) {
    if (this.capturing) return;
    this.capturing = true;
    try {
      const { vault, workspace } = this.app;
      const folderPath = this.settings.captureFolder;
      const folder = folderPath ? vault.getAbstractFileByPath(folderPath) : vault.getRoot();
      if (!(folder instanceof TFolder)) {
        new Notice("Choose an existing folder for new notes in Home settings.");
        return;
      }

      const prefix = folderPath ? `${folder.path}/` : "";
      let note;
      for (let index = 1; !note; index += 1) {
        const name = index === 1 ? "Untitled" : `Untitled ${index}`;
        const path = `${prefix}${name}.md`;
        if (vault.getAbstractFileByPath(path)) continue;
        try {
          note = await vault.create(path, "");
        } catch (error) {
          if (!vault.getAbstractFileByPath(path)) throw error;
        }
      }

      const target = leaf ?? workspace.getLeaf(false);
      await target.openFile(note, { active: true, state: { mode: "source", source: false } });
      target.view.editor?.focus();
    } catch (error) {
      new Notice("Could not create or open the new note.");
      console.warn("Quiet Home could not capture a note.", error);
    } finally {
      this.capturing = false;
    }
  }

  note(path) {
    const file = path && this.app.vault.getAbstractFileByPath(path);
    return file instanceof TFile && file.extension === "md" ? file : null;
  }

  mainFolders() {
    return this.app.vault.getRoot().children
      .filter(entry => entry instanceof TFolder && !entry.name.startsWith("."))
      .sort((a, b) => folderRank(a) - folderRank(b) || alphabetical.compare(a.name, b.name));
  }

  configure(source = this.app.workspace.getActiveFile()?.path) {
    new HomeSettings(this, source).open();
  }

  onExternalSettingsChange() {
    void this.reloadSettings();
  }

  applySettings(settings) {
    if (this.disposed || sameValue(settings, this.settings)) return;
    this.settings = settings;
    for (const block of this.blocks) block.reset();
  }

  // Reads, modal saves and rename updates share a queue. An older asynchronous
  // read cannot replace the result of a newer save.
  queueSettings(operation, isSave = false) {
    this.settingsWrite = this.settingsWrite.then(async () => {
      if (this.disposed) return false;
      const result = await operation(this.app.vault.adapter);
      this.settingsError = false;
      return result;
    }).catch(error => {
      if (!this.disposed && (!this.settingsError || isSave)) {
        new Notice("Quiet Home could not update settings. Check the plugin’s data.json and try again.");
      }
      this.settingsError = true;
      console.warn("Quiet Home could not update settings.", error);
      return false;
    });
    return this.settingsWrite;
  }

  reloadSettings() {
    if (this.pendingRead) return this.pendingRead;
    this.pendingRead = this.queueSettings(async adapter => {
      this.pendingRead = null;
      if (!await adapter.exists(this.settingsPath)) return false;
      this.hasSettingsFile = true;
      const data = parseSettings(await adapter.read(this.settingsPath));
      this.applySettings(readSettings(data));
      return true;
    });
    return this.pendingRead;
  }

  async saveDraft(base, draft, onConflict) {
    const mine = readSettings(draft);
    let review;
    const saved = await this.writeSettings(incoming => {
      const { settings, conflicts } = mergeSettings(base, mine, incoming);
      if (!conflicts.length) return settings;
      review = { base, mine, incoming, conflicts };
      return null;
    });
    if (review) onConflict(review);
    return saved;
  }

  writeSettings(update) {
    return this.queueSettings(async adapter => {
      let next;
      if (!await adapter.exists(this.settingsPath)) {
        // A missing file during synchronization is not a new installation.
        if (this.hasSettingsFile) throw new Error("Settings file temporarily missing.");
        next = update(this.settings);
        if (!next) return false;
        await this.saveData(next);
      } else {
        this.hasSettingsFile = true;
        const skipWrite = new Error("No write needed.");
        let current;
        try {
          // Merge against the exact copy being updated, even before a sync
          // notification arrives. Abort unchanged writes to avoid sync loops.
          await adapter.process(this.settingsPath, text => {
            const data = parseSettings(text);
            current = readSettings(data);
            next = update(current);
            if (!next || sameValue(current, next)) throw skipWrite;
            return JSON.stringify({ ...data, ...next }, null, 2);
          });
        } catch (error) {
          if (error !== skipWrite) throw error;
          this.applySettings(current);
          return !!next;
        }
      }
      this.hasSettingsFile = true;
      this.applySettings(next);
      return true;
    }, true);
  }
};

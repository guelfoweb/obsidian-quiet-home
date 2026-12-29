const {
  Component, FuzzySuggestModal, MarkdownRenderChild, MarkdownRenderer,
  MarkdownView, Menu, Modal, Notice, Platform, Plugin, Scope, Setting, TFile, TFolder, ToggleComponent,
  getFrontMatterInfo, getIcon, getIconIds, setIcon
} = require("obsidian");

const BLOCK = "quiet-home";
const DEFAULT_TITLE = "Quiet Home";
const COLLAPSED_SHORTCUT_COUNT = 6;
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
    shortcuts: (Array.isArray(saved?.shortcuts) ? saved.shortcuts : []).map(shortcut => {
      return {
        path: asText(shortcut?.path),
        icon: asText(shortcut?.icon).trim(),
        label: asText(shortcut?.label).trim(),
        color: colors.has(shortcut?.color) ? shortcut.color : "",
        preview: !!asText(shortcut?.path) && shortcut.preview === true
      };
    }).filter(shortcut => shortcut.path),
    compactShortcuts: saved?.compactShortcuts === true,
    quickAccessEnabled: saved?.quickAccessEnabled !== false,
    priorities: {
      path: asText(priorities?.path),
      heading: priorities?.headingEnabled === false ? "" : asText(priorities?.heading),
      enabled: priorities?.enabled !== false,
      autoComplete: priorities?.autoComplete === true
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
  const checkFields = (value, schema, label) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid " + label);
    for (const [key, type] of Object.entries(schema)) {
      if (key in value && typeof value[key] !== type) throw new Error("Invalid " + label + " field: " + key);
    }
  };
  if ("priorities" in data) checkFields(data.priorities, {
    path: "string", heading: "string", enabled: "boolean", headingEnabled: "boolean", autoComplete: "boolean"
  }, "checklist");
  for (const [key, schema] of [
    ["shortcuts", { path: "string", label: "string", icon: "string", color: "string", preview: "boolean" }],
    ["folderIcons", { path: "string", icon: "string" }],
    ["folderColors", { path: "string", color: "string" }]
  ]) {
    for (const item of data[key] || []) checkFields(item, schema, key);
  }
  for (const key of ["sectionOrder", "excludedFolders"]) {
    if ((data[key] || []).some(item => typeof item !== "string")) throw new Error("Invalid " + key);
  }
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
    quickAccessEnabled: "Show Quick Access", compactShortcuts: "Show more control", recentNotesEnabled: "Show Recent Notes",
    foldersEnabled: "Show Folders"
  })) {
    result[key] = pick(label, base[key], mine[key], incoming[key]);
  }
  const startup = sources.map(({ openOnStartup, startupPath }) => ({ openOnStartup, startupPath }));
  Object.assign(result, pick("Open on startup", ...startup));
  const checklist = sources.map(({ priorities: { path, heading } }) => ({ path, heading }));
  result.priorities = {
    ...pick("Next Actions checklist", ...checklist),
    enabled: pick("Show Next Actions", ...sources.map(s => s.priorities.enabled)),
    autoComplete: pick("Move completed tasks", ...sources.map(s => s.priorities.autoComplete))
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
  if (paths.some(order => new Set(order).size !== order.length)) {
    return pick("Quick Access shortcuts", ...lists);
  }
  const maps = lists.map(list => new Map(list.map(item => [item.path, item])));
  // A deletion on one device and an edit to that same shortcut on another
  // require explicit review. Keep the existing whole-list conflict behavior.
  for (const [path, original] of maps[0]) {
    const local = maps[1].get(path);
    const remote = maps[2].get(path);
    if ((!local && remote && !sameValue(original, remote)) ||
        (!remote && local && !sameValue(original, local))) {
      return pick("Quick Access shortcuts and order", ...lists);
    }
  }
  const [before, localOrder, remoteOrder] = paths;
  const appended = order => sameValue(order.slice(0, before.length), before);
  const order = appended(localOrder) && appended(remoteOrder)
    ? [...new Set([...before, ...localOrder.slice(before.length), ...remoteOrder.slice(before.length)])]
    : pick("Shortcut order", ...paths);
  return order.map(path => {
    const items = maps.map(map => map.get(path));
    const present = items.filter(Boolean);
    if (present.length < 3) {
      // The selected order already determined membership. Merge concurrent
      // additions of the same note, or keep the surviving configured item.
      if (present.length === 2 && !items[0]) return pick(path, ...items);
      return items[1] || items[2] || items[0];
    }
    const result = { path };
    for (const field of ["label", "icon", "color", "preview"]) {
      result[field] = pick(path + " " + field, ...items.map(item => item[field]));
    }
    return result;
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


// Move only standalone Markdown tasks with an unambiguous heading.
// The origin comment travels with the task across devices.
function moveCompleted(text, cache) {
  if (!cache || hasEnvelope(text) || hasDashboard(text)) return text;
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r?\n/);
  const marker = "> %% quiet-home:auto-complete %%";
  const origin = /\s+%% quiet-home:origin=(\S+) %%\s*$/;
  const task = /^([-+*] \[)([ xX])(\] .+)$/;
  const headers = (cache.headings || []).map(h => h.position.start.line)
    .filter(i => /^#{1,6} +\S/.test(lines[i]));
  const blocks = new Map((cache.listItems || []).filter(item =>
    typeof item.task === "string" && item.position.start.line === item.position.end.line
  ).map(item => [item.position.start.line, item.task]));
  const starts = lines.flatMap((line, i) => line === "> [!success]- Completed" ? [i] : []);
  if (starts.length > 1) return text;
  const start = starts[0] ?? -1;
  if (start < 0 && lines.some(line => /^>\s*\[![^\]]+\][+-]?\s+Completed\s*$/i.test(line))) return text;
  let end = start + 1;
  if (start >= 0) {
    while (end < lines.length && /^>/.test(lines[end])) end++;
    if (!lines.slice(start, end).includes(marker)) return text;
  }
  const remove = new Set(), add = new Map(), completed = [];
  const append = (i, line) => {
    if (!add.has(i)) add.set(i, []);
    add.get(i).push(line);
  };
  for (const [i, indexedTask] of blocks) {
    const line = lines[i];
    if (typeof line !== "string") continue;
    const parsed = task.exec(line.replace(/^> /, ""));
    if (!parsed || parsed[2] !== indexedTask) continue;
    if (i > start && i < end) {
      const match = /^> (.*)$/.exec(line);
      const item = match && task.exec(match[1]);
      const tag = match && origin.exec(match[1]);
      if (!item || item[2] !== " " || !tag || /^>\s{2,}\S/.test(lines[i + 1] || "")) continue;
      let heading;
      try { heading = decodeURIComponent(tag[1]); } catch { continue; }
      const destinations = headers.filter(h => lines[h] === heading && (start < 0 || h < start || h >= end));
      if (destinations.length !== 1) continue;
      // Insert immediately below the original heading.
      append(destinations[0] + 1, match[1].slice(0, tag.index));
      remove.add(i);
      continue;
    }
    const item = task.exec(line);
    if (!item || item[2].toLowerCase() !== "x" || origin.test(line)) continue;
    const h = headers.filter(h => h < i).at(-1);
    if (h === undefined || headers.filter(j => lines[j] === lines[h]).length !== 1) continue;
    // Keep parent tasks and continuations in place.
    if (/^\s+\S/.test(lines[i + 1] || "")) continue;
    completed.push("> " + line + " %% quiet-home:origin=" + encodeURIComponent(lines[h]) + " %%");
    remove.add(i);
  }
  if (!remove.size) return text;
  if (completed.length && start >= 0) append(end, [">", ...completed].join(newline));
  const result = [];
  for (let i = 0; i <= lines.length; i++) {
    if (add.has(i)) result.push(...add.get(i));
    if (i < lines.length && !remove.has(i)) result.push(lines[i]);
  }
  if (completed.length && start < 0) {
    if (result.at(-1) !== "") result.push("");
    result.push("> [!success]- Completed", marker, ">", ...completed, "");
  }
  return result.join(newline);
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
  if (typeof text !== "string" || text.length > SECRET_LIMIT * 2) throw new Error("Invalid secret note size.");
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

function renderShortcut(link, shortcut, file) {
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
    return null;
  }
  heading.createSpan({ cls: "portable-home-preview-title", text: title });
  setIcon(heading.createSpan({ cls: "portable-home-preview-pin", attr: { "aria-hidden": "true" } }), "pin");
  const body = link.createSpan("portable-home-preview-body");
  return { file, link, title, body };
}

async function renderPreview(plugin, card, active) {
  const { file, link, body, title } = card;
  const { app, unlocked } = plugin;
  const request = Symbol();
  card.request = request;
  const clear = () => {
    body.empty();
    card.cover?.remove();
    card.cover = null;
  };
  if (plugin.privacyEnabled) return clear();
  const isCurrent = () => !plugin.disposed && card.request === request && active();
  try {
    const read = !unlocked.isProtected(file) && file.stat.size <= PREVIEW_BYTES;
    const text = read ? await app.vault.cachedRead(file) : null;
    if (!isCurrent()) return;
    clear();
    if (plugin.privacyEnabled) return;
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


function folderType(folder) {
  return folderTypes.get(folder?.name.toLowerCase())
    ?? calloutTypes[(folder?.name.codePointAt(0) ?? 0) % calloutTypes.length];
}

// Reorder just the visible slots of one group. Hidden pins and the other
// group retain their positions, even when the dashboard is collapsed.
function reorderPins(settings, paths, from, to) {
  const members = new Set(paths);
  const items = settings.shortcuts.filter(item => members.has(item.path));
  if (!Number.isInteger(from) || !Number.isInteger(to) || from === to ||
      from < 0 || to < 0 || from >= paths.length || to >= paths.length ||
      !sameValue(items.map(item => item.path), paths)) return null;
  items.splice(to, 0, items.splice(from, 1)[0]);
  let index = 0;
  return { ...settings, shortcuts: settings.shortcuts.map(item =>
    members.has(item.path) ? items[index++] : item) };
}

function enablePinDrag(container, groups, save) {
  const cleanups = [];
  function listen(type, handler, options) {
    container.addEventListener(type, handler, options);
    cleanups.push(() => container.removeEventListener(type, handler, options));
  }
  let drag, suppressClick = false;
  function clear() {
    if (!drag) return;
    container.win.clearTimeout(drag.timer);
    drag.node.classList.remove("qh-moving");
    drag.target?.classList.remove("qh-before", "qh-after");
    drag = null;
  }
  function begin(node, x, y, touch) {
    clear();
    suppressClick = false;
    const group = groups.find(entries => entries.length > 1 && entries.some(e => e.node === node));
    if (!group) return;
    drag = { node, group, x, y, touch, from: group.findIndex(e => e.node === node) };
    if (touch) drag.timer = container.win.setTimeout(() => {
      drag.active = true;
      node.classList.add("qh-moving");
    }, 420);
  }
  function move(x, y, event) {
    if (!drag) return;
    if (!drag.active) {
      if (Math.hypot(x - drag.x, y - drag.y) < 7) return;
      if (drag.touch) return clear();
      drag.active = true;
      drag.node.classList.add("qh-moving");
    }
    if (event.cancelable) event.preventDefault();
    drag.target?.classList.remove("qh-before", "qh-after");
    drag.target = null;
    const rect = drag.node.parentElement.getBoundingClientRect();
    if (x < rect.left - 12 || x > rect.right + 12 || y < rect.top - 12 || y > rect.bottom + 12) return;
    let distance = Infinity;
    drag.group.forEach(({ node }, i) => {
      const r = node.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d < distance) {
        distance = d;
        drag.target = node;
        drag.to = i;
      }
    });
    if (drag.target !== drag.node) drag.target.classList.add(drag.to < drag.from ? "qh-before" : "qh-after");
  }
  function finish(event) {
    if (!drag) return;
    const { active, group, from, to, target } = drag;
    clear();
    if (!active) return;
    if (event.cancelable) event.preventDefault();
    suppressClick = true;
    container.win.setTimeout(() => { suppressClick = false; }, 400);
    if (target && from !== to) save(group.map(entry => entry.path), from, to);
  }
  const item = e => e.target.closest(".portable-home-shortcut");
  listen("pointerdown", e => {
    if (e.pointerType === "touch" || !e.isPrimary || e.button !== 0 || e.ctrlKey || e.metaKey) return;
    const node = item(e);
    if (!node) return;
    begin(node, e.clientX, e.clientY, false);
    if (drag) node.setPointerCapture(e.pointerId);
  });
  listen("dragstart", e => { if (drag) e.preventDefault(); });
  listen("pointermove", e => {
    if (drag && !drag.touch && e.isPrimary) move(e.clientX, e.clientY, e);
  });
  listen("pointerup", e => { if (drag && !drag.touch && e.isPrimary) finish(e); });
  listen("pointercancel", () => { if (drag && !drag.touch) clear(); });
  listen("lostpointercapture", () => { if (drag && !drag.touch) clear(); });
  listen("touchstart", e => {
    if (e.touches.length !== 1) return clear();
    const t = e.touches[0];
    begin(item(e), t.clientX, t.clientY, true);
  }, { passive: true });
  listen("touchmove", e => {
    if (drag?.touch && e.touches.length === 1) move(e.touches[0].clientX, e.touches[0].clientY, e);
  }, { passive: false });
  listen("touchend", e => { if (drag?.touch) finish(e); }, { passive: false });
  listen("touchcancel", clear);
  listen("contextmenu", e => { if (drag?.active) e.preventDefault(); }, true);
  listen("click", e => {
    if (suppressClick && e.detail) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
  listen("keydown", e => {
    if (e.key === "Escape" && drag) {
      suppressClick = true;
      return clear();
    }
    if (!e.altKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const group = groups.find(entries => entries.some(entry => entry.node === item(e)));
    if (!group) return;
    e.preventDefault();
    e.stopPropagation();
    const from = group.findIndex(entry => entry.node === item(e));
    const to = from + (e.key === "ArrowLeft" ? -1 : 1);
    if (to >= 0 && to < group.length) save(group.map(entry => entry.path), from, to);
  });
  return () => {
    clear();
    for (const remove of cleanups) remove();
  };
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
    this.cancelPinDrag?.();
    this.cancelPinDrag = null;
    this.quickContainer = null;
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
    this.cancelPinDrag?.();
    this.cancelPinDrag = null;
    this.quickContainer = null;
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
    let body = "Choose or create a checklist.";
    let heading = "";
    let hasChecklist = false;
    if (file && this.plugin.unlocked?.isProtected(file)) {
      body = "Checklist hidden while the note is unlocked.";
    } else if (file && file.path !== this.source) {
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
      if (!file || file.path === this.source) {
        const content = box.querySelector(".callout-content") || box.createDiv("callout-content");
        const button = content.createEl("button", { text: "Set up checklist", attr: { type: "button" } });
        component.registerDomEvent(button, "click", () => this.plugin.configure(this.source, "next-actions"));
      }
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
    this.cancelPinDrag?.();
    this.quickContainer = container;
    this.previews = [];
    container.empty();
    const settings = this.plugin.settings;
    const available = settings.shortcuts.filter(shortcut => {
      const file = this.plugin.note(shortcut.path);
      return file ? file.path !== this.source : !!this.plugin.pinFolder(shortcut.path);
    });
    const collapsible = settings.compactShortcuts && available.length > COLLAPSED_SHORTCUT_COUNT;
    const visible = collapsible && !this.shortcutsExpanded
      ? available.slice(0, COLLAPSED_SHORTCUT_COUNT) : available;
    const buttons = [], cards = [];
    const row = container.createDiv("portable-home-shortcuts");
    const grid = container.createDiv("portable-home-previews");
    for (const shortcut of visible) {
      const file = this.plugin.note(shortcut.path);
      if (!file) {
        const folder = this.plugin.pinFolder(shortcut.path);
        if (!folder) continue;
        const button = row.createEl("button", {
          cls: "portable-home-shortcut qh-folder-pin", attr: { type: "button", title: folder.path }
        });
        applyColor(button, shortcut.color);
        glyph(button, shortcut.icon || "folder", "portable-home-shortcut-icon");
        button.createSpan({ text: shortcut.label || folder.name });
        const arrow = button.createSpan("qh-pin-arrow");
        buttons.push({ node: button, path: folder.path, folder, arrow });
        continue;
      }
      const link = this.noteLink(shortcut.preview ? grid : row, file, "portable-home-shortcut");
      (shortcut.preview ? cards : buttons).push({ node: link, path: file.path });
      const card = renderShortcut(link, shortcut, file);
      if (card) {
        this.previews.push(card);
        void this.refreshPreview(card);
      }
    }
    const folders = buttons.filter(entry => entry.folder);
    if (folders.length) {
      const panel = container.createDiv("qh-pin-notes");
      row.after(panel);
      const expand = path => {
        const active = folders.find(entry => entry.path === path);
        this.openPin = active?.path;
        for (const entry of folders) {
          entry.node.setAttribute("aria-expanded", String(entry === active));
          setIcon(entry.arrow, entry === active ? "chevron-up" : "chevron-down");
        }
        panel.hidden = !active;
        panel.empty();
        if (active) this.renderFolderNotes(panel, active.folder);
      };
      for (const entry of folders) {
        entry.node.addEventListener("click", () => expand(this.openPin === entry.path ? null : entry.path));
      }
      expand(this.openPin);
    } else this.openPin = null;
    this.cancelPinDrag = enablePinDrag(container, [buttons, cards], (paths, from, to) => {
      void this.plugin.writeSettings(current => {
        const reordered = reorderPins(current, paths, from, to);
        if (!reordered) new Notice("Quick Access changed. Try moving the pin again.");
        return reordered;
      });
    });
    if (!row.childElementCount) row.remove();
    if (this.previews.length > 4) grid.addClass("is-multirow");
    if (!grid.childElementCount) grid.remove();
    if (collapsible) {
      const label = this.shortcutsExpanded ? "Show less" : "Show more (" + (available.length - visible.length) + ")";
      const button = container.createEl("button", {
        cls: "qh-show-more", text: label,
        attr: { type: "button", "aria-expanded": String(!!this.shortcutsExpanded) }
      });
      setIcon(button.createSpan({ attr: { "aria-hidden": "true" } }), this.shortcutsExpanded ? "chevron-up" : "chevron-down");
      button.addEventListener("click", () => {
        this.shortcutsExpanded = !this.shortcutsExpanded;
        this.renderShortcuts(container);
        container.querySelector(".qh-show-more")?.focus({ preventScroll: true });
      });
    }
  }

  refreshPreview(card) {
    return renderPreview(this.plugin, card, () => this.previews.includes(card));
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
      for (const callout of embed.querySelectorAll(".callout")) {
        const title = callout.querySelector(":scope > .callout-title > .callout-title-inner");
        callout.classList.toggle("qh-completed-callout", title?.textContent.trim().toLowerCase() === "completed");
      }
      const open = items.filter(item =>
        !item.closest(".qh-completed-callout") && !item.matches('.is-checked, [data-task="x" i]'));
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
        if (current !== snapshot || component !== this.prioritiesComponent ||
            this.plugin.unlocked?.isProtected(file) || hasEnvelope(current) ||
            !editorsMatch(this.plugin.app, file, current)) {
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
    const type = folderType(folder);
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
    this.restoring = new Set(Array.isArray(paths) ? paths.filter(path => typeof path === "string" && path) : []);
    const { workspace, vault } = this.app;
    plugin.registerEvent(workspace.on("file-open", () => this.updateButtons()));
    plugin.registerEvent(workspace.on("layout-change", () => this.updateButtons()));
    plugin.registerEvent(workspace.on("active-leaf-change", () => this.updateButtons()));
    plugin.registerEvent(vault.on("rename", (file, oldPath) => {
      let moved = false;
      for (const path of [...this.restoring]) {
        if (path !== oldPath && !path.startsWith(oldPath + "/")) continue;
        this.restoring.delete(path);
        this.restoring.add(file.path + path.slice(oldPath.length));
        moved = true;
      }
      if (moved || this.entries.has(file) || (file instanceof TFolder && this.entries.size)) this.changed();
    }));
    plugin.registerEvent(vault.on("delete", file => this.forget(file)));
    // Drop a stale reminder when sync brings in an already locked version.
    plugin.registerEvent(this.app.metadataCache.on("changed", (file, data) => {
      if (this.restoring.has(file.path)) void this.restore();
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
    if (!this.restoring.size || this.restoreInProgress) return;
    this.restoreInProgress = true;
    try {
      await this.restorePending();
    } finally {
      this.restoreInProgress = false;
    }
  }

  async restorePending() {
    let count = 0;
    let changed = false;
    for (const path of [...this.restoring]) {
      if (this.plugin.disposed) return;
      const file = typeof path === "string" && this.plugin.note(path);
      if (!file) continue;
      try {
        const text = await this.app.vault.read(file);
        if (this.plugin.disposed) return;
        if (file.path !== path || !this.restoring.has(path)) continue;
        if (!hasEnvelope(text) && !this.entries.has(file)) {
          this.entries.set(file, null);
          count++;
        }
        this.restoring.delete(path);
        changed = true;
      } catch {
        // A missing file may still be arriving from sync.
        continue;
      }
    }
    if (this.plugin.disposed) return;
    if (changed) this.changed();
    if (count) new Notice(count === 1 ? "One note is still unlocked. Use Lock in its toolbar." :
      count + " notes are still unlocked. Use Lock in each note’s toolbar.");
  }

  remember(file, key, salt) {
    this.restoring.delete(file.path);
    this.entries.set(file, { key, salt });
    this.changed();
  }

  forget(file) {
    const pending = this.restoring.delete(file.path);
    if (this.entries.delete(file) || pending) this.changed();
  }

  changed() {
    const paths = [...new Set([...this.restoring, ...Array.from(this.entries.keys(), file => file.path)])];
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
  constructor(app, onPick, pin = false) {
    super(app);
    this.root = app.vault.getRoot();
    const folders = app.vault.getAllLoadedFiles().filter(entry =>
      entry instanceof TFolder && entry !== this.root && !entry.path.split("/").some(part => part.startsWith(".")));
    this.folders = folders.sort((a, b) => alphabetical.compare(a.path, b.path));
    if (!pin) this.folders.unshift(this.root);
    this.onPick = onPick;
    this.setPlaceholder(pin ? "Choose a folder to pin…" : "Search destination folders…");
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

const emptyShortcut = () => ({ path: "", label: "", icon: "", color: "", preview: false });

function addShortcut(shortcuts, path, preview) {
  const existing = shortcuts.find(item => item.path === path);
  if (existing) {
    existing.preview = preview;
    return existing;
  }
  const shortcut = { ...emptyShortcut(), path, preview };
  shortcuts.push(shortcut);
  return shortcut;
}

function restoreShortcut(shortcuts, { item, index }) {
  if (shortcuts.some(s => s.path === item.path)) return false;
  shortcuts.splice(index, 0, item);
  return true;
}

// Keep the user's editing baseline separate from the plugin's live settings.
// A disk write may finish while another edit is already on screen.
class SettingsEditor {
  constructor(plugin, update, win = window) {
    this.win = win;
    this.plugin = plugin;
    this.update = update;
    this.base = readSettings(plugin.settings);
    this.draft = readSettings(this.base);
  }

  changed(text = false) {
    this.win.clearTimeout(this.timer);
    this.dirty = true;
    this.update("Saving…");
    if (text) this.timer = this.win.setTimeout(() => void this.flush(), 500);
    else void this.flush();
  }

  flush() {
    this.win.clearTimeout(this.timer);
    if (this.review) return Promise.resolve(false);
    if (!this.dirty) return this.pending || Promise.resolve(true);
    this.requested = true;
    if (!this.pending) {
      this.pending = Promise.resolve().then(async () => {
        try {
          return await this.drain();
        } finally {
          this.pending = null;
        }
      });
    }
    return this.pending;
  }

  async drain() {
    while (this.requested) {
      this.requested = false;
      this.dirty = false;
      const snapshot = readSettings(this.draft);
      if (sameValue(this.base, snapshot)) {
        this.update("Saved");
        continue;
      }
      let review;
      const saved = await this.plugin.saveDraft(this.base, snapshot, result => { review = result; });
      const edited = !sameValue(snapshot, readSettings(this.draft));
      if (review) {
        if (edited) {
          this.requested = true;
          continue;
        }
        this.review = review;
        this.update("Review changes");
        return false;
      }
      if (!saved) {
        this.dirty = true;
        this.update("Couldn’t save");
        return false;
      }
      this.base = snapshot;
      if (edited) continue;
      // Only refresh the form when a concurrent edit was merged into it.
      const merged = !sameValue(snapshot, this.plugin.settings);
      if (merged) {
        this.base = readSettings(this.plugin.settings);
        this.draft = readSettings(this.base);
      }
      this.update("Saved", merged);
    }
    return true;
  }

  resolve(choices) {
    const { base, mine, incoming } = this.review;
    this.review = null;
    this.base = incoming;
    this.draft = mergeSettings(base, mine, incoming, choices).settings;
    this.changed();
  }
}

function glyph(container, icon, cls = "qh-icon") {
  const el = container.createSpan({ cls, attr: { "aria-hidden": "true" } });
  if (getIcon(icon)) setIcon(el, icon);
  else el.setText(icon);
  return el;
}

function actionButton(container, label, icon, action) {
  const button = container.createEl("button", {
    cls: "clickable-icon", attr: { type: "button", "aria-label": label, title: label }
  });
  setIcon(button, icon);
  button.addEventListener("click", action);
  return button;
}

// Only the handle captures a drag. The rest of the row still scrolls on touch.
function reorderHandle(row, label, index, length, move) {
  if (length < 2) return;
  const handle = actionButton(row, "Reorder " + label, "grip-vertical", () => {
    if (dragged) return;
    const menu = new Menu();
    if (index > 0) menu.addItem(i => i.setTitle("Move up").setIcon("arrow-up").onClick(() => move(index - 1)));
    if (index < length - 1) menu.addItem(i => i.setTitle("Move down").setIcon("arrow-down").onClick(() => move(index + 1)));
    const bounds = handle.getBoundingClientRect();
    menu.showAtPosition({ x: bounds.left, y: bounds.bottom });
  });
  handle.addClass("qh-handle");
  handle.addEventListener("keydown", event => {
    const offset = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (!offset) return;
    event.preventDefault();
    if (index + offset >= 0 && index + offset < length) move(index + offset);
  });
  let rows, target, start, dragged;
  handle.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary) return;
    rows = Array.from(row.parentElement.children);
    target = index;
    start = event.clientY;
    dragged = false;
    handle.setPointerCapture(event.pointerId);
  });
  handle.addEventListener("pointermove", event => {
    if (!rows || !handle.hasPointerCapture(event.pointerId)) return;
    if (!dragged && Math.abs(event.clientY - start) < 5) return;
    dragged = true;
    row.addClass("qh-dragging");
    target = rows.findIndex(el => event.clientY < el.getBoundingClientRect().bottom);
    if (target < 0) target = rows.length - 1;
    rows.forEach((el, i) => {
      el.toggleClass("qh-drop-before", i === target && target < index);
      el.toggleClass("qh-drop-after", i === target && target > index);
    });
  });
  handle.addEventListener("pointerup", () => {
    if (rows && dragged && target !== index) move(target);
  });
  handle.addEventListener("lostpointercapture", () => {
    rows?.forEach(el => el.removeClass("qh-dragging", "qh-drop-before", "qh-drop-after"));
    rows = null;
    handle.win.setTimeout(() => { dragged = false; }, 0);
  });
}

class HomeSettings extends Modal {
  constructor(plugin, source) {
    super(plugin.app);
    this.plugin = plugin;
    this.source = source;
    this.stack = [{ id: "home" }];
    this.scope = new Scope(this.scope);
    this.scope.register([], "Escape", () => { this.back(); return false; });
    this.editor = new SettingsEditor(plugin, (status, merged) => {
      this.status = status;
      if (merged) {
        if (this.page.id === "shortcut") this.stack.pop();
        this.draw();
      } else if (this.editor.review) this.draw();
      else this.showStatus();
    });
  }

  get draft() { return this.editor.draft; }
  get page() { return this.stack.at(-1); }

  onOpen() {
    this.editor.win = this.contentEl.win;
    this.modalEl.addClass("portable-home-settings");
    this.onHide = () => {
      if (this.contentEl.doc.hidden) void this.editor.flush();
    };
    this.contentEl.doc.addEventListener("visibilitychange", this.onHide);
    this.draw();
  }

  onHistoryBack() { this.back(); }

  back() {
    if (this.editor.review) return;
    if (this.stack.length === 1) return this.close();
    void this.editor.flush();
    this.stack.pop();
    this.draw();
  }

  openPage(id, key) {
    this.page.scroll = this.contentEl.scrollTop;
    this.stack.push({ id, key });
    this.draw();
  }

  close() {
    if (this.plugin.disposed) return super.close();
    if (this.closing || this.editor.review) return;
    this.closing = true;
    void this.editor.flush().then(saved => {
      this.closing = false;
      if (!saved || this.closed) return;
      if (this.editor.dirty) this.close();
      else super.close();
    });
  }

  onClose() {
    this.closed = true;
    this.contentEl.doc.removeEventListener("visibilitychange", this.onHide);
    this.editor.win.clearTimeout(this.editor.timer);
    this.preview = null;
    if (this.plugin.settingsModal === this) this.plugin.settingsModal = null;
    this.contentEl.empty();
  }

  showStatus() {
    if (!this.feedback || this.closed) return;
    this.feedback.empty();
    if (this.status === "Couldn’t save") {
      this.feedback.createSpan({ text: this.status, cls: "qh-error" });
      this.feedback.createEl("button", { text: "Retry" }).onclick = () => this.editor.changed();
      this.feedback.createEl("button", { text: "Discard edits" }).onclick = () => super.close();
      return;
    }
    if (this.removed && this.page.id === "quick-access" && !this.editor.review) {
      this.feedback.createSpan({ text: "Shortcut removed" });
      this.feedback.createEl("button", { text: "Undo" }).onclick = () => {
        if (!restoreShortcut(this.draft.shortcuts, this.removed)) {
          new Notice("Quick Access changed. Check the list before adding this shortcut again.");
          return;
        }
        this.removed = null;
        this.change();
      };
    } else if (this.status === "Saved") {
      glyph(this.feedback, "check");
      this.feedback.createSpan({ text: "Saved" });
    } else this.feedback.setText(this.status || "Changes save automatically");
  }

  draw() {
    const { id, key } = this.page;
    const titles = { home: "Home settings", general: "General", order: "Section order",
      shortcut: "Edit shortcut", folder: key };
    this.preview = null;
    this.contentEl.empty();
    this.titleEl.empty();
    if (id !== "home" && !this.editor.review) {
      actionButton(this.titleEl, "Back", "arrow-left", () => this.back());
    }
    this.titleEl.createSpan({ text: this.editor.review ? "Review changes" : titles[id] || homeSections.get(id).label });
    const panel = this.contentEl.createDiv("qh-screen");
    if (this.editor.review) this.drawReview(panel);
    else switch (id) {
      case "home": this.drawHome(panel); break;
      case "general": this.drawGeneral(panel); break;
      case "quick-access": this.drawShortcuts(panel); break;
      case "shortcut": this.drawShortcut(panel, key); break;
      case "next-actions": this.drawActions(panel); break;
      case "recent-notes":
        this.toggle(panel, "Show on Home", this.draft, "recentNotesEnabled");
        panel.createEl("p", { cls: "qh-help", text: "Shows the five most recently edited notes. Requires the Bases core plugin." });
        break;
      case "folders": this.drawFolders(panel); break;
      case "folder": this.drawFolder(panel, key); break;
      case "order": this.drawOrder(panel); break;
    }
    if (this.editor.review) {
      this.feedback = null;
      this.contentEl.scrollTop = 0;
      return;
    }
    const footer = this.contentEl.createDiv("qh-footer");
    if (id === "home") footer.createSpan({ text: "By " + this.plugin.manifest.author });
    this.feedback = footer.createDiv({ cls: "qh-status", attr: { role: "status", "aria-live": "polite" } });
    this.showStatus();
    this.contentEl.scrollTop = this.page.scroll || 0;
  }

  change() {
    this.page.scroll = this.contentEl.scrollTop;
    this.editor.changed();
    this.draw();
  }

  row(container, icon, title, detail, action, color) {
    const button = container.createEl("button", { cls: "qh-row", attr: { type: "button" } });
    applyColor(glyph(button, icon), color);
    button.createSpan({ cls: "qh-name", text: title });
    if (detail) button.createSpan({ cls: "qh-detail", text: detail });
    glyph(button, "chevron-right", "qh-chevron");
    button.addEventListener("click", action);
    return button;
  }

  toggle(panel, label, target, key, after) {
    new Setting(panel).setName(label).addToggle(toggle => toggle
      .setTooltip(label).setValue(target[key]).onChange(enabled => {
        target[key] = enabled;
        after?.(enabled);
        this.editor.changed();
      }));
  }

  text(panel, label, target, key, placeholder, after) {
    new Setting(panel).setClass("qh-text").setName(label).addText(input => {
      input.inputEl.setAttribute("aria-label", label);
      input.setPlaceholder(placeholder).setValue(target[key]).onChange(value => {
        target[key] = value;
        after?.();
        this.editor.changed(true);
      });
      input.inputEl.addEventListener("blur", () => void this.editor.flush());
    });
  }

  drawHome(panel) {
    const { name, version } = this.plugin.manifest;
    panel.createDiv({ cls: "qh-version", text: name + " · v" + version });
    this.row(panel, "settings", "General", "", () => this.openPage("general"));
    const folders = this.plugin.mainFolders().filter(folder => !this.draft.excludedFolders.includes(folder.path));
    const count = this.draft.shortcuts.filter(item => item.path).length;
    const descriptions = {
      "quick-access": this.draft.quickAccessEnabled ? count + (count === 1 ? " shortcut" : " shortcuts") : "Off",
      "next-actions": this.draft.priorities.enabled ? (this.draft.priorities.path ? "On" : "Choose checklist") : "Off",
      "recent-notes": this.draft.recentNotesEnabled ? "On" : "Off",
      folders: this.draft.foldersEnabled ? folders.length + " visible" : "Off"
    };
    for (const id of this.draft.sectionOrder) {
      const { icon, label } = homeSections.get(id);
      this.row(panel, icon, label, descriptions[id], () => this.openPage(id));
    }
    this.row(panel, "arrow-up-down", "Section order", "", () => this.openPage("order"));
  }

  drawGeneral(panel) {
    this.text(panel, "Home title", this.draft, "title", DEFAULT_TITLE);
    this.toggle(panel, "Open on startup", this.draft, "openOnStartup", enabled => {
      if (enabled && [...this.plugin.blocks].some(block => block.source === this.source)) {
        this.draft.startupPath = this.source;
      }
    });
    this.row(panel, "folder-open", "New note folder", this.draft.captureFolder || "Vault root", () => {
      new CaptureFolderPicker(this.app, path => {
        this.draft.captureFolder = path;
        this.change();
      }).open();
    });
  }

  reorder(row, label, index, entries, changed) {
    reorderHandle(row, label, index, entries.length, destination => {
      entries.splice(destination, 0, entries.splice(index, 1)[0]);
      changed?.();
      this.change();
      const handle = this.contentEl.querySelectorAll(".qh-handle")[destination];
      handle?.focus({ preventScroll: true });
    });
  }

  drawOrder(panel) {
    panel.createDiv({ cls: "qh-help", text: "Drag the handles or tap one to move a section." });
    const list = panel.createDiv("qh-list");
    const order = this.draft.sectionOrder;
    order.forEach((id, index) => {
      const { icon, label } = homeSections.get(id);
      const row = list.createDiv("qh-item");
      this.reorder(row, label, index, order);
      glyph(row, icon);
      row.createSpan({ text: label, cls: "qh-name" });
    });
  }

  choosePinnedFolder(index) {
    const picker = new CaptureFolderPicker(this.app, path => {
      if (this.closed || this.editor.review || !this.plugin.pinFolder(path)) return;
      if (this.draft.shortcuts.some((item, i) => i !== index && item.path === path)) {
        new Notice("This folder is already in Quick Access.");
        return;
      }
      this.removed = null;
      if (index === undefined) {
        addShortcut(this.draft.shortcuts, path, false);
        this.editor.changed();
        this.openPage("shortcut", this.draft.shortcuts.length - 1);
      } else {
        this.draft.shortcuts[index].path = path;
        this.change();
      }
    }, true);
    const used = new Set(this.draft.shortcuts.filter((_, i) => i !== index).map(item => item.path));
    picker.folders = picker.folders.filter(folder => !used.has(folder.path));
    if (!picker.folders.length) return void new Notice("No more folders to pin.");
    picker.open();
  }

  chooseShortcut(index) {
    const picker = new NotePicker(this.plugin, this.source, file => {
      if (this.draft.shortcuts.some((item, i) => i !== index && item.path === file.path)) {
        new Notice("This note is already in Quick Access.");
        return;
      }
      this.removed = null;
      if (index === undefined) {
        const added = addShortcut(this.draft.shortcuts, file.path, false);
        this.editor.changed();
        this.openPage("shortcut", this.draft.shortcuts.indexOf(added));
      } else {
        const shortcut = this.draft.shortcuts[index];
        if (shortcut.path === file.path) return;
        shortcut.path = file.path;
        shortcut.preview = false;
        this.change();
      }
    });
    picker.notes = picker.notes.filter(file =>
      !this.draft.shortcuts.some((item, i) => i !== index && item.path === file.path));
    picker.open();
  }

  drawShortcuts(panel) {
    this.toggle(panel, "Show on Home", this.draft, "quickAccessEnabled");
    this.toggle(panel, "Show more / Show less", this.draft, "compactShortcuts");
    panel.createDiv({ cls: "qh-help", text: "Initially show six shortcuts. Expand to see the rest." });
    panel.createDiv({ cls: "qh-help", text: "Drag pins on Home or hold on touchscreens. Buttons and preview cards move separately." });
    const list = panel.createDiv("qh-list");
    const entries = this.draft.shortcuts;
    entries.forEach((entry, index) => {
      const row = list.createDiv("qh-item");
      const file = this.plugin.note(entry.path);
      const folder = file ? null : this.plugin.pinFolder(entry.path);
      const title = entry.label || file?.basename || folder?.name || entry.path;
      this.reorder(row, title, index, entries);
      this.row(row, entry.icon || (folder ? "folder" : "file-text"), title, folder ? "Folder" : !file ? "Missing" : entry.preview ? "Preview" : "",
        () => this.openPage("shortcut", index), entry.color);
    });
    const actions = panel.createDiv("qh-add");
    actions.createEl("button", { text: "+ Add shortcut" }).onclick = () => this.chooseShortcut();
    actions.createEl("button", { text: "+ Add folder" }).onclick = () => this.choosePinnedFolder();
    actions.createSpan({ text: entries.length + (entries.length === 1 ? " shortcut" : " shortcuts") });
  }

  appearance(panel, icon, color, setIconValue, setColor, shortcut = false) {
    const iconRow = panel.createDiv("qh-item");
    this.row(iconRow, icon || "shapes", "Icon", icon ? icon.replace(/^lucide-/, "") : "Automatic", () => {
      new IconPicker(this.app, value => { setIconValue(value); this.change(); }, shortcut).open();
    });
    if (icon) actionButton(iconRow, "Reset icon", "rotate-ccw", () => { setIconValue(""); this.change(); });
    this.row(panel, "palette", "Color", colors.get(color), () => {
      new ColorPicker(this.app, value => { setColor(value); this.change(); }).open();
    }, color);
  }

  drawShortcut(panel, index) {
    const entry = this.draft.shortcuts[index];
    const file = this.plugin.note(entry.path);
    const folder = file ? null : this.plugin.pinFolder(entry.path);
    if (folder) this.row(panel, "folder", "Folder", entry.path, () => this.choosePinnedFolder(index));
    else this.row(panel, "file-text", "Note", entry.path, () => this.chooseShortcut(index));
    this.text(panel, "Label", entry, "label", folder?.name || file?.basename || "Note title", () => preview());
    this.appearance(panel, entry.icon, entry.color, icon => { entry.icon = icon; },
      color => { entry.color = color; }, true);
    if (!folder) this.toggle(panel, "Pin with preview", entry, "preview", () => preview());
    const sample = panel.createDiv("qh-sample portable-home");
    const preview = () => {
      sample.empty();
      this.preview = null;
      if (!file || this.plugin.privacyEnabled) return;
      sample.createDiv({ cls: "qh-help", text: "Preview" });
      const parent = sample.createDiv(entry.preview ? "portable-home-previews" : "portable-home-shortcuts");
      const link = parent.createEl("a", { cls: "portable-home-shortcut" });
      const card = renderShortcut(link, { ...entry, label: entry.label.trim() }, file);
      this.preview = card;
      if (card) void renderPreview(this.plugin, card, () => this.preview === card);
    };
    preview();
    panel.createEl("button", { cls: "qh-remove", text: "Remove shortcut" }).onclick = () => {
      this.removed = { item: entry, index };
      this.draft.shortcuts.splice(index, 1);
      this.editor.changed();
      this.back();
    };
  }

  drawActions(panel) {
    const target = this.draft.priorities;
    this.toggle(panel, "Show on Home", target, "enabled");
    this.toggle(panel, "Move completed tasks", target, "autoComplete");
    panel.createDiv({ cls: "qh-help", text: "Move checked tasks in the checklist to Completed. Uncheck to restore the original heading." });
    const row = panel.createDiv("qh-item");
    const choose = path => {
      if (target.path !== path) target.heading = "";
      target.path = path;
      this.change();
    };
    this.row(row, "list-checks", "Checklist", target.path || "Choose existing note", () => {
      new NotePicker(this.plugin, this.source, file => choose(file.path)).open();
    });
    if (target.path) actionButton(row, "Clear checklist", "unlink", () => choose(""));
    const file = this.plugin.note(target.path);
    if (!file) {
      this.row(panel, "file-plus", "Create To Do note", "Choose folder", () => {
        new CaptureFolderPicker(this.app, async path => {
          if (this.closed || this.editor.review || this.creatingChecklist) return;
          this.creatingChecklist = true;
          const previousPath = this.draft.priorities.path;
          try {
            const created = await this.plugin.createChecklist(path);
            if (!created || this.closed || this.editor.review ||
                this.draft.priorities.path !== previousPath) return;
            this.draft.priorities.path = created.path;
            this.draft.priorities.heading = "🎯 Priorities";
            this.change();
          } finally {
            this.creatingChecklist = false;
          }
        }).open();
      });
    }
    if (!file) return;
    const headings = [...new Set((this.app.metadataCache.getFileCache(file)?.headings ?? []).map(h => h.heading).filter(Boolean))];
    new Setting(panel).setName("Heading").addDropdown(menu => {
      menu.addOption("", "Whole note");
      if (target.heading && !headings.includes(target.heading)) menu.addOption(target.heading, target.heading + " (missing)");
      for (const heading of headings) menu.addOption(heading, heading);
      menu.selectEl.setAttribute("aria-label", "Checklist heading");
      menu.setValue(target.heading).onChange(heading => {
        target.heading = heading;
        this.editor.changed();
      });
    });
  }

  drawFolders(panel) {
    this.toggle(panel, "Show on Home", this.draft, "foldersEnabled");
    const folders = this.plugin.mainFolders();
    const list = panel.createDiv("qh-list");
    for (const folder of folders) {
      const path = folder.path;
      const icon = this.draft.folderIcons.find(entry => entry.path === path)?.icon;
      const color = this.draft.folderColors.find(entry => entry.path === path)?.color;
      const row = list.createDiv("qh-item");
      this.row(row, icon || defaultIcons[folderType(folder)], folder.name, "", () => this.openPage("folder", path), color);
      const label = "Show " + folder.name + " on Home";
      const toggle = new ToggleComponent(row);
      toggle.toggleEl.setAttribute("aria-label", label);
      toggle.setTooltip(label).setValue(!this.draft.excludedFolders.includes(path)).onChange(show => {
        this.draft.excludedFolders = this.draft.excludedFolders.filter(p => p !== path);
        if (!show) this.draft.excludedFolders.push(path);
        this.editor.changed();
      });
    }
    if (!folders.length) panel.createEl("p", { cls: "qh-help", text: "Create a top-level folder to configure it here." });
  }

  drawFolder(panel, path) {
    const icon = this.draft.folderIcons.find(item => item.path === path)?.icon;
    const color = this.draft.folderColors.find(item => item.path === path)?.color || "";
    const set = (key, field, value) => {
      this.draft[key] = this.draft[key].filter(item => item.path !== path);
      if (value) this.draft[key].push({ path, [field]: value });
    };
    this.appearance(panel, icon, color, value => set("folderIcons", "icon", value),
      value => set("folderColors", "color", value));
  }

  drawReview(panel) {
    const { conflicts } = this.editor.review;
    panel.createEl("p", { text: "These settings also changed elsewhere. Choose which values to keep. Your other edits will be preserved." });
    const choices = conflicts.map(() => "");
    conflicts.forEach(({ label, local, remote }, index) => {
      const setting = new Setting(panel).setName(label);
      setting.descEl.createDiv({ text: "Mine · " + describeChange(local) });
      setting.descEl.createDiv({ text: "Incoming · " + describeChange(remote) });
      setting.addDropdown(menu => {
        menu.addOptions({ "": "Choose…", mine: "Mine", incoming: "Incoming" }).onChange(choice => {
          choices[index] = choice;
          apply.disabled = choices.includes("");
        });
      });
    });
    const actions = panel.createDiv("qh-add");
    actions.createEl("button", { text: "Discard my edits" }).onclick = () => super.close();
    const apply = actions.createEl("button", { cls: "mod-cta", text: "Apply choices" });
    apply.disabled = true;
    apply.onclick = () => {
      this.stack.length = 1;
      this.removed = null;
      this.editor.resolve(choices);
      this.draw();
    };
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
      this.settingsModal?.close();
      this.secretModal?.close();
      window.clearTimeout(this.completedTimer);
    });
    await this.reloadSettings();
    this.unlocked = new UnlockedNotes(this);
    this.watchSettingsWindows(workspace);
    this.scheduleCompleted(this.note(this.settings.priorities.path));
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

    this.registerPins();
    this.addCommand({ id: "configure", name: "Configure Home", callback: () => this.configure() });
    if (startingUp && this.settings.openOnStartup) {
      workspace.onLayoutReady(() => { void this.openStartupHome(); });
    }
    const refresh = (file, oldPath) => {
      for (const block of this.blocks) {
        if (block.openPin && [oldPath, file.path].some(path => path?.startsWith(block.openPin + "/")) &&
            block.quickContainer?.isConnected) block.renderShortcuts(block.quickContainer);
      }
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
    this.registerEvent(this.app.metadataCache.on("changed", (file, data, cache) => {
      this.refreshPreviews(file);
      this.scheduleCompleted(file, data, cache);
      if (file.path === this.settings.priorities.path) {
        for (const block of this.blocks) block.renderPriorities();
      }
    }));
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      const newPath = file.path;
      for (const block of this.blocks) {
        if (block.openFolders.delete(oldPath)) block.openFolders.add(newPath);
        if (block.source === oldPath) block.source = newPath;
        if (block.openPin === oldPath || block.openPin?.startsWith(oldPath + "/")) {
          block.openPin = newPath + block.openPin.slice(oldPath.length);
        }
      }
      void this.writeSettings(current => settingsAfterRename(current, oldPath, newPath))
        .then(saved => { if (!saved) refresh(file, oldPath); });
    }));
  }


  canMoveCompleted(file) {
    return !this.disposed && !!file && this.settings.priorities.autoComplete &&
      file.path === this.settings.priorities.path && this.note(file.path) === file &&
      !this.unlocked?.isProtected(file);
  }

  scheduleCompleted(file, data, cache) {
    if (!this.canMoveCompleted(file)) return;
    window.clearTimeout(this.completedTimer);
    this.completedTimer = window.setTimeout(() => void this.updateCompleted(file, data, cache), 400);
  }

  async updateCompleted(file, indexedText, indexedCache) {
    if (!this.canMoveCompleted(file)) return;
    const { vault, metadataCache } = this.app;
    try {
      const cache = indexedCache || metadataCache.getFileCache(file);
      const text = await vault.read(file);
      if ((typeof indexedText === "string" && text !== indexedText) ||
          metadataCache.getFileCache(file) !== cache) return;
      const next = moveCompleted(text, cache);
      if (next === text || !editorsMatch(this.app, file, text)) return;
      const skip = new Error("Checklist changed");
      try {
        await vault.process(file, current => {
          if (current !== text || metadataCache.getFileCache(file) !== cache ||
              !editorsMatch(this.app, file, text) || !this.canMoveCompleted(file)) throw skip;
          return next;
        });
      } catch (error) {
        if (error !== skip) throw error;
      }
    } catch (error) {
      console.warn("Quiet Home could not move completed tasks.", error);
      new Notice("Could not move completed tasks. Check the checklist.");
    }
  }

  pinFolder(path) {
    const folder = path && this.app.vault.getAbstractFileByPath(path);
    return folder instanceof TFolder && folder !== this.app.vault.getRoot() &&
      !folder.path.split("/").some(part => part.startsWith(".")) ? folder : null;
  }

  canPin(file) {
    return file instanceof TFile && file.extension === "md" &&
      ![...this.blocks].some(block => block.source === file.path);
  }

  registerPins() {
    const { workspace } = this.app;
    const actions = [
      { id: "pin-to-home", title: "Pin to Quiet Home", icon: "pin", mode: "shortcut" },
      { id: "pin-with-preview", title: "Pin with preview", icon: "panel-top", mode: "preview" },
      { id: "unpin-from-home", title: "Unpin from Quiet Home", icon: "pin-off", mode: "remove" }
    ];
    const available = (action, file) => {
      const current = this.settings.shortcuts.find(entry => entry.path === file.path);
      if (action.mode === "remove") return !!current;
      if (action.mode === "preview") return !current?.preview;
      return !current || current.preview;
    };
    this.registerEvent(workspace.on("file-menu", (menu, file) => {
      if (file instanceof TFolder && this.pinFolder(file.path)) {
        const pinned = this.settings.shortcuts.some(item => item.path === file.path);
        menu.addItem(item => item.setIcon(pinned ? "pin-off" : "pin")
          .setTitle(pinned ? "Unpin from Quiet Home" : "Pin to Quiet Home")
          .onClick(() => void this.pinNote(file, pinned ? "remove" : "shortcut")));
        return;
      }
      if (!this.canPin(file)) return;
      for (const action of actions) {
        if (!available(action, file)) continue;
        const toButton = action.mode === "shortcut" && this.settings.shortcuts.some(item => item.path === file.path);
        menu.addItem(item => item.setIcon(action.icon).setTitle(toButton ? "Show as shortcut" : action.title)
          .onClick(() => void this.pinNote(file, action.mode)));
      }
    }));
    for (const action of actions) {
      this.addCommand({
        id: action.id, name: action.title,
        checkCallback: checking => {
          const file = workspace.getActiveFile();
          if (!this.canPin(file) || !available(action, file)) return false;
          if (!checking) void this.pinNote(file, action.mode);
          return true;
        }
      });
    }
  }

  async pinNote(file, mode) {
    const folder = file instanceof TFolder;
    const valid = () => folder ? this.pinFolder(file.path) === file : this.canPin(file) && this.note(file.path) === file;
    if (!valid() || (folder && mode === "preview")) return;
    const path = file.path;
    let removed;
    const saved = await this.writeSettings(current => {
      if (path !== file.path || !valid()) return null;
      const next = readSettings(current);
      const index = next.shortcuts.findIndex(entry => entry.path === path);
      if (mode === "remove") {
        if (index < 0) return null;
        removed = { item: next.shortcuts[index], index };
        next.shortcuts.splice(index, 1);
      } else {
        addShortcut(next.shortcuts, path, mode === "preview");
      }
      return next;
    });
    if (!saved) return;
    if (!removed) {
      new Notice(this.settings.quickAccessEnabled ? "Pinned to Quiet Home." :
        "Pinned. Turn on Quick Access in Home settings to see it.");
      return;
    }
    const content = activeDocument.createDocumentFragment();
    content.createSpan({ text: "Removed from Quiet Home. " });
    const undo = content.createEl("button", { text: "Undo" });
    const notice = new Notice(content, 8000);
    undo.onclick = () => {
      notice.hide();
      void this.writeSettings(current => {
        const next = readSettings(current);
        removed.item.path = file.path;
        if (!valid() || !restoreShortcut(next.shortcuts, removed)) {
          new Notice("Quick Access changed. Check your shortcuts before pinning this note again.");
          return null;
        }
        return next;
      });
    };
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
      if (file.path === this.settings.priorities.path) {
        for (const block of this.blocks) block.renderPriorities();
      }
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

  async createChecklist(folderPath) {
    const { vault } = this.app;
    const folder = folderPath ? vault.getAbstractFileByPath(folderPath) : vault.getRoot();
    if (!(folder instanceof TFolder)) {
      new Notice("Choose an existing folder for the checklist.");
      return null;
    }
    const path = (folderPath ? folder.path + "/" : "") + "To Do.md";
    const template = [
      "## 🎯 Priorities", "", "## 💼 Work", "", "## 🏠 Personal", "",
      "> [!success]- Completed", "> %% quiet-home:auto-complete %%", ""
    ].join("\n");
    try {
      if (vault.getAbstractFileByPath(path) ||
          folder.children.some(file => file instanceof TFile &&
            file.extension === "md" && file.basename.replace(/\s/g, "").toLowerCase() === "todo")) {
        new Notice("A To Do note already exists in this folder. Choose it from Checklist.");
        return null;
      }
      const file = await vault.create(path, template);
      new Notice("To Do note created.");
      return file;
    } catch (error) {
      new Notice("Could not create the To Do note. Check the destination folder.");
      console.warn("Quiet Home could not create a checklist.", error);
      return null;
    }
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

  configure(source, page) {
    if (this.settingsModal) return;
    if (!source) {
      const active = this.app.workspace.getActiveFile()?.path;
      source = [...this.blocks].find(block => block.source === active)?.source || this.settings.startupPath;
    }
    this.settingsModal = new HomeSettings(this, source);
    if (page) this.settingsModal.stack.push({ id: page });
    this.settingsModal.open();
  }

  onExternalSettingsChange() {
    void this.reloadSettings();
  }

  applySettings(settings) {
    if (this.disposed || sameValue(settings, this.settings)) return;
    this.settings = settings;
    this.scheduleCompleted(this.note(settings.priorities.path));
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

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { webcrypto } = require("node:crypto");

// Exercise the shipped plugin, including its read/merge/write queue. Only the
// Obsidian UI and vault adapter are replaced. No vault or network is needed.
class UI {}
class File {
  constructor(name) { this.path = name; this.extension = "md"; }
}
class Folder {
  constructor(path) { this.path = path; this.children = []; }
}
const obsidian = {
  Plugin: UI, Modal: UI, FuzzySuggestModal: UI, MarkdownRenderChild: UI, TFile: File, TFolder: Folder, setIcon() {},
  Notice: class { constructor(message) { this.message = message; } }
};
const code = fs.readFileSync(path.join(__dirname, "..", "main.js"), "utf8");
const { Home, SettingsEditor, readSettings, addShortcut, restoreShortcut, moveCompleted, HomeBlock, reorderPins, folderGroups, settingsAfterRename, UnlockedNotes, parseSettings, readSecret, sealNote, secretKey, readCleartext, sealWithKey } = vm.runInNewContext(
  code + "\n;({ Home: module.exports, SettingsEditor, readSettings, addShortcut, restoreShortcut, moveCompleted, HomeBlock, reorderPins, folderGroups, settingsAfterRename, UnlockedNotes, parseSettings, readSecret, sealNote, secretKey, readCleartext, sealWithKey })",
  { module: {}, require: id => { assert.equal(id, "obsidian"); return obsidian; },
    TextEncoder, TextDecoder, Blob, btoa, atob, crypto: webcrypto, console: { warn() {} }, window: { setTimeout, clearTimeout }, setTimeout, clearTimeout }
);

function setup(data = { title: "Desk" }) {
  const plugin = new Home();
  const disk = { data: structuredClone(data), writes: 0 };
  const adapter = {
    async exists() { return disk.data !== null; },
    async process(_, change) {
      if (disk.block) await disk.block;
      if (disk.fail) throw new Error("Write failed");
      disk.data = JSON.parse(change(JSON.stringify(disk.data)));
      disk.writes++;
    }
  };
  Object.assign(plugin, {
    app: { vault: { adapter } }, blocks: new Set(), settings: readSettings(data),
    settingsWrite: Promise.resolve(), hasSettingsFile: data !== null,
    saveData: async value => { disk.data = structuredClone(value); disk.writes++; }
  });
  const updates = [];
  const editor = new SettingsEditor(plugin, status => updates.push(status));
  return { plugin, disk, editor, updates };
}

test("opening, navigating and closing leave the existing settings file untouched", async () => {
  const { editor, disk, updates } = setup({ title: "Daily", shortcuts: [{ path: "A.md" }] });
  await editor.flush();
  assert.equal(disk.writes, 0);
  assert.equal(updates.length, 0);
  assert.equal(disk.data.shortcuts.length, 1);
});

test("a fresh vault gets settings on its first edit", async () => {
  const { editor, disk } = setup(null);
  editor.draft.openOnStartup = true;
  editor.changed();
  await editor.flush();
  assert.equal(disk.data.openOnStartup, true);
  assert.equal(disk.data.shortcuts.length, 0);
  assert.equal(disk.writes, 1);
});

test("text waits for idle, coalesces typing and flushes before the timer on close", async () => {
  const { editor, disk, updates } = setup();
  for (const title of ["P", "Pl", "Plan"]) {
    editor.draft.title = title;
    editor.changed(true);
  }
  assert.equal(disk.writes, 0);
  await new Promise(resolve => setTimeout(resolve, 560));
  assert.equal(disk.writes, 1);
  assert.equal(disk.data.title, "Plan");
  editor.draft.title = "Work";
  editor.changed(true);
  assert.equal(await editor.flush(), true);
  assert.equal(disk.data.title, "Work");
  assert.equal(updates.at(-1), "Saved");
});

test("successive edits during a slow write keep the newest values and unknown keys", async () => {
  const { editor, disk } = setup({ title: "Desk", customKey: 123 });
  let release;
  disk.block = new Promise(resolve => { release = resolve; });
  editor.draft.title = "First";
  editor.changed();
  await new Promise(resolve => setImmediate(resolve));
  editor.draft.title = "Last";
  editor.changed(true);
  editor.draft.priorities.enabled = false;
  editor.changed();
  release();
  await editor.flush();
  assert.equal(disk.data.title, "Last");
  assert.equal(disk.data.priorities.enabled, false);
  assert.equal(disk.data.customKey, 123);
  assert.equal(disk.writes, 2);
});

test("a failed save remains available for retry", async () => {
  const { editor, disk, updates } = setup();
  disk.fail = true;
  editor.draft.title = "New";
  editor.changed();
  assert.equal(await editor.flush(), false);
  assert.equal(updates.at(-1), "Couldn’t save");
  assert.equal(disk.data.title, "Desk");
  disk.fail = false;
  assert.equal(await editor.flush(), true);
  assert.equal(disk.data.title, "New");
});

test("a temporarily missing settings file is never silently recreated", async () => {
  const { editor, disk } = setup();
  disk.data = null;
  editor.draft.title = "Local";
  editor.changed();
  assert.equal(await editor.flush(), false);
  assert.equal(disk.writes, 0);
});

test("conflict review accounts for a third edit during review and keeps other fields", async () => {
  const { editor, disk } = setup();
  disk.data = { title: "Other", foldersEnabled: false };
  editor.draft.title = "Mine";
  editor.draft.captureFolder = "Work";
  editor.changed();
  assert.equal(await editor.flush(), false);
  assert.equal(editor.review.conflicts[0].remote, "Other");
  assert.equal(disk.writes, 0);
  disk.data.title = "Third";
  editor.resolve(["mine"]);
  assert.equal(await editor.flush(), false);
  assert.equal(editor.review.conflicts[0].remote, "Third");
  editor.resolve(["incoming"]);
  assert.equal(await editor.flush(), true);
  assert.equal(disk.data.title, "Third");
  assert.equal(disk.data.captureFolder, "Work");
  assert.equal(disk.data.foldersEnabled, false);
});

test("moving shortcuts keeps the remote label, icon, preview and local color with their note", async () => {
  const { editor, disk } = setup({ shortcuts: [
    { path: "A.md", preview: true, icon: "rocket" }, { path: "B.md" }
  ] });
  const list = editor.draft.shortcuts;
  [list[0], list[1]] = [list[1], list[0]];
  list[1].color = "red";
  disk.data.shortcuts[0].label = "External label";
  editor.changed();
  await editor.flush();
  assert.deepEqual(disk.data.shortcuts[1], {
    path: "A.md", label: "External label", preview: true, icon: "rocket", color: "red"
  });
  assert.equal(editor.draft.shortcuts[1].label, "External label");
});

test("pinning more than six notes keeps all shortcuts and their appearance", async () => {
  const { disk, plugin } = setup({ shortcuts: [{ path: "A.md", label: "Desk", color: "purple" }] });
  const files = "ABCDEFG".split("").map(name => new File(name + ".md"));
  plugin.note = path => files.find(file => file.path === path);
  await Promise.all(files.map(file => plugin.pinNote(file, "preview")));
  assert.deepEqual(disk.data.shortcuts.map(item => item.path), files.map(file => file.path));
  assert.equal(disk.data.shortcuts[0].preview, true);
  await plugin.pinNote(files[0], "shortcut");
  assert.equal(disk.data.shortcuts[0].preview, false);
  assert.equal(disk.data.shortcuts[0].color, "purple");
  assert.equal(disk.data.shortcuts[0].label, "Desk");
  assert.equal(disk.writes, 8);
});

test("Undo restores removed shortcuts beyond the former limit and refuses duplicates", () => {
  const slots = readSettings({ shortcuts: [{ path: "A.md", color: "blue" }] }).shortcuts;
  const removed = { index: 0, item: slots[0] };
  slots.splice(0, 1);
  addShortcut(slots, "B.md", false);
  assert.ok(restoreShortcut(slots, removed));
  assert.equal(slots[0].color, "blue");
  assert.equal(slots[1].path, "B.md");
  assert.equal(restoreShortcut(slots, removed), false);
  for (const name of ["C", "D", "E", "F"]) addShortcut(slots, name + ".md", false);
  assert.equal(restoreShortcut(slots, { item: { path: "Extra.md" }, index: 0 }), true);
  assert.equal(slots.length, 7);
});

function checklistCache(text) {
  const pos = line => ({ start: { line }, end: { line } });
  const lines = text.split(/\r?\n/);
  return {
    headings: lines.flatMap((line, i) => /^#/.test(line) ? [{ position: pos(i) }] : []),
    listItems: lines.flatMap((line, i) => /^(?:> )?[-+*] \[[ xX]\]/.test(line) ? [{ task: line.match(/\[([ xX])\]/)[1], position: pos(i) }] : [])
  };
}
const move = text => moveCompleted(text, checklistCache(text));

test("completed tasks move into a collapsed callout and return to their source heading", () => {
  const before = "## Priorities\n- [x] First\n- [ ] Second\n\n## Work\n- [x] Third\n";
  const changed = move(before);
  assert.match(changed, /quiet-home:origin=%23%23%20Priorities/);
  assert.match(changed, /quiet-home:origin=%23%23%20Work/);
  assert.equal(move(changed), changed);
  const reopened = move(changed.replace("> - [x] Third", "> - [ ] Third"));
  assert.match(reopened, /## Work\n- \[ \] Third/);
  assert.equal(reopened.match(/Third/g).length, 1);
});

test("existing origin comments restore tasks and ambiguous legacy tasks stay intact", () => {
  const text = "## 🏠 Personal\n\n> [!success]- Completed\n> %% quiet-home:auto-complete %%\n> **Other tasks**\n> - [ ] Unknown\n> - [ ] Known %% quiet-home:origin=%23%23%20%F0%9F%8F%A0%20Personal %%\n";
  const result = move(text);
  assert.match(result, /## 🏠 Personal\n- \[ \] Known/);
  assert.match(result, /> - \[ \] Unknown/);
  assert.equal(move(result), result);
});

test("nested, multiline, code and ambiguous-heading tasks are preserved", () => {
  const text = "## Work\n- [x] Parent\n  - [ ] Child\n## Work\n- [x] Duplicate\n";
  assert.equal(move(text), text);
  const code = "## Work\n```\n- [x] Example\n```\n";
  assert.equal(moveCompleted(code, {headings: [{position:{start:{line:0}}}],listItems:[]}), code);
});

test("legacy slots migrate without losing their order or appearance", () => {
  const settings = readSettings({ shortcuts: [
    {path:"A.md", color:"blue"}, {}, {path:"B.md", preview:true}, {}, {}, {}
  ] });
  assert.equal(settings.shortcuts.length, 2);
  assert.equal(settings.shortcuts[0].color, "blue");
  assert.equal(settings.shortcuts[1].preview, true);
  assert.equal(settings.compactShortcuts, false);
});

test("adding a seventh shortcut preserves a concurrent edit and the compact preference", async () => {
  const { editor, disk } = setup({ shortcuts: "ABCDEF".split("").map(name => ({path:name+".md"})) });
  addShortcut(editor.draft.shortcuts, "G.md", true);
  editor.draft.compactShortcuts = true;
  disk.data.shortcuts[0].label = "External label";
  editor.changed();
  assert.equal(await editor.flush(), true);
  assert.equal(disk.data.shortcuts.length, 7);
  assert.equal(disk.data.shortcuts[0].label, "External label");
  assert.equal(disk.data.shortcuts[6].preview, true);
  assert.equal(disk.data.compactShortcuts, true);
});

test("Show more expands all shortcuts and Show less collapses them again", () => {
  class Element {
    constructor(parent, options = {}) {
      this.parent = parent;
      this.children = [];
      this.options = options;
      this.events = {};
    }
    get childElementCount() { return this.children.length; }
    empty() { this.children = []; }
    createEl(tag, options) {
      const child = new Element(this, options);
      this.children.push(child);
      return child;
    }
    createDiv(cls) { return this.createEl("div", { cls }); }
    createSpan(options) { return this.createEl("span", options); }
    remove() { this.parent.children = this.parent.children.filter(el => el !== this); }
    addClass() {}
    appendText() {}
    addEventListener(event, callback) { this.events[event] = callback; }
    removeEventListener(event, callback) { if (this.events[event] === callback) delete this.events[event]; }
    querySelector(selector) { return this.children.find(el => "." + el.options.cls === selector); }
    focus() {}
  }
  const shortcuts = Array.from({length: 12}, (_, i) => ({path: i + ".md", preview: i % 2 === 0}));
  const block = Object.create(HomeBlock.prototype);
  block.plugin = {
    settings: { shortcuts, compactShortcuts: true },
    note: path => ({path, basename: path})
  };
  block.source = "Home.md";
  block.noteLink = parent => parent.createEl("a");
  block.refreshPreview = () => {};
  const root = new Element();
  block.renderShortcuts(root);
  const count = () => root.children.filter(el => el.options.cls !== "qh-show-more")
    .reduce((n, el) => n + el.childElementCount, 0);
  assert.equal(count(), 6);
  assert.equal(root.querySelector(".qh-show-more").options.text, "Show more (6)");
  root.querySelector(".qh-show-more").events.click();
  assert.equal(count(), 12);
  assert.equal(root.querySelector(".qh-show-more").options.text, "Show less");
  root.querySelector(".qh-show-more").events.click();
  assert.equal(count(), 6);
  block.plugin.settings.compactShortcuts = false;
  block.renderShortcuts(root);
  assert.equal(count(), 12);
  assert.equal(root.querySelector(".qh-show-more"), undefined);
});

test("create a To Do checklist in a chosen folder or at the vault root, without overwriting existing notes", async () => {
  const { plugin } = setup();
  const root = new Folder("/");
  const tasks = new Folder("Projects/Tasks");
  const files = new Map([[tasks.path, tasks]]);
  const contents = new Map();
  Object.assign(plugin.app.vault, {
    getRoot: () => root,
    getAbstractFileByPath: path => files.get(path),
    create: async (path, text) => {
      assert(!files.has(path));
      const file = new File(path);
      file.basename = path.split("/").at(-1).replace(/\.md$/, "");
      files.set(path, file);
      contents.set(path, text);
      (path.includes("/") ? tasks : root).children.push(file);
      return file;
    }
  });
  const note = await plugin.createChecklist(tasks.path);
  assert.equal(note.path, "Projects/Tasks/To Do.md");
  assert.match(contents.get(note.path), /## 🎯 Priorities/);
  assert.match(contents.get(note.path), /## 💼 Work/);
  assert.match(contents.get(note.path), /## 🏠 Personal/);
  assert.match(contents.get(note.path), /> %% quiet-home:auto-complete %%/);
  assert.equal(await plugin.createChecklist(tasks.path), null);
  const old = new File("ToDo.md");
  old.basename = "ToDo";
  root.children.push(old);
  assert.equal(await plugin.createChecklist(""), null);
  root.children.pop();
  assert.equal((await plugin.createChecklist("")).path, "To Do.md");
  assert.equal(await plugin.createChecklist("missing"), null);
  assert.equal(contents.size, 2);
});

test("independent concurrent shortcut additions are combined", async () => {
  const { editor, disk } = setup({ shortcuts: [{ path: "A.md" }] });
  addShortcut(editor.draft.shortcuts, "B.md", false);
  disk.data.shortcuts.push({ path: "C.md", preview: true });
  editor.changed();
  assert.equal(await editor.flush(), true);
  assert.deepEqual(disk.data.shortcuts.map(item => item.path), ["A.md", "B.md", "C.md"]);
  assert.equal(disk.data.shortcuts[2].preview, true);
});

test("malformed nested settings cannot be overwritten by autosave", async () => {
  const { editor, disk } = setup({ title: "Desk" });
  disk.data.shortcuts = [{ path: 123 }];
  editor.draft.title = "Local";
  editor.changed();
  assert.equal(await editor.flush(), false);
  assert.equal(disk.writes, 0);
  assert.equal(disk.data.shortcuts[0].path, 123);
  assert.throws(() => parseSettings('{"priorities": []}'));
});

test("an out-of-date task marker does not move a task", () => {
  const checked = "## Work\n- [x] Example\n";
  const oldCache = checklistCache(checked.replace("[x]", "[ ]"));
  assert.equal(moveCompleted(checked, oldCache), checked);
  const duplicated = checked + "> [!success]- Completed\n> %% quiet-home:auto-complete %%\n\n> [!success]- Completed\n> %% quiet-home:auto-complete %%\n";
  assert.equal(move(duplicated), duplicated);
});

test("unavailable unlocked notes retain their reminder until the files return", async () => {
  const notes = Object.create(UnlockedNotes.prototype);
  const file = new File("Present.md");
  const missing = new File("Missing.md");
  let stored;
  const found = new Map([[file.path, file]]);
  notes.plugin = { note: path => found.get(path) };
  notes.app = { vault: { read: async () => "Plain text" }, saveLocalStorage: (_, value) => { stored = Array.from(value); } };
  notes.entries = new Map();
  notes.restoring = new Set([file.path, missing.path]);
  notes.updateButtons = () => {};
  await notes.restore();
  assert.ok(notes.isProtected(file));
  assert.ok(notes.isProtected(missing));
  assert.deepEqual(stored.sort(), ["Missing.md", "Present.md"]);
  found.set(missing.path, missing);
  await notes.restore();
  assert.equal(notes.restoring.size, 0);
  assert.equal(notes.entries.size, 2);
});

test("secret note encryption round-trips Unicode and preserves the existing format across edits", async () => {
  const password = "Synthetic test password only";
  const text = "## Example\nUnicode: café 🔒\n";
  const sealed = readSecret(await sealNote(text, password));
  assert.equal(sealed.salt.length, 16);
  assert.equal(sealed.iv.length, 12);
  const key = await secretKey(password, sealed.salt);
  assert.equal(key.extractable, false);
  assert.equal(await readCleartext(sealed, key), text);
  const edited = readSecret(await sealWithKey(text + "Edit", key, sealed.salt));
  assert.notDeepEqual(Array.from(edited.iv), Array.from(sealed.iv));
  assert.equal(await readCleartext(edited, key), text + "Edit");
  const wrongKey = await secretKey("Different synthetic password", sealed.salt);
  await assert.rejects(readCleartext(sealed, wrongKey));
  assert.throws(() => readSecret("invalid"));
});

test("pins only reorder visible members of their own group, with concurrent labels intact", async () => {
  const {plugin, disk} = setup({shortcuts:[
    {path:"A.md"}, {path:"Card.md", preview:true}, {path:"Work"}, {path:"Work/Docs"},
    {path:"Cover.md",preview:true}, {path:"Hidden.md"}
  ]});
  disk.data.shortcuts[2].label = "External";
  await plugin.writeSettings(current => reorderPins(current, ["A.md", "Work", "Work/Docs"], 2, 0));
  assert.deepEqual(disk.data.shortcuts.map(item => item.path),
    ["Work/Docs","Card.md","A.md","Work","Cover.md","Hidden.md"]);
  await plugin.writeSettings(current => reorderPins(current, ["Card.md","Cover.md"], 0, 1));
  assert.deepEqual(disk.data.shortcuts.map(item => item.path),
    ["Work/Docs","Cover.md","A.md","Work","Card.md","Hidden.md"]);
  assert.equal(disk.data.shortcuts[3].label,"External");
  assert.equal(disk.writes,2);
  assert.equal(reorderPins(plugin.settings, ["A.md","Work","Work/Docs"], 0, 1),null);
  assert.equal(reorderPins(plugin.settings, ["Work","A.md"], 0, 3),null);
});

test("folder pins use relative subfolder groups and survive a parent rename", () => {
  const root = new Folder("/");
  const folder = new Folder("Work/Project");
  const sub = new Folder("Work/Project/Docs");
  const other = new Folder("Work/Project/Docs/Research");
  const note = name => Object.assign(new File(name+".md"), {name:name+".md",basename:name.split("/").pop()});
  folder.children.push(note("Work/Project/Home"), note("Work/Project/Plan"), Object.assign(sub,{name:"Docs"}));
  sub.children.push(note("Work/Project/Docs/Brief"),Object.assign(other,{name:"Research"}));
  other.children.push(note("Work/Project/Docs/Research/Ideas"));
  const groups = folderGroups(folder,root,"Work/Project/Home.md");
  assert.deepEqual(Array.from(groups,g=>g.label),["Docs","Docs/Research","General"]);
  assert.equal(groups[2].notes.length,1);
  const draft = readSettings({shortcuts:[{path:folder.path,label:"Project"},{path:sub.path},{path:"Workshops"}]});
  const renamed = settingsAfterRename(draft,"Work","Office");
  assert.deepEqual(Array.from(renamed.shortcuts,item=>item.path),["Office/Project","Office/Project/Docs","Workshops"]);
  assert.equal(renamed.shortcuts[0].label,"Project");
});

test("folder pinning rejects the vault root, hidden paths, and duplicate previews", async () => {
  const {plugin,disk}=setup();
  const root=new Folder("/");
  const visible=new Folder("Notes/Subfolder");
  const hidden=new Folder("Notes/.private");
  const folders=[root, visible, hidden];
  plugin.app.vault.getRoot=()=>root;
  plugin.app.vault.getAbstractFileByPath=path=>folders.find(folder=>folder.path===path);
  for (const f of folders) await plugin.pinNote(f,"shortcut");
  await plugin.pinNote(visible,"preview");
  await plugin.pinNote(visible,"shortcut");
  assert.equal(disk.data.shortcuts.length,1);
  assert.equal(disk.data.shortcuts[0].path,visible.path);
  assert.equal(disk.data.shortcuts[0].preview,false);
});

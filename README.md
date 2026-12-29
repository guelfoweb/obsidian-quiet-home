# 🏡 Quiet Home

[Obsidian Community](https://community.obsidian.md/plugins/quiet-home) · [Install](#install) · [Releases](https://github.com/guelfoweb/obsidian-quiet-home/releases)

Open one note and pick up where you left off. Quiet Home brings your favorite notes, next three tasks, five recent notes, and folders together in Obsidian.

![Quiet Home with two shortcut buttons, four pinned cards, Show more, next actions, recent notes, and folders](screenshots/quiet-home.png)

## Install

1. In Obsidian 1.15.1 or later, open **Settings → Community plugins → Browse**.
2. Find **Quiet Home** by Gianni Amato. Select **Install**, then **Enable**.
3. Copy [Home.md](Home.md) into your vault or paste this block into a note.

````markdown
```quiet-home
```
````

Open the note in **Reading view**. Select the gear to customize Home.

<details>
<summary>Manual installation and updates</summary>

Copy `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/guelfoweb/obsidian-quiet-home/releases/latest) into `.obsidian/plugins/quiet-home/` in your vault. Restart Obsidian and enable **Quiet Home** under **Community plugins**.

For updates, replace only those three files. Keep `data.json` to preserve your settings.

</details>

## What’s new in v0.2.4

- Pin folders and subfolders from **Home settings → Quick Access → + Add folder** or use **Pin to Quiet Home** in the folder menu.
- Tap a folder to show its notes grouped by relative subfolder. Tap again to collapse it. Opening another pinned folder closes the previous one.
- Drag buttons or cards on Home to reorder them. On touchscreens, hold briefly before dragging. The accent line marks the drop position. Each group saves its order automatically.
- Keyboard users can focus a shortcut and press **Alt + Left** or **Alt + Right** to move it within its group.

## What’s new in v0.2.3

- Separate settings screens with automatic saving.
- Pin or unpin notes from their menus, with unlimited shortcuts and optional **Show more / Show less**.
- Create a To Do checklist in a folder of your choice.
- Optionally move checked tasks to Completed and restore them to their original heading when unchecked.
- Improved settings conflict handling and task and note protection safeguards.

## 📌 Pin a note

Open a note’s menu and choose **Pin to Quiet Home** for a button or **Pin with preview** for a card. You can also use the command palette. Add as many shortcuts and pinned previews as you need.

Tap a card to open the note. To remove it from Home, choose **Unpin from Quiet Home**. The note stays in your vault. Use **Undo** if you change your mind.

## ⚙️ Make it yours

Select the gear on Home. Changes save automatically. Use the back arrow to return or **×** to close.

![Home settings with six options and automatic saving](screenshots/home-settings.png)

- **General** — Set the title, startup behavior, and destination folder for new notes.
- **Quick Access** — Tap a shortcut to edit its label, icon, color, or preview. Use **+ Add shortcut** to choose another note. Enable **Show more / Show less** to initially display six shortcuts.
- **Next Actions** — Pick an existing checklist or create a To Do note in any folder. Choose a heading if desired. Checking off a task updates the original note. Enable **Move completed tasks** to move standalone checked tasks into a Completed callout and return them to their original heading when unchecked. Older tasks without an original heading stay in place.
- **Recent Notes** — Show or hide your five most recently edited notes. Enable the **Bases** core plugin for this table.
- **Folders** — Use the switches to hide folders. Tap a folder to change its icon or color.
- **Section order** — Drag a handle or tap it to move a section. Shortcuts work the same way.

| Quick Access | Edit shortcut |
| --- | --- |
| ![Eight shortcuts with the Show more option](screenshots/quick-access-settings.png) | ![Live preview and shortcut appearance settings](screenshots/edit-shortcut.png) |

| Next Actions | On your phone |
| --- | --- |
| ![Checklist and optional automatic task movement](screenshots/next-actions-settings.png) | ![Four preview cards in two columns and Show more](screenshots/quiet-home-mobile.png) |

Use **+** to create a note, the magnifying glass to open **Quick Switcher**, and the eye to hide Home when sharing your screen.

## 🔒 Lock a note

Select the lock, choose a Markdown note up to 4 MiB, and enter a password of at least 15 characters twice. **There is no password reset.**

**Unlock** writes readable Markdown to your vault. Select **Lock** in the note toolbar when finished. Saving or closing leaves it readable.

## Privacy

Quiet Home runs locally, collects no analytics, and sends no vault data to the developer.

It lists note and folder paths for browsing and search. It reads the notes you choose for previews and tasks. Obsidian renders embedded checklists, which may include external content.

Shortcut paths and preferences are saved in `.obsidian/plugins/quiet-home/data.json`. Obsidian stores the paths of unlocked notes locally on this device. The eye button hides the dashboard on screen without encrypting files.

<details>
<summary>Locked notes, backups and sync</summary>

Quiet Home encrypts note contents locally with AES-256-GCM. File names and attachments stay visible. Sync, backups, and File Recovery may retain readable copies.

Previews stay hidden for encrypted notes and notes Quiet Home remembers unlocking on this device. Readable copies synced from another device can appear on cards.

The key stays in memory. After restarting with a note unlocked, set a password again when locking it.

To share settings, install the same version on each device and sync only the plugin’s `data.json` alongside your notes. Resolve conflicting edits with **Mine** or **Incoming**.

</details>

---

Made by [Gianni Amato](https://github.com/guelfoweb) · [MIT License](LICENSE)

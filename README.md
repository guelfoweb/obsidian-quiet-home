# 🏡 Quiet Home

[Obsidian Community](https://community.obsidian.md/plugins/quiet-home) · [Install](#install) · [Releases](https://github.com/guelfoweb/obsidian-quiet-home/releases)

Open one note and pick up where you left off. Quiet Home brings your favorite notes, next three tasks, five recent notes, and folders together in Obsidian.

![Quiet Home with three shortcuts, three pinned cards, tasks, recent notes, and folders](screenshots/quiet-home.png)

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

## 📌 Pin a note

Keep **To Do** one tap away. Give your project checklist a card you can read at a glance.

In **Home settings → Quick Access**, choose up to six notes. Pick an icon and color for each. In **v0.2.1** and later, turn on **Pin with preview** for any shortcut and select **Save**.

Cards show text, checklist items, or an image from your vault. They refresh as you edit. Tap a card to open its note.

| Quick Access settings | On your phone |
| --- | --- |
| ![Previews on for Launch and off for To Do](screenshots/home-settings.png) | ![Four preview cards in two columns](screenshots/quiet-home-mobile.png) |

## Make it yours

- **Next Actions** — Pick a checklist or heading. Checking off a task updates the original note.
- **Recent Notes** — Reopen your five most recently edited notes. Enable the **Bases** core plugin for this table.
- **Folders** — Browse by subfolder, hide folders, or choose custom icons and colors.

Use the gear to reorder sections, choose where **+** creates notes, or open Home at startup. The magnifying glass opens **Quick Switcher**. The eye hides Home while you share your screen.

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

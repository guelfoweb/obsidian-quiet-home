# Quiet Home

Turn an Obsidian note into a dashboard for your vault. Pin up to six shortcuts, check off your next three tasks, revisit five recent notes, and browse folders without changing how you organize them.

![Quiet Home dashboard with shortcuts, tasks, recent notes, and color-coded folders](screenshots/quiet-home.png)

## Install

Requires Obsidian 1.15.1 or later.

1. Create `.obsidian/plugins/quiet-home/` inside your vault.
2. Copy [main.js](main.js), [manifest.json](manifest.json), and [styles.css](styles.css) into that folder.
3. Restart Obsidian and enable **Quiet Home** under **Settings → Community plugins**.
4. Copy [Home.md](Home.md) into your vault or paste the following block into a note of your choice.

````markdown
```quiet-home
```
````

Open the note in Reading view and click the gear. To update, replace the three plugin files and keep `data.json`.

## Customize Home

- **Quick Access** — choose notes, labels, icons, colors, and shortcut order.
- **Next Actions** — select a checklist and optionally limit it to one heading.
- **Recent Notes** — enable the **Bases** core plugin to see the folder, note, and modification time.
- **Folders** — expand any top-level folder to browse notes by subfolder. Hide folders or change their icons and colors.

Use the gear to reorder sections, hide them, or open Home on startup. The magnifying glass opens **Quick Switcher** if enabled. **+** creates a note in your chosen folder. The eye hides dashboard content from view.

## Lock a note

**Unlock writes readable Markdown to your vault.** Saving, closing the tab, or quitting Obsidian leaves it readable. Sync, backups, and File Recovery may retain readable copies after you lock it again. File names and attachments remain visible.

1. Click the lock on Home and choose a Markdown note up to 4 MiB.
2. Enter a password of at least 15 characters twice and click **Lock**. Keep the password safe. There is no password reset.
3. Select **Unlock** in Reading view to edit normally. Click **Lock** in the note toolbar when finished.

Quiet Home encrypts note contents locally with AES-256-GCM. It remembers unlocked note paths on this device and keeps the key in memory. If you restart Obsidian while a note is unlocked, set a password again when locking it.

## Settings and sync

Quiet Home works offline. To sync settings, install the same version on each device and include `.obsidian/plugins/quiet-home/data.json` in your sync tool. Home refreshes when this file changes. If two edits conflict, choose **Mine** or **Incoming** and save.

[MIT License](LICENSE) · [Gianni Amato](https://github.com/guelfoweb)

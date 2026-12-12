# Quiet Home

[View on Obsidian Community](https://community.obsidian.md/plugins/quiet-home)

Turn an Obsidian note into a dashboard for your vault. Pin up to six shortcuts, check off your next three tasks, revisit five recent notes, and browse folders without changing how you organize them.

![Quiet Home dashboard with shortcuts, tasks, recent notes, and color-coded folders](screenshots/quiet-home.png)

## Features

- **Quick Access** — pin notes and choose each shortcut’s label, icon, color, and position.
- **Next Actions** — show tasks from a checklist or a single heading within it.
- **Recent Notes** — see each note’s folder and last edit time. Requires the **Bases** core plugin.
- **Folders** — browse notes by subfolder, hide folders, and customize their icons and colors.

## Customize Home

Click the gear to open **Home settings**. Change the title, choose a folder for new notes, or open Home on startup. Use the arrows to reorder sections. Expand a section to customize it or hide it from Home.

![Quiet Home settings showing the title, startup option, new note folder, and four collapsed sections with reorder arrows](screenshots/home-settings.png)

## Install

Requires Obsidian 1.15.1 or later.

### Install from Obsidian Community (recommended)

1. In Obsidian, open **Settings → Community plugins → Browse**.
2. Search for **Quiet Home** by Gianni Amato.
3. Select **Install**, then **Enable**.

If Quiet Home doesn't appear in search, use the manual steps below.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest GitHub release](https://github.com/guelfoweb/obsidian-quiet-home/releases/latest).
2. Copy the files into `.obsidian/plugins/quiet-home/` inside your vault. Create the folder if needed.
3. Restart Obsidian and enable **Quiet Home** under **Settings → Community plugins**.

For manual updates, replace only those three files and keep `data.json`.

### Set up your dashboard

After either installation method, copy [Home.md](Home.md) into your vault or paste the following block into a note of your choice.

````markdown
```quiet-home
```
````

Open the note in **Reading view**.

## Usage

Use the magnifying glass to open **Quick Switcher** if enabled. Click **+** to create a note in your chosen folder. Click the eye to hide or show dashboard content.

### Lock a note

**Unlock writes readable Markdown to your vault.** Saving, closing the tab, or quitting Obsidian leaves it readable. Sync, backups, and File Recovery may retain readable copies after you lock it again. File names and attachments remain visible.

1. Click the lock on Home and choose a Markdown note up to 4 MiB.
2. Enter a password of at least 15 characters twice and click **Lock**. Keep the password safe. There is no password reset.
3. Select **Unlock** in Reading view to edit normally. Click **Lock** in the note toolbar when finished.

Quiet Home encrypts note contents locally with AES-256-GCM. It remembers unlocked note paths on this device and keeps the key in memory. If you restart Obsidian while a note is unlocked, set a password again when locking it.

## Settings and sync

Quiet Home works offline. To sync settings, install the same version on each device and include `.obsidian/plugins/quiet-home/data.json` in your sync tool. Home refreshes when this file changes. If two edits conflict, choose **Mine** or **Incoming** and save.

[MIT License](LICENSE) · [Gianni Amato](https://github.com/guelfoweb)

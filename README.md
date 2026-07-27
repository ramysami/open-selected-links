# Open Selected Links

A Chrome (Manifest V3) extension. Select text that contains multiple links,
right-click, and open them all in new tabs — organized into tab groups — or copy
them as a list of URLs.

## The context menu

When your selection contains at least *N* links (default 2), right-click shows a
parent item that also reports the count:

**Open _N_ selected links ▸**
1. **Open in tab group (with this tab)** — the default. Starts a new tab group
   containing the current tab and all opened links. If the current tab is already
   in a group, the links join **that** group instead (see *Follow the current
   tab's group*).
2. **Open in a new tab group** — the selected links only, always in a brand-new
   group, whether or not the current tab is grouped.
3. **Open in an existing group ▸** — pick any tab group already open in the
   current window.
4. **Open in new tabs (no group)** — plain tabs.
5. **Copy links as URLs** — every link, one per line, on the clipboard.

## Defaults

- **Duplicate links are skipped** — each unique URL opens once.
- **New tabs open in the background.**
- **Follow the current tab's group is on** — no new group is created if the
  current tab already belongs to one; the links are added to it.
- **New groups are named after the first opened tab's title** (override with a
  fixed name in Options).

Links are read from real `<a href>` hyperlinks in the selection *and* from
plain-text `http(s)://…` URLs.

## Install (unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and choose this folder.
4. Click the toolbar icon (or right-click it → **Options**) to configure.

## Options

| Setting | What it does |
| --- | --- |
| **Skip duplicate links** | Open each unique URL only once. Default: on. |
| **Follow the current tab's group** | Grouped current tab → links join it. Default: on. |
| **Focus the first opened tab** | Otherwise links open in the background. Default: off. |
| **New group name** | Fixed name for new groups; empty = first opened tab's title. |
| **New group color** | Optional color for new groups. |
| **Minimum links** | How many links the selection needs before the menu shows. |

## The icon

A chain-link glyph shipped in two color variants. The toolbar / context-menu icon
swaps between them to stay legible in light and dark mode (the page reports its
color scheme to the service worker).

## Permissions

`contextMenus`, `tabs`, `tabGroups`, `storage`, `offscreen`, `scripting`, and
content-script access to pages (to read the links inside your selection). The
offscreen document is used solely to write to the clipboard.

## Files

- `manifest.json` — extension manifest.
- `background.js` — service worker: menu, grouping, clipboard, theme icon.
- `content.js` — reads links from the selection, reports the link count + theme.
- `options.html` / `options.js` — settings page.
- `offscreen.html` / `offscreen.js` — clipboard writer.
- `icons/` — link glyphs (light + dark).

## License

[MIT](LICENSE)

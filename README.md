# Branchmarks

A Chrome extension for saving pages into a lightweight bookmark library organized by tags. Tags can have multiple parents, inherit colors from ancestors, and be managed from a full-page view.

## Features

- Track the current tab from the extension popup.
- Show an on-page modal for tracked or untracked pages with quick track, untrack, close, and ignore actions.
- Add existing tags or create new tags while saving a page.
- Get tag suggestions based on similar saved URLs and page titles.
- Browse saved pages in a hierarchical tag tree.
- Review open Chrome windows and tabs from the full-page manager.
- Track or untrack open tabs and edit their tags from the Open Tabs view.
- View and manage untagged pages.
- View ignored URLs in the full-page manager.
- Create, rename, recolor, delete, and merge tags.
- Assign multiple parent tags to create flexible tag hierarchies.
- Add or remove tags from saved URLs in the full-page view.
- Mark saved URLs as **To read** or **Read** from the tree view.
- Import and export JSON backups.

## Project Structure

```text
.
├── manifest.json          # Chrome extension manifest
├── background.js          # Extension service worker and storage API router
├── popup/
│   ├── popup.html         # Browser action popup
│   ├── popup.css
│   └── popup.js
├── content/
│   └── page-modal.js      # On-page tracking/ignore modal
├── tab/
│   ├── tab.html           # Full-page bookmark manager
│   ├── tab.css
│   └── tab.js
└── shared/
    ├── api.js             # Runtime-message client for popup/tab UI
    ├── storage.js         # Storage, validation, migrations, and mutations
    └── suggestions.js     # Tag suggestion scoring
```

## Installation for Development

1. Open Chrome and go to `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this project folder.
5. Pin the extension from the Chrome toolbar if desired.

After editing files, return to `chrome://extensions` and click the reload button for the extension.

## Usage

1. Open any web page.
2. Click the Branchmarks extension icon.
3. Add or create tags.
4. Click **Track this page**.
5. Click **Full view** to browse saved pages, review open tabs, manage tags, and mark URLs as read.

Tracked URLs start as **To read** by default. In the full-page tree view, click the purple **To read** pill on a URL row to mark it as **Read**. Read URLs remain in the same tree with a light-blue **Read** pill.

The **Open Tabs** view lists normal Chrome windows and their open tabs with favicon, title, URL, tracked status, and tags. From there, HTTP/HTTPS tabs can be tracked, untracked, or retagged without switching back to the popup.

## Data Storage

The extension stores all data in `chrome.storage.local` under a versioned `branchmarkData` document:

- `schemaVersion`, `revision`, and `updatedAt` metadata.
- `tagsById`: tag records with `id`, `name`, `color`, `treeExpanded`, and `parentIds`.
- `urlsById`: tracked page records with `id`, `url`, `title`, `favicon`, `addedAt`, `toRead`, and `tagIds`.
- `ignoredUrlsByHref`: ignored page records with `url`, `title`, `favicon`, and `ignoredAt`.

Data stays local to the browser profile.

If stored data cannot be fully migrated, Branchmarks repairs what it can, quarantines invalid records, and preserves the raw pre-repair payload in local extension storage. The full-page view shows a recovery banner when this happens.

## Known Improvement Areas

- Add bulk actions for assigning, removing, and merging tags.
- Add richer conflict recovery if a browser context does not support the Web Locks API.
- Add automated tests around storage migrations and JSON backup import/export.
- Add a manual repair report export for quarantined records and raw repair backups.

## Permissions

The extension currently requests:

- `storage`: save tags and tracked URLs locally.
- `tabs`: read active and open tab titles, URLs, and favicons for tracking and the Open Tabs view.
- `activeTab`: active-tab access for popup workflows.
- `http://*/*` and `https://*/*` content-script matches: show the optional on-page modal for tracking, untracking, and ignoring URLs.

Review these as the extension evolves; permissions can likely be tightened depending on the final browser API usage.

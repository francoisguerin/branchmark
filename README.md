# Tag Bookmarks

A Chrome extension for saving pages into a lightweight bookmark library organized by tags. Tags can have multiple parents, inherit colors from ancestors, and be managed from a full-page view.

## Features

- Track the current tab from the extension popup.
- Add existing tags or create new tags while saving a page.
- Get tag suggestions based on similar saved URLs and page titles.
- Browse saved pages in a hierarchical tag tree.
- View and manage untagged pages.
- Create, rename, recolor, delete, and merge tags.
- Assign multiple parent tags to create flexible tag hierarchies.
- Add or remove tags from saved URLs in the full-page view.

## Project Structure

```text
.
├── manifest.json          # Chrome extension manifest
├── background.js          # Storage initialization on install
├── popup/
│   ├── popup.html         # Browser action popup
│   ├── popup.css
│   └── popup.js
├── tab/
│   ├── tab.html           # Full-page bookmark manager
│   ├── tab.css
│   └── tab.js
└── shared/
    ├── storage.js         # Storage, tag, and URL operations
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
2. Click the Tag Bookmarks extension icon.
3. Add or create tags.
4. Click **Track this page**.
5. Click **Full view** to browse saved pages and manage tags.

## Data Storage

The extension stores all data in `chrome.storage.local` under two keys:

- `tags`: tag records with `id`, `name`, `color`, and `parentIds`.
- `urls`: tracked page records with `id`, `url`, `title`, `favicon`, `addedAt`, and `tagIds`.

Data stays local to the browser profile.

## Known Improvement Areas

- Add merge validation so merging tags cannot create parent cycles.
- Improve tree filtering so matching descendants keep their ancestors visible.
- Include untagged URLs in search filtering.
- Refresh popup suggestions after untracking or changing tag selections.
- Add import/export backup support.
- Add bulk actions for assigning, removing, and merging tags.
- Optimize large libraries with lookup indexes instead of repeated full-array scans.

## Permissions

The extension currently requests:

- `storage`: save tags and tracked URLs locally.
- `tabs`: read the active tab title, URL, and favicon for tracking.
- `activeTab`: active-tab access for popup workflows.

Review these as the extension evolves; permissions can likely be tightened depending on the final browser API usage.

import {
  getEffectiveColor, getRoots, getChildren, sortByName,
  wouldCreateCycle
} from '../shared/storage.js';
import {
  clearRepairReport,
  createTag,
  deleteTag,
  exportBackup,
  getAllData,
  getRepairReport,
  mergeTags,
  replaceAllData,
  trackUrl,
  unignoreUrl,
  untrackUrl,
  updateTag,
  updateUrlReadStatus,
  updateUrlTags,
} from '../shared/api.js';

const COLORS = [
  { label: 'Red',    value: '#ef4444' },
  { label: 'Orange', value: '#f97316' },
  { label: 'Amber',  value: '#f59e0b' },
  { label: 'Green',  value: '#22c55e' },
  { label: 'Teal',   value: '#14b8a6' },
  { label: 'Blue',   value: '#3b82f6' },
  { label: 'Indigo', value: '#6366f1' },
  { label: 'Purple', value: '#a855f7' },
  { label: 'Pink',   value: '#ec4899' },
  { label: 'Gray',   value: '#6b7280' },
];

const $ = id => document.getElementById(id);

let state = { tags: [], urls: [], indexes: null };
let openWindows = [];
let selectedTagId = null; // tag being edited

// ── Bootstrap ─────────────────────────────────────────────────────────────────

async function init() {
  state = await getAllData();
  bindTabSwitcher();
  await renderRepairBanner();
  renderTree();
  await renderOpenTabs();
  renderTagList();
  renderIgnoredList();
  bindTagManager();
  bindDataTools();
  bindOpenTabsView();

  // Close any open inline tag dropdown when clicking outside
  document.addEventListener('click', e => {
    if (!e.target.closest('.url-add-tag-wrap')) {
      document.querySelectorAll('.url-tag-dropdown:not(.hidden)')
        .forEach(d => d.classList.add('hidden'));
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.branchmarkData) {
      refreshAll().catch(console.error);
    }
  });
}

async function refreshAll() {
  const openIds = getOpenTagIds();
  state = await getAllData();
  if (selectedTagId && !state.indexes.tagsById.has(selectedTagId)) selectedTagId = null;
  renderTree($('tree-search').value);
  restoreOpenTagIds(openIds);
  await renderOpenTabs($('windows-search')?.value || '');
  renderTagList($('tags-search').value);
  renderIgnoredList($('ignored-search').value);
  await renderRepairBanner();
}

async function renderRepairBanner() {
  const banner = $('repair-banner');
  if (!banner) return;
  const repair = await getRepairReport();
  banner.innerHTML = '';
  banner.classList.toggle('hidden', !repair);
  if (!repair) return;

  const text = document.createElement('span');
  const count = repair.quarantined?.length || 0;
  text.textContent = `Storage was repaired. ${count} invalid record${count === 1 ? '' : 's'} quarantined. A raw backup was preserved in local extension storage.`;

  const details = document.createElement('button');
  details.className = 'btn-secondary';
  details.textContent = 'Details';
  details.addEventListener('click', () => {
    const lines = (repair.quarantined || []).map(item => `${item.type}: ${item.reason}`).join('\n') || 'No quarantined records.';
    showToast(lines, 'info');
  });

  const dismiss = document.createElement('button');
  dismiss.className = 'btn-secondary';
  dismiss.textContent = 'Dismiss';
  dismiss.addEventListener('click', async () => {
    await clearRepairReport();
    banner.classList.add('hidden');
  });

  banner.append(text, details, dismiss);
}

// ── Tab switcher ──────────────────────────────────────────────────────────────

function bindTabSwitcher() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      btn.classList.add('active');
      $(`view-${btn.dataset.tab}`).classList.add('active');
      if (btn.dataset.tab === 'windows') renderOpenTabs($('windows-search')?.value || '', { reload: true }).catch(console.error);
    });
  });
}

// ── Open Windows / Tabs ───────────────────────────────────────────────────────

function bindOpenTabsView() {
  $('windows-search').addEventListener('input', event => renderOpenTabs(event.target.value).catch(console.error));
  $('windows-refresh').addEventListener('click', () => renderOpenTabs($('windows-search').value, { reload: true }).catch(console.error));
}

function getOpenWindows() {
  return new Promise((resolve, reject) => {
    chrome.windows.getAll({ populate: true, windowTypes: ['normal'] }, windows => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve(windows || []);
    });
  });
}

async function renderOpenTabs(filter = '', { reload = false } = {}) {
  const list = $('windows-list');
  if (!list) return;
  if (reload || openWindows.length === 0) openWindows = await getOpenWindows();

  const q = filter.trim().toLowerCase();
  list.innerHTML = '';

  const visibleWindows = openWindows
    .map(win => ({
      ...win,
      tabs: (win.tabs || []).filter(tab => openTabMatches(tab, q)),
    }))
    .filter(win => win.tabs.length > 0);

  if (!visibleWindows.length) {
    list.innerHTML = '<div class="empty-tree">No open tabs found.</div>';
    return;
  }

  visibleWindows.forEach((win, index) => list.appendChild(renderWindowGroup(win, index)));
}

function openTabMatches(tab, q) {
  if (!q) return true;
  const tracked = getTrackedRecordForHref(tab.url);
  const tagNames = (tracked?.tagIds || []).map(id => state.indexes?.tagsById.get(id)?.name || '');
  const trackedState = tracked ? 'tracked saved' : 'untracked unsaved';
  return [tab.title, tab.url, trackedState, ...tagNames].join(' ').toLowerCase().includes(q);
}

function renderWindowGroup(win, index) {
  const group = document.createElement('section');
  group.className = 'window-group';

  const header = document.createElement('div');
  header.className = 'window-header';
  header.textContent = `Window ${index + 1} (${win.tabs.length})`;
  group.appendChild(header);

  const tabs = document.createElement('div');
  tabs.className = 'open-tab-list';
  win.tabs.forEach(tab => tabs.appendChild(renderOpenTabItem(tab)));
  group.appendChild(tabs);

  return group;
}

function renderOpenTabItem(tab) {
  const tracked = getTrackedRecordForHref(tab.url);
  const item = document.createElement('div');
  item.className = `open-tab-item${tracked ? ' tracked' : ''}`;

  const favicon = document.createElement('img');
  favicon.src = tab.favIconUrl || '';
  favicon.alt = '';
  favicon.width = 16;
  favicon.height = 16;
  favicon.onerror = () => { favicon.style.visibility = 'hidden'; };

  const meta = document.createElement('div');
  meta.className = 'open-tab-meta';

  const title = document.createElement('a');
  title.className = 'open-tab-title';
  title.href = tab.url || '#';
  title.target = '_blank';
  title.rel = 'noopener noreferrer';
  title.textContent = tab.title || tab.url || 'Untitled tab';
  title.title = tab.title || tab.url || '';

  const href = document.createElement('span');
  href.className = 'open-tab-href';
  href.textContent = tab.url || '';

  meta.append(title, href);

  const status = document.createElement('span');
  status.className = `open-tab-status${tracked ? ' tracked' : ''}`;
  status.textContent = tracked ? 'Tracked' : 'Not tracked';

  const tags = document.createElement('div');
  tags.className = 'open-tab-tags';
  if (tracked) {
    tags.appendChild(renderUrlTagRow(tracked));
  } else {
    tags.textContent = 'No tags';
  }

  const actions = document.createElement('div');
  actions.className = 'open-tab-actions';
  actions.appendChild(tracked ? renderUntrackTabButton(tracked) : renderTrackTabButton(tab));

  item.append(favicon, meta, status, tags, actions);
  return item;
}

function getTrackedRecordForHref(href) {
  if (!href) return null;
  return state.indexes?.urlsByHref.get(href) || state.urls.find(url => url.url === href) || null;
}

function renderTrackTabButton(tab) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn-primary open-tab-action';
  button.textContent = 'Track';
  button.disabled = !/^https?:\/\//.test(tab.url || '');
  button.title = button.disabled ? 'Only http and https tabs can be tracked' : 'Track this tab';
  button.addEventListener('click', async () => {
    await trackUrl({
      url: tab.url,
      title: tab.title || tab.url,
      favicon: tab.favIconUrl || '',
      tagIds: [],
    });
    await refreshAll();
  });
  return button;
}

function renderUntrackTabButton(url) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn-secondary open-tab-action';
  button.textContent = 'Untrack';
  button.addEventListener('click', async () => {
    await untrackUrl(url.id);
    await refreshAll();
  });
  return button;
}

// ── Tree View ─────────────────────────────────────────────────────────────────

function renderTree(filter = '') {
  const container = $('tree-container');
  const untaggedSection = $('untagged-section');
  container.innerHTML = '';
  untaggedSection.innerHTML = '';

  const q = filter.trim().toLowerCase();
  const { tags, urls } = state;

  if (tags.length === 0 && urls.length === 0) {
    container.innerHTML = '<div class="empty-tree">No bookmarks yet. Track a page using the extension popup.</div>';
    return;
  }

  const roots = getRoots(tags);
  for (const tag of roots) {
    const el = renderTagNode(tag, 0, new Set(), q);
    if (el) container.appendChild(el);
  }

  // Untagged URLs
  const untagged = urls.filter(u => u.tagIds.length === 0 && (!q || urlMatches(u, q)));
  if (untagged.length > 0) {
    const header = document.createElement('div');
    header.className = 'untagged-header';
    header.textContent = `Untagged (${untagged.length})`;
    untaggedSection.appendChild(header);
    untaggedSection.appendChild(renderUrlList(untagged));
  }

  if (!container.children.length && !untaggedSection.children.length) {
    container.innerHTML = '<div class="empty-tree">No matching bookmarks or tags.</div>';
  }
}

function renderTagNode(tag, depth, ancestorIds, q = '') {
  if (ancestorIds.has(tag.id)) return null; // cycle guard

  const { tags, indexes } = state;
  const children = getChildren(tag.id, indexes || tags);
  const tagUrls = indexes?.urlsByTagId.get(tag.id) || [];
  const visibleUrls = q ? tagUrls.filter(url => urlMatches(url, q)) : tagUrls;
  const color = getEffectiveColor(tag, indexes?.tagsById || tags) || '#d1d5db';
  const isLeaf = children.length === 0 && tagUrls.length === 0;
  const tagSelfMatches = !q || tag.name.toLowerCase().includes(q);

  const wrapper = document.createElement('div');
  wrapper.className = `tree-tag${isLeaf ? ' leaf' : ''}`;
  wrapper.dataset.tagId = tag.id;

  const header = document.createElement('div');
  header.className = 'tree-tag-header';
  header.innerHTML = `
    <span class="chevron">▶</span>
    <span class="tag-dot" style="background:${color}"></span>
    <span class="tag-name">${escapeHtml(tag.name)}</span>
    <span class="tag-count">${countLabel(tagUrls.length, children.length)}</span>
  `;
  header.addEventListener('click', () => wrapper.classList.toggle('open'));
  wrapper.appendChild(header);

  const childrenEl = document.createElement('div');
  childrenEl.className = 'tree-tag-children';

  if (visibleUrls.length > 0) {
    childrenEl.appendChild(renderUrlList(visibleUrls));
  }

  const nextAncestors = new Set([...ancestorIds, tag.id]);
  const childEls = [];
  for (const child of children) {
    const childEl = renderTagNode(child, depth + 1, nextAncestors, q);
    if (childEl) childEls.push(childEl);
  }
  childEls.forEach(childEl => childrenEl.appendChild(childEl));

  if (q && !tagSelfMatches && visibleUrls.length === 0 && childEls.length === 0) return null;
  if (q || tag.treeExpanded) wrapper.classList.add('open');

  wrapper.appendChild(childrenEl);
  return wrapper;
}

function renderUrlList(urls) {
  const list = document.createElement('div');
  list.className = 'url-list';
  for (const url of urls) list.appendChild(renderUrlItem(url));
  return list;
}

function renderUrlItem(url) {
  const item = document.createElement('div');
  item.className = 'url-item';

  const favicon = document.createElement('img');
  favicon.src = url.favicon || '';
  favicon.alt = '';
  favicon.width = 14;
  favicon.height = 14;
  favicon.onerror = () => { favicon.style.visibility = 'hidden'; };

  const row = document.createElement('div');
  row.className = 'url-line';

  const title = document.createElement('a');
  title.className = 'url-title';
  title.href = url.url;
  title.target = '_blank';
  title.rel = 'noopener noreferrer';
  title.title = url.title || url.url;
  title.textContent = url.title || url.url;

  const href = document.createElement('span');
  href.className = 'url-href';
  href.textContent = url.url;

  const meta = document.createElement('div');
  meta.className = 'url-meta';
  meta.append(title, href);

  const date = document.createElement('span');
  date.className = 'url-date';
  date.textContent = formatDate(url.addedAt);

  row.append(meta, date, renderReadButton(url), renderUrlTagRow(url));
  item.append(favicon, row);
  return item;
}

function renderReadButton(url) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `url-read-toggle${url.toRead === false ? ' read' : ''}`;
  button.textContent = url.toRead === false ? 'Read' : 'To read';
  button.title = url.toRead === false ? 'Mark as to read' : 'Mark as read';
  button.addEventListener('click', async event => {
    event.preventDefault();
    event.stopPropagation();
    await setUrlReadStatus(url.id, url.toRead === false);
  });
  return button;
}

function renderUrlTagRow(url) {
  const row = document.createElement('div');
  row.className = 'url-tag-row';

  // Chips for existing tags
  for (const tagId of url.tagIds) {
    const tag = state.indexes?.tagsById.get(tagId) || state.tags.find(t => t.id === tagId);
    if (!tag) continue;
    const color = getEffectiveColor(tag, state.indexes?.tagsById || state.tags) || '#d1d5db';

    const chip = document.createElement('span');
    chip.className = 'url-tag-chip';

    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = color;

    const name = document.createElement('span');
    name.textContent = tag.name;

    const remove = document.createElement('button');
    remove.className = 'chip-remove';
    remove.title = `Remove tag "${tag.name}"`;
    remove.textContent = '×';
    remove.addEventListener('click', e => {
      e.stopPropagation();
      removeTagFromUrl(url.id, tagId);
    });

    chip.append(dot, name, remove);
    row.appendChild(chip);
  }

  // "+ tag" button + dropdown
  const wrap = document.createElement('div');
  wrap.className = 'url-add-tag-wrap';

  const addBtn = document.createElement('button');
  addBtn.className = 'url-add-tag-btn';
  addBtn.textContent = '+ tag';

  const dropdown = document.createElement('div');
  dropdown.className = 'url-tag-dropdown hidden';

  const searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.className = 'url-tag-search';
  searchInput.placeholder = 'Search or create…';

  const options = document.createElement('div');
  options.className = 'url-tag-options';

  dropdown.append(searchInput, options);
  wrap.append(addBtn, dropdown);
  row.appendChild(wrap);

  addBtn.addEventListener('click', e => {
    e.stopPropagation();
    // Close any other open dropdown first
    document.querySelectorAll('.url-tag-dropdown:not(.hidden)').forEach(d => {
      if (d !== dropdown) d.classList.add('hidden');
    });
    const wasHidden = dropdown.classList.contains('hidden');
    dropdown.classList.toggle('hidden');
    if (wasHidden) {
      // Position fixed relative to viewport so overflow-y:auto containers don't clip it
      const rect = addBtn.getBoundingClientRect();
      dropdown.style.top = `${rect.bottom + 4}px`;
      dropdown.style.left = `${rect.left}px`;
      searchInput.value = '';
      populateTagOptions(options, url, '');
      searchInput.focus();
    }
  });

  searchInput.addEventListener('input', () => populateTagOptions(options, url, searchInput.value));
  searchInput.addEventListener('keydown', e => { if (e.key === 'Escape') dropdown.classList.add('hidden'); });

  return row;
}

function populateTagOptions(container, url, query) {
  container.innerHTML = '';
  const q = query.trim().toLowerCase();
  const candidates = sortByName(state.tags).filter(t =>
    !url.tagIds.includes(t.id) && t.name.toLowerCase().includes(q)
  );

  for (const tag of candidates) {
    const color = getEffectiveColor(tag, state.indexes?.tagsById || state.tags) || '#d1d5db';
    const opt = document.createElement('div');
    opt.className = 'url-tag-option';

    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = color;

    opt.append(dot, document.createTextNode(tag.name));
    opt.addEventListener('click', () => addTagToUrl(url.id, tag.id));
    container.appendChild(opt);
  }

  const exactMatch = state.tags.some(t => t.name.toLowerCase() === q);
  if (q && !exactMatch) {
    const createOpt = document.createElement('div');
    createOpt.className = 'url-tag-option create-opt';
    createOpt.textContent = `+ Create "${query}"`;
    createOpt.addEventListener('click', async () => {
      const newTag = await createTag({ name: query.trim() });
      state.tags.push(newTag);
      await addTagToUrl(url.id, newTag.id);
    });
    container.appendChild(createOpt);
  }

  if (candidates.length === 0 && !q) {
    container.innerHTML = '<div class="url-tag-empty">No more tags to add.</div>';
  }
}

function getOpenTagIds() {
  return [...document.querySelectorAll('.tree-tag.open')].map(el => el.dataset.tagId);
}

function restoreOpenTagIds(ids) {
  for (const id of ids) {
    const el = [...document.querySelectorAll('.tree-tag')]
      .find(node => node.dataset.tagId === id);
    if (el) el.classList.add('open');
  }
}

async function addTagToUrl(urlId, tagId) {
  const url = state.indexes?.urlsById.get(urlId) || state.urls.find(u => u.id === urlId);
  if (!url || url.tagIds.includes(tagId)) return;
  const openIds = getOpenTagIds();
  await updateUrlTags(urlId, [...url.tagIds, tagId]);
  state = await getAllData();
  renderTree($('tree-search').value);
  await renderOpenTabs($('windows-search')?.value || '');
  // Restore previous open state and also expand the tag the URL was just added to
  restoreOpenTagIds([...openIds, tagId]);
}

async function removeTagFromUrl(urlId, tagId) {
  const url = state.indexes?.urlsById.get(urlId) || state.urls.find(u => u.id === urlId);
  if (!url) return;
  const openIds = getOpenTagIds();
  await updateUrlTags(urlId, url.tagIds.filter(id => id !== tagId));
  state = await getAllData();
  renderTree($('tree-search').value);
  await renderOpenTabs($('windows-search')?.value || '');
  restoreOpenTagIds(openIds);
}

async function setUrlReadStatus(urlId, toRead) {
  const openIds = getOpenTagIds();
  await updateUrlReadStatus(urlId, toRead);
  state = await getAllData();
  renderTree($('tree-search').value);
  await renderOpenTabs($('windows-search')?.value || '');
  restoreOpenTagIds(openIds);
}

function countLabel(urlCount, childCount) {
  const parts = [];
  if (urlCount > 0) parts.push(`${urlCount} url${urlCount !== 1 ? 's' : ''}`);
  if (childCount > 0) parts.push(`${childCount} subtag${childCount !== 1 ? 's' : ''}`);
  return parts.join(', ') || '—';
}

function urlMatches(url, q) {
  const tagNames = url.tagIds.map(id => state.indexes?.tagsById.get(id)?.name || '');
  const readState = url.toRead === false ? 'read' : 'to read unread';
  const haystack = [url.title, url.url, formatDate(url.addedAt), readState, ...tagNames]
    .join(' ')
    .toLowerCase();
  return haystack.includes(q);
}

$('tree-search').addEventListener('input', e => renderTree(e.target.value));

// ── Tag Manager ───────────────────────────────────────────────────────────────

function renderTagList(filterQ = '') {
  const list = $('tags-list');
  list.innerHTML = '';
  const q = filterQ.trim().toLowerCase();
  const roots = getRoots(state.tags);

  if (state.tags.length === 0) {
    list.innerHTML = '<div style="padding:10px;color:var(--muted);font-size:12px;">No tags found.</div>';
    return;
  }

  for (const tag of roots) {
    const el = renderManageTagNode(tag, new Set(), q);
    if (el) list.appendChild(el);
  }

  if (!list.children.length) {
    list.innerHTML = '<div style="padding:10px;color:var(--muted);font-size:12px;">No tags found.</div>';
  }
}

function renderManageTagNode(tag, ancestorIds, q = '') {
  if (ancestorIds.has(tag.id)) return null;

  const children = getChildren(tag.id, state.indexes || state.tags);
  const childEls = [];
  const nextAncestors = new Set([...ancestorIds, tag.id]);
  for (const child of children) {
    const childEl = renderManageTagNode(child, nextAncestors, q);
    if (childEl) childEls.push(childEl);
  }

  const selfMatches = !q || tag.name.toLowerCase().includes(q);
  if (q && !selfMatches && childEls.length === 0) return null;

  const color = getEffectiveColor(tag, state.indexes?.tagsById || state.tags) || '#d1d5db';
  const wrapper = document.createElement('div');
  wrapper.className = 'tag-list-node open';
  wrapper.dataset.tagId = tag.id;

  const item = document.createElement('div');
  item.className = `tag-list-item${tag.id === selectedTagId ? ' selected' : ''}`;
  item.dataset.id = tag.id;
  item.innerHTML = `
    <span class="chevron">${children.length ? '▶' : ''}</span>
    <span class="dot" style="background:${color}"></span>
    <span class="tag-list-name">${escapeHtml(tag.name)}</span>
    <button class="tag-list-child" title="Add child tag" data-id="${tag.id}">+</button>
  `;
  item.addEventListener('click', () => openEditor(tag.id));
  item.querySelector('.chevron')?.addEventListener('click', e => {
    e.stopPropagation();
    wrapper.classList.toggle('open');
  });
  item.querySelector('.tag-list-child')?.addEventListener('click', e => {
    e.stopPropagation();
    openNewTagForm([tag.id]);
  });
  wrapper.appendChild(item);

  if (childEls.length) {
    const childrenEl = document.createElement('div');
    childrenEl.className = 'tag-list-children';
    childEls.forEach(childEl => childrenEl.appendChild(childEl));
    wrapper.appendChild(childrenEl);
  }

  return wrapper;
}

$('tags-search').addEventListener('input', e => renderTagList(e.target.value));

// ── Ignored URLs ──────────────────────────────────────────────────────────────

function renderIgnoredList(filterQ = '') {
  const list = $('ignored-list');
  if (!list) return;
  list.innerHTML = '';

  const q = filterQ.trim().toLowerCase();
  const ignoredUrls = (state.ignoredUrls || []).filter(url => {
    if (!q) return true;
    return [url.title, url.url, formatDate(url.ignoredAt)].join(' ').toLowerCase().includes(q);
  });

  if (!ignoredUrls.length) {
    list.innerHTML = '<div class="empty-tree">No ignored URLs.</div>';
    return;
  }

  for (const url of ignoredUrls) list.appendChild(renderIgnoredItem(url));
}

function renderIgnoredItem(url) {
  const item = document.createElement('div');
  item.className = 'ignored-item';

  const favicon = document.createElement('img');
  favicon.src = url.favicon || '';
  favicon.alt = '';
  favicon.width = 14;
  favicon.height = 14;
  favicon.onerror = () => { favicon.style.visibility = 'hidden'; };

  const title = document.createElement('a');
  title.className = 'ignored-title';
  title.href = url.url;
  title.target = '_blank';
  title.rel = 'noopener noreferrer';
  title.textContent = url.title || url.url;
  title.title = url.title || url.url;

  const href = document.createElement('span');
  href.className = 'ignored-href';
  href.textContent = url.url;

  const date = document.createElement('span');
  date.className = 'ignored-date';
  date.textContent = formatDate(url.ignoredAt);

  const remove = document.createElement('button');
  remove.className = 'btn-secondary ignored-remove';
  remove.textContent = 'Remove';
  remove.addEventListener('click', async () => {
    await unignoreUrl(url.url);
    state = await getAllData();
    renderIgnoredList($('ignored-search').value);
  });

  item.append(favicon, title, href, date, remove);
  return item;
}

$('ignored-search').addEventListener('input', e => renderIgnoredList(e.target.value));

function bindTagManager() {
  $('new-tag-btn').addEventListener('click', () => openNewTagForm());
  $('editor-child').addEventListener('click', () => {
    if (selectedTagId) openNewTagForm([selectedTagId]);
  });
  $('editor-parent').addEventListener('click', createParentForSelectedTag);
  $('editor-rename').addEventListener('click', renameSelectedTag);
  $('editor-tree-expanded').querySelectorAll('button').forEach(button => {
    button.addEventListener('click', () => setEditorTreeExpanded(button.dataset.expanded === 'true'));
  });
  $('editor-save').addEventListener('click', saveTag);
  $('editor-delete').addEventListener('click', deleteSelectedTag);
  $('editor-merge').addEventListener('click', toggleMergePanel);
  $('merge-confirm').addEventListener('click', confirmMerge);
  $('merge-cancel').addEventListener('click', () => $('merge-panel').classList.add('hidden'));
}

// ── Editor ────────────────────────────────────────────────────────────────────

function openEditor(tagId) {
  selectedTagId = tagId;
  const tag = state.indexes?.tagsById.get(tagId) || state.tags.find(t => t.id === tagId);
  if (!tag) return;

  $('editor-placeholder').classList.add('hidden');
  $('editor-form').classList.remove('hidden');
  $('editor-rename').classList.remove('hidden');
  $('editor-child').classList.remove('hidden');
  $('editor-parent').classList.remove('hidden');
  $('merge-panel').classList.add('hidden');

  $('editor-name').value = tag.name;
  setEditorTreeExpanded(tag.treeExpanded === true);

  renderColorPicker(tag.color);
  renderParentPicker(tag);
  renderChildPicker(tag);
  bindRelationshipPickerState(tag.id);
  renderTagList();
  populateMergeTarget(tagId);
}

function openNewTagForm(parentIds = []) {
  selectedTagId = null;
  $('editor-placeholder').classList.add('hidden');
  $('editor-form').classList.remove('hidden');
  $('editor-rename').classList.add('hidden');
  $('editor-child').classList.add('hidden');
  $('editor-parent').classList.add('hidden');
  $('merge-panel').classList.add('hidden');
  $('editor-name').value = '';
  setEditorTreeExpanded(false);

  renderColorPicker(null);
  renderParentPicker(null, parentIds);
  renderChildPicker(null);
  renderTagList();
}

function renderColorPicker(selectedColor) {
  const picker = $('color-picker');
  picker.innerHTML = '';

  const noneEl = document.createElement('div');
  noneEl.className = `color-swatch no-color${selectedColor === null ? ' selected' : ''}`;
  noneEl.title = 'No color (inherit from parent)';
  noneEl.textContent = '∅';
  noneEl.dataset.color = '';
  noneEl.addEventListener('click', () => selectColor(null, picker));
  picker.appendChild(noneEl);

  for (const c of COLORS) {
    const swatch = document.createElement('div');
    swatch.className = `color-swatch${selectedColor === c.value ? ' selected' : ''}`;
    swatch.style.background = c.value;
    swatch.title = c.label;
    swatch.dataset.color = c.value;
    swatch.addEventListener('click', () => selectColor(c.value, picker));
    picker.appendChild(swatch);
  }
}

function selectColor(value, picker) {
  picker.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('selected'));
  const target = value === null
    ? picker.querySelector('.no-color')
    : picker.querySelector(`[data-color="${value}"]`);
  target?.classList.add('selected');
}

function getSelectedColor() {
  const selected = $('color-picker').querySelector('.color-swatch.selected');
  if (!selected) return null;
  return selected.dataset.color || null;
}

function setEditorTreeExpanded(expanded) {
  $('editor-tree-expanded').querySelectorAll('button').forEach(button => {
    button.classList.toggle('active', button.dataset.expanded === String(Boolean(expanded)));
  });
}

function getEditorTreeExpanded() {
  return Boolean($('editor-tree-expanded').querySelector('[data-expanded="true"].active'));
}

function renderParentPicker(editingTag, selectedParentIds = []) {
  const picker = $('parent-picker');
  picker.innerHTML = '';

  const candidates = sortByName(state.tags);

  if (candidates.length === 0) {
    picker.innerHTML = '<div style="padding:4px 6px;color:var(--muted);font-size:12px;">No available parent tags.</div>';
    return;
  }

  for (const tag of candidates) {
    const color = getEffectiveColor(tag, state.indexes?.tagsById || state.tags) || '#d1d5db';
    const checked = editingTag?.parentIds.includes(tag.id) ?? selectedParentIds.includes(tag.id);
    const forbidden = editingTag
      ? relationshipWouldCreateLoop(editingTag.id, [tag.id], getSelectedChildIds())
      : false;
    const row = document.createElement('div');
    row.className = `relationship-option${forbidden ? ' disabled' : ''}`;
    const uid = `parent-${tag.id}`;
    row.innerHTML = `
      <label for="${uid}" title="${forbidden ? 'Cannot choose this parent because it would create a loop' : ''}">
        <input type="checkbox" id="${uid}" value="${tag.id}"${checked ? ' checked' : ''}${forbidden ? ' disabled' : ''}>
        <span class="dot" style="background:${color}"></span>
        ${escapeHtml(tag.name)}
      </label>
    `;
    picker.appendChild(row);
  }
}

function getSelectedParentIds() {
  return [...$('parent-picker').querySelectorAll('input[type="checkbox"]:checked')]
    .map(cb => cb.value);
}

function renderChildPicker(editingTag) {
  const picker = $('child-picker');
  picker.innerHTML = '';

  if (!editingTag) {
    picker.innerHTML = '<div class="relationship-empty">Save the tag before assigning children.</div>';
    return;
  }

  const candidates = sortByName(state.tags);
  if (candidates.length <= 1) {
    picker.innerHTML = '<div class="relationship-empty">No available child tags.</div>';
    return;
  }

  for (const tag of candidates) {
    const color = getEffectiveColor(tag, state.indexes?.tagsById || state.tags) || '#d1d5db';
    const checked = tag.parentIds.includes(editingTag.id);
    const forbidden = relationshipWouldCreateLoop(editingTag.id, getSelectedParentIds(), [tag.id]);
    const row = document.createElement('div');
    row.className = `relationship-option${forbidden ? ' disabled' : ''}`;
    const uid = `child-${tag.id}`;
    row.innerHTML = `
      <label for="${uid}" title="${forbidden ? 'Cannot choose this child because it would create a loop' : ''}">
        <input type="checkbox" id="${uid}" value="${tag.id}"${checked ? ' checked' : ''}${forbidden ? ' disabled' : ''}>
        <span class="dot" style="background:${color}"></span>
        ${escapeHtml(tag.name)}
      </label>
    `;
    picker.appendChild(row);
  }
}

function getSelectedChildIds() {
  return [...$('child-picker').querySelectorAll('input[type="checkbox"]:checked')]
    .map(cb => cb.value);
}

function bindRelationshipPickerState(tagId) {
  const update = () => syncRelationshipPickerDisabled(tagId);
  $('parent-picker').querySelectorAll('input[type="checkbox"]').forEach(input => input.addEventListener('change', update));
  $('child-picker').querySelectorAll('input[type="checkbox"]').forEach(input => input.addEventListener('change', update));
  update();
}

function syncRelationshipPickerDisabled(tagId) {
  const selectedParentIds = getSelectedParentIds();
  const selectedChildIds = getSelectedChildIds();

  $('parent-picker').querySelectorAll('input[type="checkbox"]').forEach(input => {
    const checked = input.checked;
    const parentIds = checked ? selectedParentIds : [...selectedParentIds, input.value];
    setRelationshipDisabled(input, !checked && relationshipWouldCreateLoop(tagId, parentIds, selectedChildIds), 'Cannot choose this parent because it would create a loop');
  });

  $('child-picker').querySelectorAll('input[type="checkbox"]').forEach(input => {
    const checked = input.checked;
    const childIds = checked ? selectedChildIds : [...selectedChildIds, input.value];
    setRelationshipDisabled(input, !checked && relationshipWouldCreateLoop(tagId, selectedParentIds, childIds), 'Cannot choose this child because it would create a loop');
  });
}

function setRelationshipDisabled(input, disabled, title) {
  input.disabled = disabled;
  const row = input.closest('.relationship-option');
  const label = input.closest('label');
  row?.classList.toggle('disabled', disabled);
  if (label) label.title = disabled ? title : '';
}

async function saveTag() {
  const name = $('editor-name').value.trim();
  if (!name) { $('editor-name').focus(); return; }

  const color = getSelectedColor();
  const treeExpanded = getEditorTreeExpanded();
  const parentIds = getSelectedParentIds();
  const childIds = selectedTagId ? getSelectedChildIds() : [];

  try {
    if (selectedTagId) {
      validateProjectedRelationships(selectedTagId, parentIds, childIds);
      await updateTag(selectedTagId, { name, color, treeExpanded, parentIds });
      await saveChildRelationships(selectedTagId, childIds);
    } else {
      const newTag = await createTag({ name, color, treeExpanded, parentIds });
      selectedTagId = newTag.id;
    }
    state = await getAllData();
    renderTree($('tree-search').value);
    renderTagList($('tags-search').value);
    openEditor(selectedTagId);
  } catch (e) {
    showToast(e.message, 'error');
  }
}

async function renameSelectedTag() {
  if (!selectedTagId) return;
  const tag = state.indexes?.tagsById.get(selectedTagId) || state.tags.find(t => t.id === selectedTagId);
  if (!tag) return;

  const name = await promptDialog({
    title: 'Rename tag',
    message: `Rename "${tag.name}".`,
    placeholder: 'Tag name',
    confirmLabel: 'Rename',
    initialValue: tag.name,
  });
  if (!name?.trim() || name.trim() === tag.name) return;

  try {
    await updateTag(tag.id, { name: name.trim() });
    state = await getAllData();
    renderTree($('tree-search').value);
    renderTagList($('tags-search').value);
    openEditor(tag.id);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

function relationshipWouldCreateLoop(tagId, parentIds, childIds) {
  try {
    validateProjectedRelationships(tagId, parentIds, childIds);
    return false;
  } catch {
    return true;
  }
}

function validateProjectedRelationships(tagId, parentIds, childIds) {
  if (parentIds.includes(tagId) || childIds.includes(tagId)) {
    throw new Error('A tag cannot be its own parent or child');
  }

  const projected = state.tags.map(tag => {
    if (tag.id === tagId) return { ...tag, parentIds: [...parentIds] };
    const nextParentIds = new Set(tag.parentIds);
    if (childIds.includes(tag.id)) nextParentIds.add(tagId);
    else nextParentIds.delete(tagId);
    return { ...tag, parentIds: [...nextParentIds] };
  });

  for (const tag of projected) {
    if (tag.parentIds.includes(tag.id)) throw new Error(`"${tag.name}" cannot be its own parent`);
    for (const parentId of tag.parentIds) {
      if (wouldCreateCycle(tag.id, parentId, projected)) {
        throw new Error('This parent/child selection would create a loop');
      }
    }
  }
}

async function saveChildRelationships(tagId, childIds) {
  const selectedChildren = new Set(childIds);
  const updates = [];
  for (const tag of state.tags) {
    if (tag.id === tagId) continue;
    const isChild = tag.parentIds.includes(tagId);
    const shouldBeChild = selectedChildren.has(tag.id);
    if (isChild === shouldBeChild) continue;

    const parentIds = shouldBeChild
      ? [...tag.parentIds, tagId]
      : tag.parentIds.filter(parentId => parentId !== tagId);
    updates.push(updateTag(tag.id, { parentIds }));
  }
  await Promise.all(updates);
}

async function createParentForSelectedTag() {
  if (!selectedTagId) return;
  const child = state.indexes?.tagsById.get(selectedTagId) || state.tags.find(t => t.id === selectedTagId);
  if (!child) return;

  const name = await promptDialog({
    title: 'New parent tag',
    message: `Create a new parent tag for "${child.name}".`,
    placeholder: 'Parent tag name',
  });
  if (!name?.trim()) return;

  try {
    const parent = await createTag({ name: name.trim() });
    await updateTag(child.id, { parentIds: [...child.parentIds, parent.id] });
    state = await getAllData();
    renderTree($('tree-search').value);
    renderTagList($('tags-search').value);
    openEditor(child.id);
  } catch (error) {
    showToast(error.message, 'error');
  }
}

async function deleteSelectedTag() {
  if (!selectedTagId) return;
  const tag = state.indexes?.tagsById.get(selectedTagId) || state.tags.find(t => t.id === selectedTagId);
  const confirmed = await confirmDialog({
    title: 'Delete tag',
    message: `Delete "${tag?.name}"? URLs and child tags will not be deleted; only this tag will be removed.`,
    confirmLabel: 'Delete',
    danger: true,
  });
  if (!confirmed) return;

  await deleteTag(selectedTagId);
  state = await getAllData();
  selectedTagId = null;

  $('editor-form').classList.add('hidden');
  $('editor-placeholder').classList.remove('hidden');
  renderTree($('tree-search').value);
  renderTagList($('tags-search').value);
}

// ── Merge ─────────────────────────────────────────────────────────────────────

function toggleMergePanel() {
  const panel = $('merge-panel');
  panel.classList.toggle('hidden');
}

function populateMergeTarget(excludeId) {
  const select = $('merge-target');
  select.innerHTML = '';
  for (const tag of sortByName(state.tags)) {
    if (tag.id === excludeId) continue;
    const opt = document.createElement('option');
    opt.value = tag.id;
    opt.textContent = tag.name;
    select.appendChild(opt);
  }
}

async function confirmMerge() {
  if (!selectedTagId) return;
  const targetId = $('merge-target').value;
  if (!targetId) return;

  const source = state.indexes?.tagsById.get(selectedTagId) || state.tags.find(t => t.id === selectedTagId);
  const target = state.indexes?.tagsById.get(targetId) || state.tags.find(t => t.id === targetId);
  const confirmed = await confirmDialog({
    title: 'Merge tags',
    message: `Merge "${source?.name}" into "${target?.name}"? This cannot be undone.`,
    confirmLabel: 'Merge',
    danger: true,
  });
  if (!confirmed) return;

  await mergeTags(selectedTagId, targetId);
  state = await getAllData();
  selectedTagId = null;

  $('editor-form').classList.add('hidden');
  $('editor-placeholder').classList.remove('hidden');
  renderTree($('tree-search').value);
  renderTagList($('tags-search').value);
}

// ── Import / Export ───────────────────────────────────────────────────────────

function bindDataTools() {
  $('export-json').addEventListener('click', exportJsonBackup);
  $('import-json').addEventListener('click', () => $('import-json-file').click());
  $('import-json-file').addEventListener('change', importJsonBackup);
}

async function exportJsonBackup() {
  try {
    const backup = await exportBackup();
    downloadJson(backup, `branchmarks-backup-${dateStamp()}.json`);
  } catch (error) {
    showToast(`Export failed: ${error.message}`, 'error');
  }
}

async function importJsonBackup(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;

  try {
    const backup = JSON.parse(await file.text());
    if (!Array.isArray(backup.tags) || !Array.isArray(backup.urls)) {
      throw new Error('Backup must include tags and urls arrays');
    }
    const confirmed = await confirmDialog({
      title: 'Import backup',
      message: 'Replace your current Branchmarks data with this JSON backup?',
      confirmLabel: 'Replace',
      danger: true,
    });
    if (!confirmed) return;
    state = await replaceAllData({ tags: backup.tags, urls: backup.urls, ignoredUrls: backup.ignoredUrls || [] });
    selectedTagId = null;
    renderTree($('tree-search').value);
    renderTagList($('tags-search').value);
    renderIgnoredList($('ignored-search').value);
  } catch (error) {
    showToast(`Import failed: ${error.message}`, 'error');
  }
}

function downloadJson(value, filename) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function dateStamp() {
  return new Date().toISOString().slice(0, 10);
}

// ── In-app Feedback ───────────────────────────────────────────────────────────

function ensureDialogStyles() {
  if (document.getElementById('branchmarks-dialog-style')) return;
  const style = document.createElement('style');
  style.id = 'branchmarks-dialog-style';
  style.textContent = `
    .bm-dialog-backdrop {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(15, 23, 42, .28);
      z-index: 2000;
    }
    .bm-dialog {
      width: min(420px, calc(100vw - 32px));
      padding: 18px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--bg);
      box-shadow: 0 18px 48px rgba(15, 23, 42, .2);
    }
    .bm-dialog h2 {
      margin: 0 0 8px;
      font-size: 16px;
      line-height: 1.3;
    }
    .bm-dialog p {
      margin: 0 0 14px;
      color: var(--muted);
      font-size: 13px;
      line-height: 1.45;
    }
    .bm-dialog input {
      width: 100%;
      margin-bottom: 14px;
      padding: 8px 10px;
      border: 1px solid var(--border);
      border-radius: var(--radius);
      font: inherit;
    }
    .bm-dialog-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
    }
    #bm-toast {
      position: fixed;
      right: 18px;
      bottom: 18px;
      max-width: 360px;
      padding: 10px 12px;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--bg);
      color: var(--text);
      box-shadow: 0 12px 32px rgba(15, 23, 42, .18);
      z-index: 2100;
      font-size: 13px;
    }
    #bm-toast.error {
      border-color: #fecaca;
      background: #fef2f2;
      color: #991b1b;
    }
  `;
  document.head.appendChild(style);
}

function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return dialog({ title, message, confirmLabel, danger, kind: 'confirm' });
}

function promptDialog({ title, message, placeholder = '', confirmLabel = 'Create', initialValue = '' }) {
  return dialog({ title, message, placeholder, confirmLabel, initialValue, kind: 'prompt' });
}

function dialog({ title, message, placeholder, confirmLabel, initialValue = '', danger = false, kind }) {
  ensureDialogStyles();
  return new Promise(resolve => {
    const backdrop = document.createElement('div');
    backdrop.className = 'bm-dialog-backdrop';
    const panel = document.createElement('div');
    panel.className = 'bm-dialog';

    const heading = document.createElement('h2');
    heading.textContent = title;
    const body = document.createElement('p');
    body.textContent = message;

    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = placeholder || '';
    input.value = initialValue;
    input.classList.toggle('hidden', kind !== 'prompt');

    const actions = document.createElement('div');
    actions.className = 'bm-dialog-actions';
    const cancel = document.createElement('button');
    cancel.className = 'btn-secondary';
    cancel.textContent = 'Cancel';
    const confirm = document.createElement('button');
    confirm.className = danger ? 'btn-danger' : 'btn-primary';
    confirm.textContent = confirmLabel;

    actions.append(cancel, confirm);
    panel.append(heading, body, input, actions);
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);

    const close = value => {
      backdrop.remove();
      resolve(value);
    };
    cancel.addEventListener('click', () => close(kind === 'prompt' ? null : false));
    confirm.addEventListener('click', () => close(kind === 'prompt' ? input.value.trim() : true));
    backdrop.addEventListener('click', event => {
      if (event.target === backdrop) close(kind === 'prompt' ? null : false);
    });
    panel.addEventListener('keydown', event => {
      if (event.key === 'Escape') close(kind === 'prompt' ? null : false);
      if (event.key === 'Enter') close(kind === 'prompt' ? input.value.trim() : true);
    });
    if (kind === 'prompt') {
      input.focus();
      input.select();
    } else {
      confirm.focus();
    }
  });
}

function showToast(message, variant = 'info') {
  ensureDialogStyles();
  document.getElementById('bm-toast')?.remove();
  const toast = document.createElement('div');
  toast.id = 'bm-toast';
  toast.className = variant;
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4500);
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDate(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function escapeHtml(str) {
  if (!str) return '';
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

init().catch(error => {
  console.error('Branchmarks manager failed to initialize:', error);
  const container = $('tree-container');
  if (container) {
    container.innerHTML = `<div class="empty-tree">Branchmarks failed to load: ${escapeHtml(error.message || String(error))}</div>`;
  }
});

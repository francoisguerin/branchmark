import {
  getAllData, createTag, updateTag, deleteTag, mergeTags, updateUrlTags,
  getEffectiveColor, getRoots, getChildren, sortByName,
  getDescendants, wouldCreateCycle
} from '../shared/storage.js';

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

let state = { tags: [], urls: [] };
let selectedTagId = null; // tag being edited

// ── Bootstrap ─────────────────────────────────────────────────────────────────

async function init() {
  state = await getAllData();
  bindTabSwitcher();
  renderTree();
  renderTagList();
  bindTagManager();

  // Close any open inline tag dropdown when clicking outside
  document.addEventListener('click', e => {
    if (!e.target.closest('.url-add-tag-wrap')) {
      document.querySelectorAll('.url-tag-dropdown:not(.hidden)')
        .forEach(d => d.classList.add('hidden'));
    }
  });
}

// ── Tab switcher ──────────────────────────────────────────────────────────────

function bindTabSwitcher() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
      btn.classList.add('active');
      $(`view-${btn.dataset.tab}`).classList.add('active');
    });
  });
}

// ── Tree View ─────────────────────────────────────────────────────────────────

function renderTree(filter = '') {
  const container = $('tree-container');
  const untaggedSection = $('untagged-section');
  container.innerHTML = '';
  untaggedSection.innerHTML = '';

  const q = filter.toLowerCase();
  const { tags, urls } = state;

  if (tags.length === 0 && urls.length === 0) {
    container.innerHTML = '<div class="empty-tree">No bookmarks yet. Track a page using the extension popup.</div>';
    return;
  }

  const roots = getRoots(tags);
  for (const tag of roots) {
    const el = renderTagNode(tag, 0, new Set());
    if (el) container.appendChild(el);
  }

  // Untagged URLs
  const untagged = urls.filter(u => u.tagIds.length === 0);
  if (untagged.length > 0) {
    const header = document.createElement('div');
    header.className = 'untagged-header';
    header.textContent = `Untagged (${untagged.length})`;
    untaggedSection.appendChild(header);
    untaggedSection.appendChild(renderUrlList(untagged));
  }

  // Apply filter after rendering
  if (q) applyFilter(q);
}

function renderTagNode(tag, depth, ancestorIds) {
  if (ancestorIds.has(tag.id)) return null; // cycle guard

  const { tags, urls } = state;
  const children = getChildren(tag.id, tags);
  const tagUrls = urls.filter(u => u.tagIds.includes(tag.id));
  const color = getEffectiveColor(tag, tags) || '#d1d5db';
  const isLeaf = children.length === 0 && tagUrls.length === 0;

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

  if (tagUrls.length > 0) {
    childrenEl.appendChild(renderUrlList(tagUrls));
  }

  const nextAncestors = new Set([...ancestorIds, tag.id]);
  for (const child of children) {
    const childEl = renderTagNode(child, depth + 1, nextAncestors);
    if (childEl) childrenEl.appendChild(childEl);
  }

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

  const info = document.createElement('div');
  info.className = 'url-info';

  const title = document.createElement('a');
  title.className = 'url-title';
  title.href = url.url;
  title.target = '_blank';
  title.title = url.title || url.url;
  title.textContent = url.title || url.url;

  const href = document.createElement('span');
  href.className = 'url-href';
  href.textContent = url.url;

  const date = document.createElement('span');
  date.className = 'url-date';
  date.textContent = formatDate(url.addedAt);

  info.append(title, href, date, renderUrlTagRow(url));
  item.append(favicon, info);
  return item;
}

function renderUrlTagRow(url) {
  const row = document.createElement('div');
  row.className = 'url-tag-row';

  // Chips for existing tags
  for (const tagId of url.tagIds) {
    const tag = state.tags.find(t => t.id === tagId);
    if (!tag) continue;
    const color = getEffectiveColor(tag, state.tags) || '#d1d5db';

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
    const color = getEffectiveColor(tag, state.tags) || '#d1d5db';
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
    const el = document.querySelector(`.tree-tag[data-tag-id="${id}"]`);
    if (el) el.classList.add('open');
  }
}

async function addTagToUrl(urlId, tagId) {
  const url = state.urls.find(u => u.id === urlId);
  if (!url || url.tagIds.includes(tagId)) return;
  const openIds = getOpenTagIds();
  await updateUrlTags(urlId, [...url.tagIds, tagId]);
  state = await getAllData();
  renderTree($('tree-search').value);
  // Restore previous open state and also expand the tag the URL was just added to
  restoreOpenTagIds([...openIds, tagId]);
}

async function removeTagFromUrl(urlId, tagId) {
  const url = state.urls.find(u => u.id === urlId);
  if (!url) return;
  const openIds = getOpenTagIds();
  await updateUrlTags(urlId, url.tagIds.filter(id => id !== tagId));
  state = await getAllData();
  renderTree($('tree-search').value);
  restoreOpenTagIds(openIds);
}

function countLabel(urlCount, childCount) {
  const parts = [];
  if (urlCount > 0) parts.push(`${urlCount} url${urlCount !== 1 ? 's' : ''}`);
  if (childCount > 0) parts.push(`${childCount} subtag${childCount !== 1 ? 's' : ''}`);
  return parts.join(', ') || '—';
}

function applyFilter(q) {
  const container = $('tree-container');
  container.querySelectorAll('.tree-tag').forEach(el => {
    const name = el.querySelector('.tag-name')?.textContent.toLowerCase() || '';
    const urlTitles = [...el.querySelectorAll('.url-title')].map(a => a.textContent.toLowerCase());
    const urlHrefs = [...el.querySelectorAll('.url-href')].map(s => s.textContent.toLowerCase());
    const matches = name.includes(q) || urlTitles.some(t => t.includes(q)) || urlHrefs.some(h => h.includes(q));
    el.style.display = matches ? '' : 'none';
    if (matches) el.classList.add('open');
  });
}

$('tree-search').addEventListener('input', e => renderTree(e.target.value));

// ── Tag Manager ───────────────────────────────────────────────────────────────

function renderTagList(filterQ = '') {
  const list = $('tags-list');
  list.innerHTML = '';
  const q = filterQ.toLowerCase();
  const filtered = sortByName(state.tags).filter(t => t.name.toLowerCase().includes(q));

  if (filtered.length === 0) {
    list.innerHTML = '<div style="padding:10px;color:var(--muted);font-size:12px;">No tags found.</div>';
    return;
  }

  for (const tag of filtered) {
    const color = getEffectiveColor(tag, state.tags) || '#d1d5db';
    const item = document.createElement('div');
    item.className = `tag-list-item${tag.id === selectedTagId ? ' selected' : ''}`;
    item.dataset.id = tag.id;
    item.innerHTML = `<span class="dot" style="background:${color}"></span>${escapeHtml(tag.name)}`;
    item.addEventListener('click', () => openEditor(tag.id));
    list.appendChild(item);
  }
}

$('tags-search').addEventListener('input', e => renderTagList(e.target.value));

function bindTagManager() {
  $('new-tag-btn').addEventListener('click', () => openNewTagForm());
  $('editor-save').addEventListener('click', saveTag);
  $('editor-delete').addEventListener('click', deleteSelectedTag);
  $('editor-merge').addEventListener('click', toggleMergePanel);
  $('merge-confirm').addEventListener('click', confirmMerge);
  $('merge-cancel').addEventListener('click', () => $('merge-panel').classList.add('hidden'));
}

// ── Editor ────────────────────────────────────────────────────────────────────

function openEditor(tagId) {
  selectedTagId = tagId;
  const tag = state.tags.find(t => t.id === tagId);
  if (!tag) return;

  $('editor-placeholder').classList.add('hidden');
  $('editor-form').classList.remove('hidden');
  $('merge-panel').classList.add('hidden');

  $('editor-name').value = tag.name;

  renderColorPicker(tag.color);
  renderParentPicker(tag);
  renderTagList();
  populateMergeTarget(tagId);
}

function openNewTagForm() {
  selectedTagId = null;
  $('editor-placeholder').classList.add('hidden');
  $('editor-form').classList.remove('hidden');
  $('merge-panel').classList.add('hidden');
  $('editor-name').value = '';

  renderColorPicker(null);
  renderParentPicker(null);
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

function renderParentPicker(editingTag) {
  const picker = $('parent-picker');
  picker.innerHTML = '';

  // Forbidden: the tag itself + all its descendants (would create cycle)
  const forbidden = new Set();
  if (editingTag) {
    forbidden.add(editingTag.id);
    getDescendants(editingTag.id, state.tags).forEach(id => forbidden.add(id));
  }

  const candidates = sortByName(state.tags).filter(t => !forbidden.has(t.id));

  if (candidates.length === 0) {
    picker.innerHTML = '<div style="padding:4px 6px;color:var(--muted);font-size:12px;">No available parent tags.</div>';
    return;
  }

  for (const tag of candidates) {
    const color = getEffectiveColor(tag, state.tags) || '#d1d5db';
    const checked = editingTag?.parentIds.includes(tag.id) ?? false;
    const row = document.createElement('div');
    row.className = 'parent-option';
    const uid = `parent-${tag.id}`;
    row.innerHTML = `
      <label for="${uid}">
        <input type="checkbox" id="${uid}" value="${tag.id}"${checked ? ' checked' : ''}>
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

async function saveTag() {
  const name = $('editor-name').value.trim();
  if (!name) { $('editor-name').focus(); return; }

  const color = getSelectedColor();
  const parentIds = getSelectedParentIds();

  try {
    if (selectedTagId) {
      await updateTag(selectedTagId, { name, color, parentIds });
    } else {
      const newTag = await createTag({ name, color, parentIds });
      selectedTagId = newTag.id;
    }
    state = await getAllData();
    renderTree($('tree-search').value);
    renderTagList($('tags-search').value);
    openEditor(selectedTagId);
  } catch (e) {
    alert(e.message);
  }
}

async function deleteSelectedTag() {
  if (!selectedTagId) return;
  const tag = state.tags.find(t => t.id === selectedTagId);
  if (!confirm(`Delete tag "${tag?.name}"? URLs and child tags will not be deleted, only this tag will be removed.`)) return;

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

  const source = state.tags.find(t => t.id === selectedTagId);
  const target = state.tags.find(t => t.id === targetId);
  if (!confirm(`Merge "${source?.name}" into "${target?.name}"? This cannot be undone.`)) return;

  await mergeTags(selectedTagId, targetId);
  state = await getAllData();
  selectedTagId = null;

  $('editor-form').classList.add('hidden');
  $('editor-placeholder').classList.remove('hidden');
  renderTree($('tree-search').value);
  renderTagList($('tags-search').value);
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

init();

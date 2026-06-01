import {
  getAllData, getTrackedUrl, trackUrl, updateUrlTags, untrackUrl, createTag,
  getEffectiveColor, sortByName
} from '../shared/storage.js';
import { suggestTags } from '../shared/suggestions.js';

let currentTab = null;
let trackedRecord = null; // null = not tracked
let selectedTagIds = [];  // working set (before tracking, or live if already tracked)
let allTags = [];
let allUrls = [];
let dropdownActiveIndex = -1;

const $ = id => document.getElementById(id);

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab;

  $('favicon').src = tab.favIconUrl || '';
  $('page-title').textContent = tab.title || tab.url;
  $('page-url').textContent = tab.url;

  const data = await getAllData();
  allTags = data.tags;
  allUrls = data.urls;

  trackedRecord = await getTrackedUrl(tab.url);
  if (trackedRecord) {
    selectedTagIds = [...trackedRecord.tagIds];
    $('track-btn').classList.add('hidden');
    $('untrack-btn').classList.remove('hidden');
  }

  renderChips();
  renderSuggestions();
  bindEvents();
}

function renderSuggestions() {
  const suggestions = suggestTags({
    targetUrl: currentTab.url,
    targetTitle: currentTab.title,
    trackedUrls: allUrls,
    allTags,
    excludeTagIds: selectedTagIds,
  });

  const section = $('suggestions');
  const container = $('suggestion-chips');
  container.innerHTML = '';

  if (suggestions.length === 0) {
    section.classList.add('hidden');
    return;
  }

  for (const tag of suggestions) {
    const color = getEffectiveColor(tag, allTags) || '#d1d5db';
    const chip = document.createElement('button');
    chip.className = 'suggestion-chip';
    chip.title = `Add tag "${tag.name}"`;
    chip.innerHTML = `<span class="dot" style="background:${color}"></span>${escapeHtml(tag.name)}`;
    chip.addEventListener('click', () => selectTag(tag.id));
    container.appendChild(chip);
  }

  section.classList.remove('hidden');
}

function renderChips() {
  const container = $('tag-chips');
  container.innerHTML = '';
  for (const id of selectedTagIds) {
    const tag = allTags.find(t => t.id === id);
    if (!tag) continue;
    const color = getEffectiveColor(tag, allTags) || '#d1d5db';
    const chip = document.createElement('div');
    chip.className = 'tag-chip';
    chip.dataset.id = id;
    chip.innerHTML = `
      <span class="dot" style="background:${color}"></span>
      <span>${escapeHtml(tag.name)}</span>
      <button class="remove" data-id="${id}" title="Remove">×</button>
    `;
    container.appendChild(chip);
  }
  container.querySelectorAll('.remove').forEach(btn => {
    btn.addEventListener('click', () => removeTag(btn.dataset.id));
  });
}

function renderDropdown(query) {
  const dropdown = $('tag-dropdown');
  const q = query.trim().toLowerCase();
  const candidates = sortByName(allTags).filter(t =>
    !selectedTagIds.includes(t.id) && t.name.toLowerCase().includes(q)
  );

  dropdown.innerHTML = '';
  dropdownActiveIndex = -1;

  const exactMatch = allTags.some(t => t.name.toLowerCase() === q);

  if (candidates.length === 0 && !q) {
    dropdown.classList.add('hidden');
    return;
  }

  if (candidates.length === 0 && !exactMatch && q) {
    const item = document.createElement('div');
    item.className = 'dropdown-item create-item';
    item.textContent = `+ Create "${query}"`;
    item.addEventListener('click', () => createAndAddTag(query));
    dropdown.appendChild(item);
    dropdown.classList.remove('hidden');
    return;
  }

  for (const tag of candidates) {
    const color = getEffectiveColor(tag, allTags) || '#d1d5db';
    const item = document.createElement('div');
    item.className = 'dropdown-item';
    item.dataset.id = tag.id;
    item.innerHTML = `<span class="dot" style="background:${color}"></span>${escapeHtml(tag.name)}`;
    item.addEventListener('click', () => selectTag(tag.id));
    dropdown.appendChild(item);
  }

  if (q && !exactMatch) {
    const item = document.createElement('div');
    item.className = 'dropdown-item create-item';
    item.textContent = `+ Create "${query}"`;
    item.addEventListener('click', () => createAndAddTag(query));
    dropdown.appendChild(item);
  }

  dropdown.classList.remove('hidden');
}

async function selectTag(tagId) {
  if (selectedTagIds.includes(tagId)) return;
  selectedTagIds.push(tagId);
  $('tag-input').value = '';
  $('tag-dropdown').classList.add('hidden');
  renderChips();
  renderSuggestions();
  if (trackedRecord) await persistTags();
}

async function removeTag(tagId) {
  selectedTagIds = selectedTagIds.filter(id => id !== tagId);
  renderChips();
  renderSuggestions();
  if (trackedRecord) await persistTags();
}

async function createAndAddTag(name) {
  if (!name.trim()) return;
  try {
    const newTag = await createTag({ name: name.trim() });
    allTags.push(newTag);
    $('tag-input').value = '';
    $('tag-dropdown').classList.add('hidden');
    await selectTag(newTag.id);
  } catch (e) {
    console.error(e);
  }
}

async function persistTags() {
  if (!trackedRecord) return;
  await updateUrlTags(trackedRecord.id, selectedTagIds);
}

async function trackPage() {
  trackedRecord = await trackUrl({
    url: currentTab.url,
    title: currentTab.title,
    favicon: currentTab.favIconUrl || '',
    tagIds: selectedTagIds
  });
  $('track-btn').classList.add('hidden');
  $('untrack-btn').classList.remove('hidden');
}

async function untrackPage() {
  if (!trackedRecord) return;
  await untrackUrl(trackedRecord.id);
  trackedRecord = null;
  selectedTagIds = [];
  renderChips();
  $('untrack-btn').classList.add('hidden');
  $('track-btn').classList.remove('hidden');
}

function bindEvents() {
  $('open-tab').addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('tab/tab.html') });
  });

  $('track-btn').addEventListener('click', trackPage);
  $('untrack-btn').addEventListener('click', untrackPage);

  const input = $('tag-input');
  const dropdown = $('tag-dropdown');

  input.addEventListener('input', () => renderDropdown(input.value));
  input.addEventListener('focus', () => { if (input.value || allTags.length) renderDropdown(input.value); });

  input.addEventListener('keydown', e => {
    const items = dropdown.querySelectorAll('.dropdown-item');
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      dropdownActiveIndex = Math.min(dropdownActiveIndex + 1, items.length - 1);
      updateDropdownActive(items);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      dropdownActiveIndex = Math.max(dropdownActiveIndex - 1, -1);
      updateDropdownActive(items);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (dropdownActiveIndex >= 0 && items[dropdownActiveIndex]) {
        items[dropdownActiveIndex].click();
      } else if (input.value.trim()) {
        createAndAddTag(input.value.trim());
      }
    } else if (e.key === 'Escape') {
      dropdown.classList.add('hidden');
    }
  });

  document.addEventListener('click', e => {
    if (!$('tag-input-wrap').contains(e.target)) {
      dropdown.classList.add('hidden');
    }
  });
}

function updateDropdownActive(items) {
  items.forEach((el, i) => el.classList.toggle('active', i === dropdownActiveIndex));
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

init();

const DATA_KEY = 'branchmarkData';
const REPAIR_KEY = 'branchmarkRepair';
const LEGACY_KEYS = ['tags', 'urls'];
const CURRENT_SCHEMA_VERSION = 5;
const LOCK_NAME = 'branchmark-storage';
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

let fallbackLock = Promise.resolve();

function storageGet(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(keys, data => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve(data || {});
    });
  });
}

function storageSet(items) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(items, () => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve();
    });
  });
}

function storageRemove(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.remove(keys, () => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve();
    });
  });
}

async function withWriteLock(task) {
  if (globalThis.navigator?.locks?.request) {
    return navigator.locks.request(LOCK_NAME, { mode: 'exclusive' }, task);
  }

  const run = fallbackLock.then(task, task);
  fallbackLock = run.catch(() => {});
  return run;
}

function emptyDocument() {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    revision: 0,
    updatedAt: Date.now(),
    tagsById: {},
    urlsById: {},
    ignoredUrlsByHref: {},
  };
}

function normalizeName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ');
}

function normalizeNameKey(name) {
  return normalizeName(name).toLocaleLowerCase();
}

function uniqueStrings(values) {
  return [...new Set((values || []).filter(Boolean).map(String))];
}

function sanitizeColor(color) {
  if (!color) return null;
  const value = String(color).trim();
  if (!HEX_COLOR_RE.test(value)) throw new Error(`Invalid tag color: ${value}`);
  return value.toLowerCase();
}

function normalizeTag(input, existingId = crypto.randomUUID()) {
  const name = normalizeName(input?.name);
  if (!name) throw new Error('Tag name is required');
  return {
    id: String(input?.id || existingId),
    name,
    color: sanitizeColor(input?.color),
    treeExpanded: input?.treeExpanded === true,
    parentIds: uniqueStrings(input?.parentIds),
  };
}

function normalizeUrlRecord(input, existingId = crypto.randomUUID()) {
  const url = String(input?.url || '').trim();
  if (!url) throw new Error('URL is required');
  try {
    new URL(url);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }
  return {
    id: String(input?.id || existingId),
    url,
    title: String(input?.title || url),
    favicon: String(input?.favicon || ''),
    addedAt: Number(input?.addedAt) || Date.now(),
    toRead: input?.toRead !== false,
    tagIds: uniqueStrings(input?.tagIds),
  };
}

function normalizeIgnoredUrlRecord(input) {
  const url = String(input?.url || '').trim();
  if (!url) throw new Error('URL is required');
  try {
    new URL(url);
  } catch {
    throw new Error(`Invalid URL: ${url}`);
  }
  return {
    url,
    title: String(input?.title || url),
    favicon: String(input?.favicon || ''),
    ignoredAt: Number(input?.ignoredAt) || Date.now(),
  };
}

function arraysToDocument({ tags = [], urls = [], ignoredUrls = [] }, revision = 0) {
  const doc = emptyDocument();
  doc.revision = revision;

  for (const rawTag of tags) {
    const tag = normalizeTag(rawTag, rawTag?.id);
    if (doc.tagsById[tag.id]) throw new Error(`Duplicate tag id: ${tag.id}`);
    doc.tagsById[tag.id] = tag;
  }

  for (const rawUrl of urls) {
    const url = normalizeUrlRecord(rawUrl, rawUrl?.id);
    if (doc.urlsById[url.id]) throw new Error(`Duplicate URL id: ${url.id}`);
    doc.urlsById[url.id] = url;
  }

  for (const rawIgnored of ignoredUrls) {
    const ignored = normalizeIgnoredUrlRecord(rawIgnored);
    doc.ignoredUrlsByHref[ignored.url] = ignored;
  }

  validateDocument(doc);
  return doc;
}

function documentToArrays(doc) {
  return {
    tags: Object.values(doc.tagsById),
    urls: Object.values(doc.urlsById),
    ignoredUrls: Object.values(doc.ignoredUrlsByHref || {}),
  };
}

function cloneDocument(doc) {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    revision: Number(doc.revision) || 0,
    updatedAt: Number(doc.updatedAt) || Date.now(),
    tagsById: Object.fromEntries(Object.entries(doc.tagsById || {}).map(([id, tag]) => [id, { ...tag, parentIds: [...(tag.parentIds || [])] }])),
    urlsById: Object.fromEntries(Object.entries(doc.urlsById || {}).map(([id, url]) => [id, { ...url, toRead: url.toRead !== false, tagIds: [...(url.tagIds || [])] }])),
    ignoredUrlsByHref: Object.fromEntries(Object.entries(doc.ignoredUrlsByHref || {}).map(([href, url]) => [href, { ...url }])),
  };
}

function migrateDocument(raw, legacy = {}) {
  if (raw?.tagsById && raw.urlsById) {
    const doc = cloneDocument(raw);
    validateDocument(doc);
    return doc;
  }

  if (Array.isArray(legacy.tags) || Array.isArray(legacy.urls)) {
    return arraysToDocument({ tags: legacy.tags || [], urls: legacy.urls || [] });
  }

  return emptyDocument();
}

function repairDocument(raw, legacy = {}, reason = 'Storage repair') {
  const source = raw?.tagsById || raw?.urlsById
    ? {
        tags: Object.values(raw.tagsById || {}),
        urls: Object.values(raw.urlsById || {}),
        ignoredUrls: Object.values(raw.ignoredUrlsByHref || {}),
      }
    : {
        tags: legacy.tags || [],
        urls: legacy.urls || [],
        ignoredUrls: legacy.ignoredUrls || [],
      };
  const doc = emptyDocument();
  const quarantined = [];
  const tagNameKeys = new Set();

  for (const rawTag of source.tags || []) {
    try {
      const tag = normalizeTag(rawTag, rawTag?.id);
      const nameKey = normalizeNameKey(tag.name);
      if (doc.tagsById[tag.id]) throw new Error(`Duplicate tag id: ${tag.id}`);
      if (tagNameKeys.has(nameKey)) throw new Error(`Duplicate tag name: ${tag.name}`);
      doc.tagsById[tag.id] = tag;
      tagNameKeys.add(nameKey);
    } catch (error) {
      quarantined.push({ type: 'tag', reason: error.message, record: rawTag });
    }
  }

  const tagIds = new Set(Object.keys(doc.tagsById));
  for (const tag of Object.values(doc.tagsById)) {
    const before = tag.parentIds;
    tag.parentIds = tag.parentIds.filter(parentId => tagIds.has(parentId) && parentId !== tag.id);
    for (const parentId of before) {
      if (!tag.parentIds.includes(parentId)) {
        quarantined.push({ type: 'tag-parent', reason: 'Removed missing, duplicate, or self parent', record: { tagId: tag.id, parentId } });
      }
    }
  }

  let removedCycleParent = true;
  while (removedCycleParent) {
    removedCycleParent = false;
    const tags = Object.values(doc.tagsById);
    for (const tag of tags) {
      for (const parentId of [...tag.parentIds]) {
        if (wouldCreateCycle(tag.id, parentId, tags)) {
          tag.parentIds = tag.parentIds.filter(id => id !== parentId);
          quarantined.push({ type: 'tag-parent', reason: 'Removed parent that created a cycle', record: { tagId: tag.id, parentId } });
          removedCycleParent = true;
        }
      }
    }
  }

  for (const rawUrl of source.urls || []) {
    try {
      const url = normalizeUrlRecord(rawUrl, rawUrl?.id);
      if (doc.urlsById[url.id]) throw new Error(`Duplicate URL id: ${url.id}`);
      url.tagIds = url.tagIds.filter(tagId => tagIds.has(tagId));
      doc.urlsById[url.id] = url;
    } catch (error) {
      quarantined.push({ type: 'url', reason: error.message, record: rawUrl });
    }
  }

  for (const rawIgnored of source.ignoredUrls || []) {
    try {
      const ignored = normalizeIgnoredUrlRecord(rawIgnored);
      doc.ignoredUrlsByHref[ignored.url] = ignored;
    } catch (error) {
      quarantined.push({ type: 'ignored-url', reason: error.message, record: rawIgnored });
    }
  }

  validateDocument(doc);
  return {
    doc,
    repair: {
      repairedAt: new Date().toISOString(),
      reason,
      quarantined,
      rawBackup: raw || legacy,
    },
  };
}

async function readDocument({ persistMigration = true } = {}) {
  const data = await storageGet([DATA_KEY, ...LEGACY_KEYS]);
  let doc;
  let repair = null;

  try {
    doc = migrateDocument(data[DATA_KEY], data);
  } catch (error) {
    const repaired = repairDocument(data[DATA_KEY], data, error.message);
    doc = repaired.doc;
    repair = repaired.repair;
  }

  if (persistMigration && (repair || data[DATA_KEY]?.schemaVersion !== CURRENT_SCHEMA_VERSION)) {
    await storageSet({ [DATA_KEY]: doc });
    if (repair) await persistRepairReport(repair);
    if (Array.isArray(data.tags) || Array.isArray(data.urls)) await storageRemove(LEGACY_KEYS);
  }

  return doc;
}

async function persistRepairReport(repair) {
  try {
    await storageSet({ [REPAIR_KEY]: repair });
  } catch (error) {
    const compact = {
      ...repair,
      rawBackup: null,
      rawBackupDropped: true,
      rawBackupDropReason: error.message,
    };
    await storageSet({ [REPAIR_KEY]: compact }).catch(() => {});
  }
}

async function writeDocument(doc) {
  validateDocument(doc);
  const next = cloneDocument(doc);
  next.schemaVersion = CURRENT_SCHEMA_VERSION;
  next.revision = (Number(next.revision) || 0) + 1;
  next.updatedAt = Date.now();
  await storageSet({ [DATA_KEY]: next });
  return next;
}

async function mutateDocument(mutator) {
  return withWriteLock(async () => {
    const doc = await readDocument();
    const result = await mutator(doc);
    const saved = await writeDocument(doc);
    return typeof result === 'function' ? result(saved) : result;
  });
}

export async function initializeStorage() {
  await readDocument();
}

export async function getRepairReport() {
  const data = await storageGet(REPAIR_KEY);
  return data[REPAIR_KEY] || null;
}

export async function clearRepairReport() {
  await storageRemove(REPAIR_KEY);
}

export function buildIndexes(tags, urls) {
  const tagsById = new Map(tags.map(tag => [tag.id, tag]));
  const urlsById = new Map(urls.map(url => [url.id, url]));
  const urlsByHref = new Map(urls.map(url => [url.url, url]));
  const childrenByParentId = new Map();
  const urlsByTagId = new Map();

  for (const tag of tags) {
    for (const parentId of tag.parentIds) {
      if (!childrenByParentId.has(parentId)) childrenByParentId.set(parentId, []);
      childrenByParentId.get(parentId).push(tag);
    }
  }

  for (const url of urls) {
    for (const tagId of url.tagIds) {
      if (!urlsByTagId.has(tagId)) urlsByTagId.set(tagId, []);
      urlsByTagId.get(tagId).push(url);
    }
  }

  for (const list of childrenByParentId.values()) list.sort((a, b) => a.name.localeCompare(b.name));

  return { tagsById, urlsById, urlsByHref, childrenByParentId, urlsByTagId };
}

export function validateDocument(doc) {
  const tags = Object.values(doc.tagsById || {});
  const urls = Object.values(doc.urlsById || {});
  const ignoredUrls = Object.values(doc.ignoredUrlsByHref || {});
  const tagIds = new Set(tags.map(t => t.id));
  const names = new Map();

  for (const tag of tags) {
    if (!tag.id) throw new Error('Tag id is required');
    tag.name = normalizeName(tag.name);
    if (!tag.name) throw new Error('Tag name is required');
    tag.color = sanitizeColor(tag.color);
    tag.treeExpanded = tag.treeExpanded === true;
    tag.parentIds = uniqueStrings(tag.parentIds);

    const nameKey = normalizeNameKey(tag.name);
    if (names.has(nameKey) && names.get(nameKey) !== tag.id) {
      throw new Error(`A tag named "${tag.name}" already exists`);
    }
    names.set(nameKey, tag.id);

    if (tag.parentIds.includes(tag.id)) throw new Error(`Tag "${tag.name}" cannot be its own parent`);
    for (const parentId of tag.parentIds) {
      if (!tagIds.has(parentId)) throw new Error(`Tag "${tag.name}" has a missing parent`);
    }
  }

  for (const tag of tags) {
    for (const parentId of tag.parentIds) {
      if (wouldCreateCycle(tag.id, parentId, tags)) {
        throw new Error(`Tag hierarchy contains a cycle involving "${tag.name}"`);
      }
    }
  }

  for (const url of urls) {
    if (!url.id) throw new Error('URL id is required');
    url.url = String(url.url || '').trim();
    if (!url.url) throw new Error('URL is required');
    try {
      new URL(url.url);
    } catch {
      throw new Error(`Invalid URL: ${url.url}`);
    }
    url.title = String(url.title || url.url);
    url.favicon = String(url.favicon || '');
    url.addedAt = Number(url.addedAt) || Date.now();
    url.toRead = url.toRead !== false;
    url.tagIds = uniqueStrings(url.tagIds).filter(tagId => tagIds.has(tagId));
  }

  doc.ignoredUrlsByHref = {};
  for (const ignoredUrl of ignoredUrls) {
    const normalized = normalizeIgnoredUrlRecord(ignoredUrl);
    doc.ignoredUrlsByHref[normalized.url] = normalized;
  }
}

// Returns true if making newParentId a parent of tagId would create a cycle.
// A cycle exists when tagId is already an ancestor of newParentId.
export function wouldCreateCycle(tagId, newParentId, allTags) {
  if (tagId === newParentId) return true;
  const byId = allTags instanceof Map ? allTags : new Map(allTags.map(t => [t.id, t]));
  const visited = new Set();
  const queue = [newParentId];
  while (queue.length) {
    const current = queue.shift();
    if (current === tagId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const tag = byId.get(current);
    if (tag) queue.push(...tag.parentIds);
  }
  return false;
}

// All IDs that are descendants of tagId (children, grandchildren, ...)
export function getDescendants(tagId, allTags) {
  const indexes = Array.isArray(allTags)
    ? buildIndexes(allTags, [])
    : { childrenByParentId: allTags.childrenByParentId || new Map() };
  const result = new Set();
  const queue = [tagId];
  while (queue.length) {
    const current = queue.shift();
    for (const child of indexes.childrenByParentId.get(current) || []) {
      if (!result.has(child.id)) {
        result.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return result;
}

// Walk up from tag, return first ancestor color (or null if none).
export function getEffectiveColor(tag, allTags, visited = new Set()) {
  if (!tag) return null;
  if (tag.color) return tag.color;
  if (visited.has(tag.id)) return null;
  visited.add(tag.id);
  const tagsById = allTags instanceof Map ? allTags : new Map(allTags.map(t => [t.id, t]));
  for (const parentId of tag.parentIds) {
    const color = getEffectiveColor(tagsById.get(parentId), tagsById, visited);
    if (color) return color;
  }
  return null;
}

export function sortByName(arr) {
  return [...arr].sort((a, b) => a.name.localeCompare(b.name));
}

export function getRoots(allTags) {
  return sortByName(allTags.filter(t => t.parentIds.length === 0));
}

export function getChildren(tagId, allTagsOrIndexes) {
  if (Array.isArray(allTagsOrIndexes)) {
    return sortByName(allTagsOrIndexes.filter(t => t.parentIds.includes(tagId)));
  }
  return allTagsOrIndexes.childrenByParentId.get(tagId) || [];
}

export async function getAllData() {
  const doc = await readDocument();
  const { tags, urls, ignoredUrls } = documentToArrays(doc);
  const sortedTags = sortByName(tags);
  const sortedUrls = [...urls].sort((a, b) => b.addedAt - a.addedAt);
  const sortedIgnoredUrls = [...ignoredUrls].sort((a, b) => b.ignoredAt - a.ignoredAt);
  return {
    schemaVersion: doc.schemaVersion,
    revision: doc.revision,
    tags: sortedTags,
    urls: sortedUrls,
    ignoredUrls: sortedIgnoredUrls,
    indexes: buildIndexes(sortedTags, sortedUrls),
  };
}

export async function createTag({ name, color = null, treeExpanded = false, parentIds = [] }) {
  const tagId = crypto.randomUUID();
  return mutateDocument(doc => {
    const tag = normalizeTag({ id: tagId, name, color, treeExpanded, parentIds }, tagId);
    doc.tagsById[tag.id] = tag;
    validateDocument(doc);
    return saved => saved.tagsById[tag.id];
  });
}

export async function updateTag(id, updates) {
  return mutateDocument(doc => {
    const existing = doc.tagsById[id];
    if (!existing) throw new Error('Tag not found');
    const updated = normalizeTag({ ...existing, ...updates, id }, id);
    doc.tagsById[id] = updated;
    validateDocument(doc);
    return saved => saved.tagsById[id];
  });
}

export async function deleteTag(id) {
  await mutateDocument(doc => {
    if (!doc.tagsById[id]) throw new Error('Tag not found');
    delete doc.tagsById[id];
    for (const tag of Object.values(doc.tagsById)) tag.parentIds = tag.parentIds.filter(parentId => parentId !== id);
    for (const url of Object.values(doc.urlsById)) url.tagIds = url.tagIds.filter(tagId => tagId !== id);
  });
}

// Moves all URLs and child-tag references from sourceId to targetId, then removes sourceId.
export async function mergeTags(sourceId, targetId) {
  await mutateDocument(doc => {
    if (sourceId === targetId) throw new Error('Choose two different tags to merge');
    if (!doc.tagsById[sourceId]) throw new Error('Source tag not found');
    if (!doc.tagsById[targetId]) throw new Error('Target tag not found');

    for (const url of Object.values(doc.urlsById)) {
      if (!url.tagIds.includes(sourceId)) continue;
      url.tagIds = uniqueStrings([...url.tagIds.filter(id => id !== sourceId), targetId]);
    }

    for (const tag of Object.values(doc.tagsById)) {
      if (tag.id === sourceId || !tag.parentIds.includes(sourceId)) continue;
      tag.parentIds = uniqueStrings([...tag.parentIds.filter(id => id !== sourceId), targetId]);
    }

    delete doc.tagsById[sourceId];
    validateDocument(doc);
  });
}

export async function getTrackedUrl(href) {
  const doc = await readDocument();
  return Object.values(doc.urlsById).find(u => u.url === href) || null;
}

export async function getIgnoredUrl(href) {
  const doc = await readDocument();
  return doc.ignoredUrlsByHref?.[href] || null;
}

export async function trackUrl({ url, title, favicon, tagIds = [] }) {
  return mutateDocument(doc => {
    delete doc.ignoredUrlsByHref[url];
    const existing = Object.values(doc.urlsById).find(u => u.url === url);
    if (existing) {
      existing.title = String(title || existing.title || url);
      existing.favicon = String(favicon || existing.favicon || '');
      existing.tagIds = uniqueStrings([...existing.tagIds, ...tagIds]);
      validateDocument(doc);
      return saved => saved.urlsById[existing.id];
    }

    const newUrl = normalizeUrlRecord({ id: crypto.randomUUID(), url, title, favicon, tagIds });
    doc.urlsById[newUrl.id] = newUrl;
    validateDocument(doc);
    return saved => saved.urlsById[newUrl.id];
  });
}

export async function ignoreUrl({ url, title, favicon }) {
  return mutateDocument(doc => {
    const ignored = normalizeIgnoredUrlRecord({ url, title, favicon });
    doc.ignoredUrlsByHref[ignored.url] = ignored;
    validateDocument(doc);
    return saved => saved.ignoredUrlsByHref[ignored.url];
  });
}

export async function unignoreUrl(url) {
  await mutateDocument(doc => {
    if (!doc.ignoredUrlsByHref?.[url]) throw new Error('Ignored URL not found');
    delete doc.ignoredUrlsByHref[url];
  });
}

export async function updateUrlTags(urlId, tagIds) {
  await mutateDocument(doc => {
    const url = doc.urlsById[urlId];
    if (!url) throw new Error('Tracked URL not found');
    url.tagIds = uniqueStrings(tagIds);
    validateDocument(doc);
  });
}

export async function updateUrlReadStatus(urlId, toRead) {
  await mutateDocument(doc => {
    const url = doc.urlsById[urlId];
    if (!url) throw new Error('Tracked URL not found');
    url.toRead = Boolean(toRead);
    validateDocument(doc);
  });
}

export async function untrackUrl(urlId) {
  await mutateDocument(doc => {
    if (!doc.urlsById[urlId]) throw new Error('Tracked URL not found');
    delete doc.urlsById[urlId];
  });
}

export async function replaceAllData({ tags = [], urls = [], ignoredUrls = [] }) {
  return withWriteLock(async () => {
    const current = await readDocument();
    const doc = arraysToDocument({ tags, urls, ignoredUrls }, current.revision);
    await writeDocument(doc);
    return getAllData();
  });
}

export async function exportBackup() {
  const doc = await readDocument();
  const { tags, urls, ignoredUrls } = documentToArrays(doc);
  return {
    app: 'Branchmarks',
    schemaVersion: CURRENT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    tags: sortByName(tags),
    urls: [...urls].sort((a, b) => b.addedAt - a.addedAt),
    ignoredUrls: [...ignoredUrls].sort((a, b) => b.ignoredAt - a.ignoredAt),
  };
}

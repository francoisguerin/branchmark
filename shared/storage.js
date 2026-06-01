async function getAll() {
  return new Promise(resolve => {
    chrome.storage.local.get(['tags', 'urls'], data => {
      resolve({ tags: data.tags || [], urls: data.urls || [] });
    });
  });
}

async function saveAll({ tags, urls }) {
  return new Promise(resolve => chrome.storage.local.set({ tags, urls }, resolve));
}

// Returns true if making newParentId a parent of tagId would create a cycle.
// A cycle exists when tagId is already an ancestor of newParentId.
export function wouldCreateCycle(tagId, newParentId, allTags) {
  if (tagId === newParentId) return true;
  const visited = new Set();
  const queue = [newParentId];
  while (queue.length) {
    const current = queue.shift();
    if (current === tagId) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    const tag = allTags.find(t => t.id === current);
    if (tag) queue.push(...tag.parentIds);
  }
  return false;
}

// All IDs that are descendants of tagId (children, grandchildren, …)
export function getDescendants(tagId, allTags) {
  const result = new Set();
  const queue = [tagId];
  while (queue.length) {
    const current = queue.shift();
    for (const t of allTags) {
      if (t.parentIds.includes(current) && !result.has(t.id)) {
        result.add(t.id);
        queue.push(t.id);
      }
    }
  }
  return result;
}

// Walk up from tag, return first ancestor color (or null if none).
export function getEffectiveColor(tag, allTags, visited = new Set()) {
  if (tag.color) return tag.color;
  if (visited.has(tag.id)) return null;
  visited.add(tag.id);
  for (const parentId of tag.parentIds) {
    const parent = allTags.find(t => t.id === parentId);
    if (!parent) continue;
    const color = getEffectiveColor(parent, allTags, visited);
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

export function getChildren(tagId, allTags) {
  return sortByName(allTags.filter(t => t.parentIds.includes(tagId)));
}

export async function getAllData() {
  return getAll();
}

export async function createTag({ name, color = null, parentIds = [] }) {
  const { tags, urls } = await getAll();
  const id = crypto.randomUUID();
  for (const parentId of parentIds) {
    if (wouldCreateCycle(id, parentId, tags)) throw new Error('Cycle detected');
  }
  const newTag = { id, name: name.trim(), color, parentIds };
  await saveAll({ tags: [...tags, newTag], urls });
  return newTag;
}

export async function updateTag(id, updates) {
  const { tags, urls } = await getAll();
  if (updates.parentIds) {
    for (const parentId of updates.parentIds) {
      if (wouldCreateCycle(id, parentId, tags)) {
        throw new Error('Adding this parent would create a cycle');
      }
    }
  }
  const updated = tags.map(t => t.id === id ? { ...t, ...updates } : t);
  await saveAll({ tags: updated, urls });
  return updated.find(t => t.id === id);
}

export async function deleteTag(id) {
  const { tags, urls } = await getAll();
  const updatedTags = tags
    .filter(t => t.id !== id)
    .map(t => ({ ...t, parentIds: t.parentIds.filter(p => p !== id) }));
  const updatedUrls = urls.map(u => ({ ...u, tagIds: u.tagIds.filter(tid => tid !== id) }));
  await saveAll({ tags: updatedTags, urls: updatedUrls });
}

// Moves all URLs and child-tag references from sourceId → targetId, then removes sourceId.
export async function mergeTags(sourceId, targetId) {
  const { tags, urls } = await getAll();
  const updatedUrls = urls.map(u => {
    if (!u.tagIds.includes(sourceId)) return u;
    const next = u.tagIds.filter(tid => tid !== sourceId);
    if (!next.includes(targetId)) next.push(targetId);
    return { ...u, tagIds: next };
  });
  const updatedTags = tags
    .filter(t => t.id !== sourceId)
    .map(t => {
      if (!t.parentIds.includes(sourceId)) return t;
      const next = t.parentIds.filter(p => p !== sourceId);
      if (!next.includes(targetId)) next.push(targetId);
      return { ...t, parentIds: next };
    });
  await saveAll({ tags: updatedTags, urls: updatedUrls });
}

export async function getTrackedUrl(href) {
  const { urls } = await getAll();
  return urls.find(u => u.url === href) ?? null;
}

export async function trackUrl({ url, title, favicon, tagIds = [] }) {
  const { tags, urls } = await getAll();
  const existing = urls.find(u => u.url === url);
  if (existing) {
    const merged = [...new Set([...existing.tagIds, ...tagIds])];
    const updated = urls.map(u => u.url === url ? { ...u, title, favicon, tagIds: merged } : u);
    await saveAll({ tags, urls: updated });
    return updated.find(u => u.url === url);
  }
  const newUrl = { id: crypto.randomUUID(), url, title, favicon, addedAt: Date.now(), tagIds };
  await saveAll({ tags, urls: [...urls, newUrl] });
  return newUrl;
}

export async function updateUrlTags(urlId, tagIds) {
  const { tags, urls } = await getAll();
  await saveAll({ tags, urls: urls.map(u => u.id === urlId ? { ...u, tagIds } : u) });
}

export async function untrackUrl(urlId) {
  const { tags, urls } = await getAll();
  await saveAll({ tags, urls: urls.filter(u => u.id !== urlId) });
}

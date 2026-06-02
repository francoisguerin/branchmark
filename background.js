import {
  clearRepairReport,
  createTag,
  deleteTag,
  exportBackup,
  getAllData,
  getIgnoredUrl,
  getRepairReport,
  getTrackedUrl,
  ignoreUrl,
  initializeStorage,
  mergeTags,
  replaceAllData,
  trackUrl,
  unignoreUrl,
  untrackUrl,
  updateTag,
  updateUrlReadStatus,
  updateUrlTags,
} from './shared/storage.js';

chrome.runtime.onInstalled.addListener(() => {
  initializeStorage().catch(error => console.error('Storage initialization failed:', error));
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then(result => sendResponse({ ok: true, result }))
    .catch(error => sendResponse({ ok: false, error: error.message }));
  return true;
});

async function handleMessage(message) {
  switch (message?.type) {
    case 'branchmarks:getAllData':
      return getAllData();
    case 'branchmarks:getPageState':
      return getPageState(message.url);
    case 'branchmarks:getTrackedUrl':
      return getTrackedUrl(message.url);
    case 'branchmarks:createTag':
      return createTag({ name: message.name, color: message.color, parentIds: message.parentIds });
    case 'branchmarks:updateTag':
      return updateTag(message.id, message.updates);
    case 'branchmarks:deleteTag':
      return deleteTag(message.id);
    case 'branchmarks:mergeTags':
      return mergeTags(message.sourceId, message.targetId);
    case 'branchmarks:trackUrl':
      return trackUrl(message.payload);
    case 'branchmarks:updateUrlTags':
      return updateUrlTags(message.urlId, message.tagIds);
    case 'branchmarks:updateUrlReadStatus':
      return updateUrlReadStatus(message.urlId, message.toRead);
    case 'branchmarks:untrackUrl':
      return untrackUrl(message.urlId);
    case 'branchmarks:ignoreUrl':
      return ignoreUrl(message.payload);
    case 'branchmarks:unignoreUrl':
      return unignoreUrl(message.url);
    case 'branchmarks:replaceAllData':
      return replaceAllData(message);
    case 'branchmarks:exportBackup':
      return exportBackup();
    case 'branchmarks:getRepairReport':
      return getRepairReport();
    case 'branchmarks:clearRepairReport':
      return clearRepairReport();
    default:
      throw new Error('Unknown Branchmarks message');
  }
}

async function getPageState(url) {
  const [data, trackedRecord, ignoredRecord] = await Promise.all([
    getAllData(),
    getTrackedUrl(url),
    getIgnoredUrl(url),
  ]);

  return {
    trackedRecord,
    ignoredRecord,
    tags: data.tags,
    tagPaths: buildTagPaths(data.tags),
  };
}

function buildTagPaths(tags) {
  const byId = new Map(tags.map(tag => [tag.id, tag]));
  const pathFor = (tag, seen = new Set()) => {
    if (!tag || seen.has(tag.id)) return [];
    seen.add(tag.id);
    if (!tag.parentIds.length) return [tag.name];
    const parentPaths = tag.parentIds
      .flatMap(parentId => pathFor(byId.get(parentId), new Set(seen)))
      .filter(Boolean);
    return parentPaths.length
      ? parentPaths.map(parentPath => `${parentPath} / ${tag.name}`)
      : [tag.name];
  };

  return Object.fromEntries(tags.map(tag => [tag.id, pathFor(tag).join(' | ')]));
}

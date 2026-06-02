import { buildIndexes } from './storage.js';

function send(type, payload = {}) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, ...payload }, response => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else if (!response?.ok) reject(new Error(response?.error || 'Branchmarks request failed'));
      else resolve(response.result);
    });
  });
}

function hydrateData(data) {
  if (!data) return data;
  return {
    ...data,
    indexes: buildIndexes(data.tags || [], data.urls || []),
  };
}

export const getAllData = async () => hydrateData(await send('branchmarks:getAllData'));
export const getTrackedUrl = url => send('branchmarks:getTrackedUrl', { url });
export const createTag = payload => send('branchmarks:createTag', payload);
export const updateTag = (id, updates) => send('branchmarks:updateTag', { id, updates });
export const deleteTag = id => send('branchmarks:deleteTag', { id });
export const mergeTags = (sourceId, targetId) => send('branchmarks:mergeTags', { sourceId, targetId });
export const trackUrl = payload => send('branchmarks:trackUrl', { payload });
export const updateUrlTags = (urlId, tagIds) => send('branchmarks:updateUrlTags', { urlId, tagIds });
export const updateUrlReadStatus = (urlId, toRead) => send('branchmarks:updateUrlReadStatus', { urlId, toRead });
export const untrackUrl = urlId => send('branchmarks:untrackUrl', { urlId });
export const unignoreUrl = url => send('branchmarks:unignoreUrl', { url });
export const replaceAllData = async payload => hydrateData(await send('branchmarks:replaceAllData', payload));
export const exportBackup = () => send('branchmarks:exportBackup');
export const getRepairReport = () => send('branchmarks:getRepairReport');
export const clearRepairReport = () => send('branchmarks:clearRepairReport');

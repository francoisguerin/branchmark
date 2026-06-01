chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(['tags', 'urls'], data => {
    const init = {};
    if (!data.tags) init.tags = [];
    if (!data.urls) init.urls = [];
    if (Object.keys(init).length) chrome.storage.local.set(init);
  });
});

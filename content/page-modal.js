(async function initBranchmarksPageModal() {
  if (window.top !== window) return;
  if (!/^https?:$/.test(location.protocol)) return;
  if (document.getElementById('branchmarks-page-modal')) return;

  const page = {
    url: location.href,
    title: document.title || location.href,
    favicon: getFavicon(),
  };

  let state;
  try {
    state = await send('branchmarks:getPageState', { url: page.url });
  } catch {
    return;
  }

  if (state.ignoredRecord) return;

  let selectedTagIds = state.trackedRecord ? [...state.trackedRecord.tagIds] : [];
  let dismissTimer = null;
  let renderCleanup = null;

  injectStyles();

  const modal = document.createElement('div');
  modal.id = 'branchmarks-page-modal';
  modal.innerHTML = `
    <div class="bm-main">
      <div class="bm-head">
        <strong>Branchmarks</strong>
        <span class="bm-url"></span>
      </div>
      <div class="bm-body"></div>
    </div>
    <button class="bm-close" title="Close">x</button>
  `;
  document.documentElement.appendChild(modal);

  const body = modal.querySelector('.bm-body');
  const urlEl = modal.querySelector('.bm-url');
  const closeBtn = modal.querySelector('.bm-close');

  urlEl.textContent = page.url;
  closeBtn.addEventListener('click', dismiss);
  modal.addEventListener('mouseenter', () => clearTimeout(dismissTimer));
  modal.addEventListener('mouseleave', scheduleDismiss);

  render();
  scheduleDismiss();

  function render() {
    renderCleanup?.();
    renderCleanup = null;
    body.innerHTML = '';
    if (state.trackedRecord) renderTracked();
    else renderUntracked();
  }

  function renderTracked() {
    const chips = document.createElement('div');
    chips.className = 'bm-tags';
    for (const tagId of state.trackedRecord.tagIds) {
      const tag = state.tags.find(t => t.id === tagId);
      if (!tag) continue;
      chips.appendChild(tagChip(state.tagPaths[tagId] || tag.name));
    }
    if (!chips.children.length) {
      const empty = document.createElement('span');
      empty.className = 'bm-muted';
      empty.textContent = 'Tracked without tags';
      chips.appendChild(empty);
    }

    const actions = document.createElement('div');
    actions.className = 'bm-actions';
    actions.append(
      actionButton('Untrack', async () => {
        await send('branchmarks:untrackUrl', { urlId: state.trackedRecord.id });
        state = await send('branchmarks:getPageState', { url: page.url });
        selectedTagIds = [];
        render();
      }),
      actionButton('Ignore', ignoreCurrentUrl),
    );

    body.append(chips, actions);
  }

  function renderUntracked() {
    const composer = document.createElement('div');
    composer.className = 'bm-composer';

    const selected = document.createElement('div');
    selected.className = 'bm-tags';

    const inputWrap = document.createElement('div');
    inputWrap.className = 'bm-input-wrap';

    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Add or create tag';
    input.autocomplete = 'off';

    const dropdown = document.createElement('div');
    dropdown.className = 'bm-dropdown hidden';

    inputWrap.append(input, dropdown);
    composer.append(selected, inputWrap);

    const actions = document.createElement('div');
    actions.className = 'bm-actions';
    actions.append(
      actionButton('Track', async () => {
        state.trackedRecord = await send('branchmarks:trackUrl', {
          payload: { ...page, tagIds: selectedTagIds },
        });
        state = await send('branchmarks:getPageState', { url: page.url });
        render();
      }, true),
      actionButton('Ignore', ignoreCurrentUrl),
    );

    input.addEventListener('input', () => renderDropdown(input.value));
    input.addEventListener('focus', () => renderDropdown(input.value));
    input.addEventListener('keydown', async event => {
      if (event.key === 'Escape') dropdown.classList.add('hidden');
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const first = dropdown.querySelector('[data-tag-id], [data-create-name]');
      if (first) first.click();
    });

    const dropdownController = new AbortController();
    renderCleanup = () => dropdownController.abort();
    document.addEventListener('click', event => {
      if (!inputWrap.contains(event.target)) dropdown.classList.add('hidden');
    }, { signal: dropdownController.signal });

    body.append(composer, actions);
    renderSelected();

    function renderSelected() {
      selected.innerHTML = '';
      for (const tagId of selectedTagIds) {
        const tag = state.tags.find(t => t.id === tagId);
        if (!tag) continue;
        const chip = tagChip(state.tagPaths[tagId] || tag.name);
        chip.classList.add('removable');
        chip.title = 'Remove tag';
        chip.addEventListener('click', () => {
          selectedTagIds = selectedTagIds.filter(id => id !== tagId);
          renderSelected();
          renderDropdown(input.value);
        });
        selected.appendChild(chip);
      }
    }

    function renderDropdown(query) {
      const q = query.trim().toLowerCase();
      const candidates = state.tags
        .filter(tag => !selectedTagIds.includes(tag.id) && tag.name.toLowerCase().includes(q))
        .sort((a, b) => a.name.localeCompare(b.name));

      dropdown.innerHTML = '';
      for (const tag of candidates.slice(0, 8)) {
        const option = document.createElement('button');
        option.type = 'button';
        option.dataset.tagId = tag.id;
        option.textContent = state.tagPaths[tag.id] || tag.name;
        option.addEventListener('click', () => {
          selectedTagIds.push(tag.id);
          input.value = '';
          dropdown.classList.add('hidden');
          renderSelected();
        });
        dropdown.appendChild(option);
      }

      const exact = state.tags.some(tag => tag.name.toLowerCase() === q);
      if (q && !exact) {
        const create = document.createElement('button');
        create.type = 'button';
        create.dataset.createName = query.trim();
        create.textContent = `Create "${query.trim()}"`;
        create.addEventListener('click', async () => {
          try {
            const tag = await send('branchmarks:createTag', { name: query.trim() });
            state = await send('branchmarks:getPageState', { url: page.url });
            selectedTagIds.push(tag.id);
            input.value = '';
            dropdown.classList.add('hidden');
            renderSelected();
          } catch (error) {
            showError(error.message || 'Could not create tag');
          }
        });
        dropdown.appendChild(create);
      }

      dropdown.classList.toggle('hidden', dropdown.children.length === 0);
    }
  }

  async function ignoreCurrentUrl() {
    await send('branchmarks:ignoreUrl', { payload: page });
    dismiss();
  }

  function actionButton(label, onClick, primary = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `${primary ? 'bm-primary' : 'bm-secondary'}${label === 'Ignore' ? ' bm-ignore' : ''}`;
    button.textContent = label;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await onClick();
      } catch (error) {
        showError(error.message || 'Branchmarks action failed');
      } finally {
        button.disabled = false;
      }
    });
    return button;
  }

  function tagChip(label) {
    const chip = document.createElement('span');
    chip.className = 'bm-chip';
    chip.textContent = label;
    return chip;
  }

  function showError(message) {
    let error = modal.querySelector('.bm-error');
    if (!error) {
      error = document.createElement('div');
      error.className = 'bm-error';
      modal.querySelector('.bm-main').appendChild(error);
    }
    error.textContent = message;
    setTimeout(() => error.remove(), 4500);
  }

  function scheduleDismiss() {
    clearTimeout(dismissTimer);
    dismissTimer = setTimeout(dismiss, 10000);
  }

  function dismiss() {
    clearTimeout(dismissTimer);
    renderCleanup?.();
    modal.remove();
  }
})();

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

function getFavicon() {
  const icon = document.querySelector('link[rel~="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]');
  if (!icon?.href) return '';
  try {
    return new URL(icon.href, location.href).href;
  } catch {
    return '';
  }
}

function injectStyles() {
  if (document.getElementById('branchmarks-page-modal-style')) return;
  const style = document.createElement('style');
  style.id = 'branchmarks-page-modal-style';
  style.textContent = `
    #branchmarks-page-modal {
      position: fixed !important;
      top: 16px !important;
      right: 16px !important;
      left: auto !important;
      bottom: auto !important;
      transform: none !important;
      z-index: 2147483647;
      width: min(380px, calc(100vw - 24px));
      display: flex;
      align-items: flex-start;
      gap: 10px;
      padding: 12px;
      border: 1px solid #bfdbfe;
      border-radius: 10px;
      background: #eff6ff !important;
      color: #111827;
      box-shadow: 0 14px 36px rgba(30, 64, 175, .18);
      font: 13px/1.35 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    }
    #branchmarks-page-modal * { box-sizing: border-box; font: inherit; }
    #branchmarks-page-modal .bm-main { min-width: 0; flex: 1; }
    #branchmarks-page-modal .bm-head {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      min-width: 0;
      margin-bottom: 8px;
    }
    #branchmarks-page-modal .bm-head strong { color: #1e3a8a; }
    #branchmarks-page-modal .bm-url {
      width: 100%;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: #6b7280;
      font-size: 12px;
    }
    #branchmarks-page-modal .bm-body,
    #branchmarks-page-modal .bm-composer,
    #branchmarks-page-modal .bm-tags,
    #branchmarks-page-modal .bm-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }
    #branchmarks-page-modal .bm-body {
      align-items: stretch;
      flex-direction: column;
      gap: 9px;
    }
    #branchmarks-page-modal .bm-composer {
      align-items: stretch;
      flex-direction: column;
    }
    #branchmarks-page-modal .bm-tags { flex-wrap: wrap; }
    #branchmarks-page-modal .bm-chip {
      display: inline-flex;
      align-items: center;
      max-width: 240px;
      padding: 2px 7px;
      border: 1px solid #e5e7eb;
      border-radius: 999px;
      background: #fff;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 11px;
      font-weight: 600;
    }
    #branchmarks-page-modal .bm-chip.removable { cursor: pointer; }
    #branchmarks-page-modal .bm-chip.removable:hover { border-color: #ef4444; color: #ef4444; }
    #branchmarks-page-modal .bm-input-wrap { position: relative; min-width: 180px; width: 100%; }
    #branchmarks-page-modal input {
      width: 100%;
      height: 28px;
      padding: 4px 8px;
      border: 1px solid #d1d5db;
      border-radius: 6px;
      background: #fff;
      color: #111827;
      outline: none;
    }
    #branchmarks-page-modal input:focus { border-color: #3b82f6; box-shadow: 0 0 0 2px #bfdbfe; }
    #branchmarks-page-modal .bm-dropdown {
      position: absolute;
      top: 32px;
      left: 0;
      right: 0;
      max-height: 220px;
      overflow-y: auto;
      border: 1px solid #d1d5db;
      border-radius: 6px;
      background: #fff;
      box-shadow: 0 8px 20px rgba(15, 23, 42, .16);
    }
    #branchmarks-page-modal .bm-dropdown.hidden { display: none; }
    #branchmarks-page-modal .bm-dropdown button {
      display: block;
      width: 100%;
      padding: 7px 9px;
      border: 0;
      background: #fff;
      color: #111827;
      text-align: left;
      cursor: pointer;
    }
    #branchmarks-page-modal .bm-dropdown button:hover { background: #f1f5f9; }
    #branchmarks-page-modal .bm-actions { flex-shrink: 0; }
    #branchmarks-page-modal .bm-primary,
    #branchmarks-page-modal .bm-secondary,
    #branchmarks-page-modal .bm-close {
      height: 28px;
      padding: 0 10px;
      border-radius: 6px;
      border: 1px solid #d1d5db;
      background: #fff;
      color: #111827;
      cursor: pointer;
      font-weight: 600;
    }
    #branchmarks-page-modal .bm-primary { border-color: #3b82f6; background: #3b82f6; color: #fff; }
    #branchmarks-page-modal .bm-ignore {
      border-color: #fed7aa;
      background: #fff7ed;
      color: #c2410c;
    }
    #branchmarks-page-modal .bm-ignore:hover {
      border-color: #fb923c;
      background: #ffedd5;
    }
    #branchmarks-page-modal .bm-secondary:not(.bm-ignore):hover,
    #branchmarks-page-modal .bm-close:hover { background: #f1f5f9; }
    #branchmarks-page-modal .bm-muted { color: #6b7280; font-size: 12px; }
    #branchmarks-page-modal .bm-error {
      margin-top: 7px;
      color: #991b1b;
      font-size: 12px;
    }
    #branchmarks-page-modal .bm-close {
      width: 28px;
      padding: 0;
      flex: 0 0 auto;
      background: rgba(255,255,255,.72);
    }
  `;
  document.documentElement.appendChild(style);
}

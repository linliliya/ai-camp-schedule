(() => {
  const byId = id => document.getElementById(id);
  const dialog = byId('prompt-library');
  const search = byId('prompt-search');
  const results = byId('prompt-results');
  const feedback = byId('prompt-feedback');
  const body = byId('prompt-body');
  const title = byId('prompt-library-title');
  const back = byId('prompt-back');
  const copy = byId('prompt-copy');
  const isLocal = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
  let entries = [];
  let current = null;
  let request = 0;

  function renderList() {
    const query = search.value.trim().toLowerCase();
    const matches = entries.filter(row => [row.title, row.label, row.body]
      .some(value => value.toLowerCase().includes(query)));
    results.replaceChildren(...matches.map(row => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      const label = document.createElement('span');
      label.className = 'prompt-label';
      label.textContent = row.label;
      button.append(label, row.title);
      button.type = 'button';
      button.addEventListener('click', () => show(row));
      item.append(button);
      return item;
    }));
    results.hidden = !matches.length;
    feedback.textContent = !entries.length ? '提示词库暂无内容。'
      : matches.length ? '' : '没有找到匹配的提示词。';
  }

  function show(row) {
    current = row;
    title.textContent = row?.title ?? '提示词库';
    byId('prompt-browse').hidden = !!row;
    copy.hidden = back.hidden = body.hidden = !row;
    body.textContent = row?.body ?? '';
    feedback.textContent = '';
    dialog.scrollTop = 0;
    if (row) back.focus();
    else {
      renderList();
      search.focus();
    }
  }

  function clear() {
    request++;
    entries = [];
    search.value = '';
    show(null);
  }

  async function open(cloud) {
    if (dialog.open || (!isLocal && cloud?.state.phase !== 'ready')) return;
    clear();
    const id = request;
    dialog.showModal();
    search.focus();
    search.disabled = true;
    feedback.textContent = '正在读取提示词…';
    try {
      let data;
      if (isLocal) {
        const response = await fetch('.prompt-library/assets/prompt-library.json', { cache: 'no-store' });
        if (response.ok) data = await response.json();
        else if (response.status !== 404) throw new Error('Local prompt library unavailable');
      }
      if (!data && cloud?.state.phase === 'ready') data = await cloud.rpc('read_schedule_prompt_library');
      if (id !== request || !dialog.open) return;
      entries = Array.isArray(data) ? data : [];
      renderList();
    } catch {
      if (id === request && dialog.open) feedback.textContent = '提示词暂时无法读取，请关闭后重试。';
    } finally {
      if (id === request) search.disabled = false;
    }
  }

  function close() {
    if (!dialog.open) return;
    dialog.close();
    clear();
  }

  search.addEventListener('input', renderList);
  back.addEventListener('click', () => show(null));
  byId('prompt-close').addEventListener('click', close);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (current) show(null);
    else close();
  });
  copy.addEventListener('click', async () => {
    const row = current;
    if (!row) return;
    try {
      await navigator.clipboard.writeText(row.body);
      if (current === row) feedback.textContent = '已复制完整提示词。';
    } catch {
      if (current === row) feedback.textContent = '自动复制失败，可以选择正文手动复制。';
    }
  });

  window.PromptLibrary = { isLocal, open, close };
})();

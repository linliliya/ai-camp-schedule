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
  let fromCloud = false;
  let comparison = '';

  function searchable(value) {
    return value.toLowerCase().replace(/第\s*0*(\d+)\s*周/g, '第$1周');
  }

  function renderList() {
    const query = searchable(search.value.trim());
    const matches = entries.filter(row => [row.title, row.label, row.body]
      .some(value => searchable(value).includes(query)));
    if (/^第\d+周$/.test(query)) {
      const exact = row => searchable(row.label.trim()) === query;
      matches.sort((a,b) => Number(exact(b)) - Number(exact(a)));
    }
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
    const courseStatus = entries.length
      ? `${fromCloud ? '团队云端' : '本机'} · 共 ${entries.length} 份作业批改提示词${comparison}`
      : fromCloud ? '团队课程库为空，待管理员补录' : '本机未导入课程库';
    feedback.textContent = !entries.length || matches.length ? courseStatus : '没有找到匹配的提示词。';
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
    fromCloud = false;
    entries = [];
    comparison = '';
    search.value = '';
    show(null);
  }

  async function compareLibrary(cloud,id,epoch) {
    let message;
    try {
      const rows = await cloud.rpc('read_schedule_prompt_library');
      const same = rows.length === entries.length && entries.every(local =>
        rows.some(remote => ['id','label','title','body'].every(key => local[key] === remote[key])));
      message = same ? ' · 与团队云端一致' : rows.length
        ? ' · 云端有 '+rows.length+' 份，内容不同' : ' · 团队云端为空，待管理员补录';
    } catch {
      message = ' · 暂时无法核对团队云端';
    }
    if (id !== request || !dialog.open || cloud.epoch !== epoch || cloud.state.phase !== 'ready') return;
    comparison = message;
    if (!current) renderList();
  }

  async function open(cloud) {
    if (dialog.open || (!isLocal && cloud?.state.phase !== 'ready')) return;
    clear();
    const id = request, epoch = cloud?.epoch;
    const connected = () => cloud?.state.phase === 'ready' && cloud.epoch === epoch;
    dialog.showModal();
    search.focus();
    search.disabled = false;
    feedback.textContent = '正在读取课程提示词…';
    try {
      let data;
      if (isLocal) {
        const response = await fetch('.prompt-library/assets/prompt-library.json', { cache: 'no-store' });
        if (response.ok) data = await response.json();
        else if (response.status !== 404) throw new Error('Local prompt library unavailable');
      }
      if (id !== request || !dialog.open) return;
      // 本机没有提示词文件时也可能正在读团队库，在请求发出前就标明来源。
      fromCloud = !data && connected();
      if (fromCloud) {
        data = await cloud.rpc('read_schedule_prompt_library');
        if (id !== request || !dialog.open) return;
        if (!connected()) return close();
      }
      entries = Array.isArray(data) ? data : [];
      if (!current) renderList();
      if (!fromCloud && entries.length && connected()) compareLibrary(cloud,id,epoch);
    } catch {
      if (id === request && dialog.open && !current) feedback.textContent = '作业批改提示词暂时无法读取，请关闭后重试。';
    }
  }

  function close() {
    if (!dialog.open) return;
    dialog.close();
    clear();
  }

  function clearTeam() {
    if (!dialog.open) return;
    if (fromCloud || !isLocal) return close();
    comparison = '';
    if (!current && entries.length) renderList();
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

  window.PromptLibrary = { isLocal, open, close, clearTeam };
})();

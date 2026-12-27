// The dashboard supplies the signed-in account's API client. Opening a page only reads state.
globalThis.ApplyPilotAgentPages = (() => {
  const names = {og: 'OG', pickle: 'Pickle', jobappagent: 'JobAppAgent'};
  const number = value => Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString() : '—';

  function mount(panel, id, api, isCurrent) {
    const field = key => panel.querySelector('[data-agent-field="' + key + '"]');
    const message = field('message');
    const toggle = field('toggle');
    const reload = field('reload');
    let revision = 0;
    let saving = false;
    let enabled = null;
    let request = null;

    for (const link of panel.querySelectorAll('[data-agent-id]')) {
      if (link.dataset.agentId === id) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    panel.hidden = false;
    const title = document.createElement(id === 'jobappagent' ? 'h1' : 'h2');
    title.dataset.agentField = 'name';
    title.textContent = id === 'jobappagent' ? names[id] : names[id] + ' activity';
    field('name').replaceWith(title);
    field('source').hidden = id !== 'jobappagent';

    function render(data) {
      if (!Array.isArray(data?.agents)) throw Error('The server returned an incomplete agent overview.');
      for (const link of panel.querySelectorAll('[data-agent-id]')) {
        const agent = data.agents.find(row => row.id === link.dataset.agentId);
        const total = number(agent?.confirmed);
        link.querySelector('strong').textContent = total;
        link.setAttribute('aria-label', names[link.dataset.agentId] + ', ' +
          (total === '—' ? 'confirmed count unavailable' : total + ' confirmed'));
      }
      const selected = data.agents.find(row => row.id === id);
      field('total').textContent = number(data.campaignConfirmed);
      field('others').textContent = number(data.unattributed);
      field('attempted').textContent = number(selected?.attempted);
      field('held').textContent = number(selected?.held);
      field('detail').textContent = typeof selected?.detail === 'string' ? selected.detail : '';
      enabled = typeof selected?.enabled === 'boolean' ? selected.enabled : null;
      toggle.hidden = enabled === null;
      toggle.textContent = (enabled ? 'Pause ' : 'Enable ') + names[id];
      field('state').textContent = data.campaignEnabled === false ? 'Campaign paused'
        : enabled === null ? 'Agent status unavailable' : enabled ? 'Agent enabled' : 'Agent paused';
    }

    function refresh() {
      if (!isCurrent() || saving || request) return request || Promise.resolve();
      const version = ++revision;
      const active = () => version === revision && isCurrent();
      reload.disabled = true;
      request = (async () => {
        try {
          const data = await api('/agents/overview');
          if (!active()) return;
          render(data);
          message.textContent = '';
        } catch (error) {
          if (!active()) return;
          enabled = null;
          toggle.hidden = true;
          field('state').textContent = 'Status unavailable';
          message.textContent = 'Could not refresh the receipt counts. ' + error.message;
        } finally {
          if (active()) {
            request = null;
            reload.disabled = false;
            toggle.disabled = false;
          }
        }
      })();
      return request;
    }

    toggle.onclick = async () => {
      if (!isCurrent() || saving || enabled === null) return;
      const desired = !enabled;
      revision++;
      request = null;
      saving = true;
      toggle.disabled = reload.disabled = true;
      message.textContent = 'Saving…';
      let failure = '';
      try {
        await api('/agents/' + id, 'PUT', {enabled: desired});
      } catch (error) {
        failure = 'Could not verify the setting. ' + error.message;
      } finally {
        saving = false;
      }
      if (!isCurrent()) return;
      await refresh();
      if (failure && isCurrent()) message.textContent = failure;
    };
    reload.onclick = refresh;
    return {refresh};
  }

  return {mount};
})();

// Campaign controls are shared by the signed-in dashboard and the static client.
(() => {
  function element(tag, text) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = String(text);
    return node;
  }

  function details(label) {
    const node = element('details');
    node.append(element('summary', label));
    return node;
  }

  function posting(row) {
    const title = [row.company || row.employer, row.title || row.role].filter(Boolean).join(' — ');
    const label = element('span', title || 'Application');
    try {
      const url = new URL(row.posting_url || row.url);
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) {
        const link = element('a', label.textContent);
        link.href = url.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        return link;
      }
    } catch {}
    return label;
  }

  function listRows(container, rows) {
    const list = element('ul');
    for (const row of rows) {
      const item = element('li');
      item.append(posting(row), document.createTextNode(' · ' + (row.reason || row.status || row.outcome)));
      if (row.confirmation_evidence) item.append(element('p', row.confirmation_evidence));
      list.append(item);
    }
    container.append(list);
  }

  function mount(box, campaign, api) {
    // Keep a selected local file, edited target and list selection through dashboard polling.
    const panel = box._campaignControls || element('section');
    box.append(panel);
    if (box._campaignControls) { panel.update(campaign); return panel; }
    box._campaignControls = panel;
    const target = element('input');
    target.type = 'number'; target.min = '1'; target.step = '1';
    target.value = String(campaign.submission_limit || 25);
    const continuous = element('input');
    continuous.type = 'checkbox'; continuous.checked = campaign.continuous === true || !campaign.id;
    const continuousLabel = element('label', ' Run until I stop it');
    continuousLabel.prepend(continuous);
    const targetLabel = element('label', 'Stop after this many completed applications ');
    targetLabel.append(target);
    const lane = element('select');
    const laneLabel = element('label', 'Application tracker group ');
    laneLabel.append(lane);
    const file = element('input');
    file.type = 'file'; file.accept = '.csv,text/csv';
    const fileLabel = element('label', 'Choose your application tracker CSV ');
    fileLabel.append(file);
    const importButton = element('button', 'Import selected group');
    importButton.type = 'button'; importButton.disabled = true;
    const tracker = details('Import application history');
    const message = element('p');
    message.setAttribute('role', 'status');
    tracker.append(fileLabel, importButton);
    const bar = element('progress');
    bar.setAttribute('aria-label', 'Completed applications');
    const count = element('strong');
    const breakdown = element('p');
    const followUp = details('Finish on your computer');
    const receipts = details('Imported receipts');
    panel.append(continuousLabel, targetLabel, laneLabel, tracker, message, bar, count, breakdown, followUp, receipts);
    let current = campaign, available = [], saved = [], savedItems = [], preview = null;
    let loading = true, error = false, request = 0, edited = false;
    const setMessage = text => { message.textContent = text; };
    const selected = () => saved.find(row => row.lane === lane.value);
    const value = () => Number(target.value);

    function show() {
      const same = (current.ledger_lane || '') === lane.value;
      const summary = selected() || {};
      const totals = same ? current.totals || {} : {};
      const portal = totals.portal_confirmed ?? totals.confirmed ?? summary.portal ?? 0;
      const email = totals.email_sent ?? summary.email ?? 0;
      const completed = totals.completed ?? (portal + email);
      const reserved = same ? Math.max(0, (current.submission_slots || 0) - completed) : 0;
      const max = Number.isSafeInteger(value()) && value() > 0 ? value() : 1;
      const milestone = (Math.floor(completed / 25) + 1) * 25;
      bar.max = continuous.checked ? milestone : max;
      bar.value = completed;
      count.textContent = ' ' + completed + (continuous.checked ? ' completed · next milestone ' + milestone : ' / ' + max + ' completed');
      breakdown.textContent = portal + ' portal-confirmed · ' + email + ' emailed · ' + reserved + ' attempted without completion';
      continuous.disabled = file.disabled = !!current.enabled;
      lane.disabled = !!current.enabled || !!(current.ledger_lane && !preview);
      targetLabel.hidden = continuous.checked;
      target.disabled = continuous.checked || !!current.enabled;
      if (panel.start) panel.start.disabled = !current.enabled && (loading || error || !!preview || (!continuous.checked && (!Number.isSafeInteger(value()) || value() < 1 || completed + reserved >= max)));
      importButton.disabled = !!current.enabled || !preview || !lane.value;
      followUp.replaceChildren(element('summary', 'Finish on your computer'));
      const held = savedItems.filter(row => ['held', 'bounced'].includes(row.outcome));
      listRows(followUp, [...(current.handoffs || []), ...held]);
      if (!(current.handoffs?.length || held.length)) followUp.append(element('p', 'No handoffs recorded for this selection.'));
      receipts.replaceChildren(element('summary', 'Imported receipts'));
      listRows(receipts, savedItems.filter(row => ['portal', 'email'].includes(row.outcome)));
    }
    function options(preferred) {
      lane.replaceChildren();
      if (!available.length) lane.append(element('option', 'No imported tracker'));
      for (const row of available) {
        const opt = element('option', row.lane + ' (' + row.total + ' completed)');
        opt.value = row.lane; lane.append(opt);
      }
      if (!available.length) lane.options[0].value = '';
      if (available.some(row => row.lane === preferred)) lane.value = preferred;
    }
    async function items() {
      const ticket = ++request;
      savedItems = []; show();
      if (!selected()) return;
      try {
        const data = await api('/campaign-ledger/items?lane=' + encodeURIComponent(lane.value));
        if (ticket === request) { savedItems = data.items || []; show(); }
      } catch (e) { if (ticket === request) setMessage(e.message); }
    }
    async function readSaved(preferred) {
      try {
        const response = await api('/campaign-ledger');
        saved = response.lanes || []; available = saved;
        options(preferred); loading = false; error = false; await items();
      } catch (e) { loading = false; error = true; setMessage('Could not read application history. Refresh to retry. ' + e.message); show(); }
    }
    lane.onchange = items;
    continuous.onchange = () => { edited = true; show(); };
    target.oninput = () => { edited = true; show(); };
    file.onchange = async () => {
      const chosen = file.files[0]; preview = null; ++request;
      if (!chosen) { await readSaved(current.ledger_lane); return; }
      loading = true; show();
      try {
        if (chosen.size > 1024 * 1024) throw Error('Choose a CSV of 1 MiB or less.');
        const csv = await chosen.text();
        const response = await api('/campaign-ledger/preview', 'POST', {csv});
        available = response.lanes; preview = csv; options(current.ledger_lane || lane.value);
        setMessage('Choose the group to import. Check its completed count before continuing.');
        await items();
      } catch (e) { await readSaved(current.ledger_lane); setMessage(e.message); }
      finally { loading = false; show(); }
    };
    importButton.onclick = async () => {
      const name = lane.value;
      importButton.disabled = true; loading = true; show(); importButton.disabled = true;
      try {
        const result = await api('/campaign-ledger/import', 'POST', {csv: preview, lane: name});
        preview = null; file.value = '';
        setMessage('Imported ' + result.portal + ' portal confirmations and ' + result.email + ' emailed applications.');
        await readSaved(name);
      } catch (e) { setMessage(e.message); }
      finally { loading = false; show(); }
    };
    const discover = element('button', 'Start worldwide job discovery');
    const previewJobs = element('button', 'Preview eligible jobs');
    const searchStatus = element('p');
    const previewList = element('ol');
    discover.type = previewJobs.type = 'button';
    discover.onclick = async () => {
      discover.disabled = true;
      try {
        const applicant = panel.profileId?.();
        if (!applicant) throw Error('Select your applicant profile.');
        const result = await api('/campaign-discovery', 'POST', {applicant_id: applicant, action: 'start'});
        searchStatus.textContent = result.summary;
      } catch (e) { searchStatus.textContent = e.message; }
      finally { discover.disabled = false; }
    };
    previewJobs.onclick = async () => {
      previewJobs.disabled = true; previewList.replaceChildren();
      try {
        const applicant = panel.profileId?.();
        if (!applicant) throw Error('Select your applicant profile.');
        const result = await api('/automatic-campaign/preview?applicant_id=' + encodeURIComponent(applicant));
        searchStatus.textContent = result.fresh_eligible + ' eligible now · ' + result.skipped + ' skipped';
        for (const row of result.next || []) previewList.append(element('li', row.company + ' — ' + row.title + ' (' + row.route + ')'));
        for (const row of result.reasons || []) previewList.append(element('li', row.count + ' skipped · ' + row.reason));
      } catch (e) { searchStatus.textContent = e.message; }
      finally { previewJobs.disabled = false; }
    };
    panel.append(discover, previewJobs, searchStatus, previewList);
    panel.update = next => {
      current = next;
      if (!edited && next.submission_limit) target.value = String(next.submission_limit);
      if (next.enabled) continuous.checked = !!next.continuous;
      show();
    };
    panel.startOptions = () => {
      if (loading || error || preview) throw Error('Finish loading or importing the tracker first.');
      if (!continuous.checked && (!Number.isSafeInteger(value()) || value() < 1)) throw Error('Enter a positive whole-number target.');
      return {submission_limit: continuous.checked ? null : value(), ...(lane.value ? {ledger_lane: lane.value} : {})};
    };
    panel.bind = button => { panel.start = button; show(); };
    readSaved(campaign.ledger_lane);
    return panel;
  }
  globalThis.ApplyPilotCampaignControls = {mount};
})();

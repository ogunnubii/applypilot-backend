/* The authenticated dashboard owns the session and supplies its existing API client. */
globalThis.ApplyPilotPickle = (() => {
  const element = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function publicLink(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch { return null; }
  }

  function requestMessage(error) {
    if (/\bHTTP 429\b/i.test(error.message)) {
      return 'This service is limiting requests. Wait a few minutes, then try again.';
    }
    if (error.status === 429) return 'Too many requests are running. Wait a moment, then try again.';
    return error.message;
  }

  function mount(panel, api, isCurrent) {
    const title = element('h1', 'Pickle');
    title.id = 'pickle-title';
    const description = element('p', 'Search an employer’s job openings. Add a role to ApplyPilot when you want it screened.');
    const form = element('form');
    const employerLabel = element('label', 'Employer'), employer = element('select');
    employer.name = 'employer'; employer.required = true;
    const queryLabel = element('label', 'Job title or keyword'), query = element('input');
    query.name = 'query'; query.type = 'search'; query.maxLength = 64;
    const search = element('button', 'Search openings');
    search.type = 'submit'; search.className = 'primary';
    employerLabel.append(employer); queryLabel.append(query);
    form.append(employerLabel, queryLabel, search);

    const status = element('p'), results = element('ul'), source = element('small');
    const resultSource = element('p');
    resultSource.hidden = true;
    status.setAttribute('role', 'status'); results.setAttribute('aria-label', 'Matching openings');
    const retry = element('button', 'Reload employers');
    retry.type = 'button'; retry.hidden = true;
    const daily = element('details'), summary = element('summary', 'Daily search');
    const dailyInfo = element('p'), dailyStatus = element('p');
    dailyStatus.setAttribute('role', 'status');
    const save = element('button', 'Run this search daily');
    const stop = element('button', 'Turn off daily search');
    const reload = element('button', 'Reload daily search');
    const rotate = element('button', 'Search across employers every 15 minutes');
    for (const button of [save, stop, reload, rotate]) button.type = 'button';
    stop.hidden = reload.hidden = true;
    daily.append(summary, element('p', 'Schedule one employer daily or rotate through employer boards every 15 minutes. Matching openings go to ApplyPilot for screening.'), dailyInfo, save, stop, reload, dailyStatus, rotate);
    panel.replaceChildren(title, description, form, daily, status, retry, resultSource, results, source);
    panel.hidden = false;

    let searching = false, hasEmployers = false, imports = 0;
    let schedule = null, scheduleBusy = false, employerNames = new Map();
    const criteria = () => ({employer:employer.value, query:query.value.trim()});
    function updateControls() {
      employer.disabled = query.disabled = search.disabled = !hasEmployers || searching || imports > 0;
      save.disabled = !schedule || scheduleBusy || !hasEmployers;
      rotate.disabled = save.disabled;
      stop.disabled = !schedule?.enabled || scheduleBusy;
      reload.disabled = scheduleBusy;
    }

    function renderSchedule() {
      const rotating = schedule.mode === 'rotation' && schedule.enabled;
      summary.textContent = rotating ? 'Employer rotation · On' : (schedule.enabled ? 'Daily search · On' : 'Daily search · Off');
      save.textContent = rotating ? 'Switch to this employer daily' : (schedule.enabled ? 'Update daily search from the fields above' : 'Run this search daily');
      stop.textContent = rotating ? 'Turn off employer rotation' : 'Turn off daily search';
      stop.hidden = !schedule.enabled;
      const lines = [];
      if (schedule.enabled) {
        const name = employerNames.get(schedule.employer) || schedule.employer;
        if (rotating) lines.push('Checks one of '+schedule.employerCount+' employers every 15 minutes.');
        else lines.push([name, schedule.query].filter(Boolean).join(' · '));
      }
      const runTime = value => {
        if (!value) return '';
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
      };
      const previous = runTime(schedule.lastRunAt), next = runTime(schedule.nextRunAt);
      if (previous) {
        let lastRun = 'Last run ' + previous;
        if (Number.isInteger(schedule.lastAdded)) lastRun += ' · ' + schedule.lastAdded + ' added for screening';
        lines.push(lastRun + '.');
      }
      if (schedule.lastMessage) lines.push(schedule.lastMessage);
      if (schedule.running) lines.push('Search in progress.');
      if (schedule.enabled && next) lines.push('Next run ' + next + '.');
      dailyInfo.textContent = lines.join(' ');
    }

    async function requestSchedule(change) {
      if (scheduleBusy || !isCurrent()) return;
      scheduleBusy = true; reload.hidden = true; updateControls();
      dailyStatus.textContent = change ? 'Saving search schedule…' : 'Loading search schedule…';
      try {
        const data = change ? await api('/pickle/schedule', 'POST', change) : await api('/pickle/schedule');
        if (!isCurrent()) return;
        if (typeof data?.enabled !== 'boolean') throw Error('The server returned an incomplete schedule.');
        schedule = data;
        renderSchedule();
        const label = schedule.mode === 'rotation' ? 'Employer rotation' : 'Daily search';
        dailyStatus.textContent = change ? label + (schedule.enabled ? ' saved.' : ' turned off.') : '';
      } catch (error) {
        if (!isCurrent()) return;
        schedule = null;
        stop.hidden = true; reload.hidden = false;
        summary.textContent = 'Daily search';
        dailyInfo.textContent = '';
        dailyStatus.textContent = 'Could not confirm the daily search settings. ' + requestMessage(error);
      } finally {
        scheduleBusy = false;
        if (isCurrent()) updateControls();
      }
    }
    save.onclick = () => {
      if (!save.disabled) return requestSchedule({enabled:true, ...criteria(), ...(schedule.mode==='rotation'?{mode:'daily'}:{})});
    };
    rotate.onclick = () => {
      if (!rotate.disabled) return requestSchedule({enabled:true, ...criteria(), mode:'rotation'});
    };
    stop.onclick = () => {
      if (!stop.disabled) return requestSchedule({enabled:false, employer:schedule.employer, query:schedule.query});
    };
    reload.onclick = () => requestSchedule();

    async function loadEmployers() {
      retry.hidden = true;
      updateControls(); status.textContent = 'Loading employers…';
      try {
        const data = await api('/pickle/preview');
        if (!isCurrent()) return;
        const choices = (data.employers || []).filter(item => item.key && item.name);
        if (!choices.length) throw Error('No employers are available to search.');
        employerNames = new Map(choices.map(item => [item.key, item.name]));
        if (schedule) renderSchedule();
        employer.replaceChildren();
        for (const item of choices) {
          const option = element('option', item.name); option.value = item.key;
          employer.append(option);
        }
        employer.value = choices.some(item => item.key === data.defaultEmployer) ? data.defaultEmployer : choices[0].key;
        query.value = data.defaultQuery || '';
        const url = publicLink(data.upstream?.url);
        if (url) {
          const link = element('a', 'Pickle source code');
          link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer';
          source.replaceChildren(link);
        }
        hasEmployers = true;
        status.textContent = '';
      } catch (error) {
        if (!isCurrent()) return;
        status.textContent = requestMessage(error); retry.hidden = false;
      } finally { if (isCurrent()) updateControls(); }
    }

    function opening(job, criteria) {
      const item = element('li'), detail = element('div');
      const url = publicLink(job.url);
      const headline = element(url ? 'a' : 'strong', job.title || 'Employer opening');
      if (url) { headline.href = url; headline.target = '_blank'; headline.rel = 'noopener noreferrer'; }
      detail.append(headline, element('p', [job.company, job.location].filter(Boolean).join(' · ')));
      item.append(detail);
      if (url) {
        const action = element('button', 'Add to ApplyPilot');
        action.type = 'button';
        action.onclick = async () => {
          if (action.disabled || searching || !isCurrent()) return;
          action.disabled = true; action.textContent = 'Adding…'; imports++; updateControls();
          try {
            const added = await api('/pickle/import', 'POST', {...criteria, url:job.url});
            if (!isCurrent()) return;
            if (added.added > 0) action.textContent = 'Added for screening';
            else if (added.repeated > 0) action.textContent = 'Already in intake';
            else throw Error('ApplyPilot could not verify the intake result.');
            status.textContent = (job.title || 'Opening') + ' · ' + action.textContent;
          } catch (error) {
            if (!isCurrent()) return;
            action.disabled = false; action.textContent = 'Add to ApplyPilot'; status.textContent = requestMessage(error);
          } finally { imports--; if (isCurrent()) updateControls(); }
        };
        item.append(action);
      }
      return item;
    }

    retry.onclick = loadEmployers;
    form.onsubmit = async event => {
      event.preventDefault();
      if (!hasEmployers || searching || imports || !isCurrent()) return;
      const searchCriteria = criteria();
      searching = true; updateControls(); results.replaceChildren();
      resultSource.hidden = true; resultSource.textContent = '';
      status.textContent = 'Searching openings…';
      try {
        const data = await api('/pickle/preview', 'POST', searchCriteria);
        if (!isCurrent()) return;
        if (!Array.isArray(data.jobs)) throw Error('The preview did not return a list of openings.');
        const name = typeof data.source?.name === 'string' ? data.source.name.trim() : '';
        if (name) { resultSource.textContent = 'Source · ' + name; resultSource.hidden = false; }
        for (const job of data.jobs) results.append(opening(job, searchCriteria));
        const n = data.jobs.length;
        status.textContent = n === 0 ? 'No openings matched. Try another keyword or employer.'
          : Number.isInteger(data.total) && data.total > n ? 'Showing ' + n + ' of ' + data.total + ' openings.'
          : n + (n === 1 ? ' opening found.' : ' openings found.');
      } catch (error) { if (isCurrent()) status.textContent = requestMessage(error); }
      finally { searching = false; if (isCurrent()) updateControls(); }
    };
    return Promise.all([loadEmployers(), requestSchedule()]);
  }
  return {mount};
})();

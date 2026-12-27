// Response Performance in the Vault: which model and source to show, and how to word it. Pure functions: nothing here
// asks the app for anything, starts a test or fills in a missing figure. English text goes through `tr` with {placeholders}.
export const NONE = '–';
export const SOURCE_LABELS = { passive: 'Your requests', benchmark: 'Speed test' };

const REASONS = {
  changed: 'The key, model or price changed, so the test stopped.',
  gateway_stopped: 'The gateway is stopped. Restart it, then test again.',
  timeout: 'The model did not finish within 30 seconds.',
  rate_limited: 'The provider is limiting requests. Try again later.',
  interrupted: 'The reply was cut off before it finished.',
  error: 'The provider returned an error.'
};
const fill = (text, values) => Object.entries(values).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v), text);
const real = (v) => typeof v === 'number' && Number.isFinite(v);

export function durationText(ms) {
  if (!real(ms) || ms < 0) return NONE;
  if (ms < 999.5) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(ms < 9995 ? 2 : 1)} s`;
}
export function speedText(perSecond, tr = (s) => s) {
  if (!real(perSecond) || perSecond <= 0) return NONE;
  return fill(tr('{n} tokens/s'), { n: perSecond < 10 ? perSecond.toFixed(1) : String(Math.round(perSecond)) });
}
/** Never rounds up to 100% when something failed, or down to 0% when something worked. */
export function reliabilityText(ratio) {
  if (!real(ratio)) return NONE;
  if (ratio >= 1) return '100%';
  if (ratio <= 0) return '0%';
  return `${Math.min(99, Math.max(1, Math.round(ratio * 100)))}%`;
}

/** Every model that can be picked: seen in requests (newest first), set in a fallback chain, then the provider's default. */
export function modelChoices(data) {
  return [...new Set([...(data?.models || []).map(m => m.model), ...(data?.routed || []), ...(data?.known || [])].filter(Boolean))];
}
/** The model you picked, else the most recently seen one, else one set in a chain. A provider's default is only offered. */
export function pickModel(data, chosen = '') {
  if (chosen && modelChoices(data).includes(chosen)) return chosen;
  return data?.models?.[0]?.model || data?.routed?.[0] || '';
}
/** Which measurements to show: the ones you picked, else the newer. Normal requests and speed tests are never mixed. */
export function pickSource(row, chosen = '') {
  if (row?.[chosen]) return chosen;
  const found = ['passive', 'benchmark'].filter(s => row?.[s]);
  return found.sort((a, b) => row[b].lastAt - row[a].lastAt)[0] || '';
}

/** The four figures for one summary (or null, when nothing was measured). */
export function figures(summary, tr = (s) => s) {
  const samples = (n) => (n ? fill(tr(n === 1 ? '{n} sample' : '{n} samples'), { n }) : tr('Not measured'));
  const timed = (id, label, metric, text) => ({ id, label: tr(label), value: metric?.n ? text(metric.p50) : NONE, note: samples(metric?.n || 0) });
  const attempts = summary?.attempts || 0;
  return [
    timed('ttft', 'First response', summary?.ttft, durationText),
    timed('speed', 'Generation speed', summary?.speed, v => speedText(v, tr)),
    timed('total', 'Total response time', summary?.total, durationText),
    { id: 'reliability', label: tr('Reliability'), value: reliabilityText(attempts ? summary.reliability : null),
      note: attempts ? fill(tr('{ok} of {n} worked'), { ok: summary.ok, n: attempts }) : tr('Not measured') }
  ];
}
/** Typical and slow (p50 and p95), only when at least one figure has enough samples for a p95. */
export function spread(summary, tr = (s) => s) {
  const rows = [['ttft', 'First response', durationText], ['speed', 'Generation speed', v => speedText(v, tr)], ['total', 'Total response time', durationText]]
    .filter(([id]) => real(summary?.[id]?.p95))
    .map(([id, label, text]) => ({ id, label: tr(label), p50: text(summary[id].p50), p95: text(summary[id].p95), n: summary[id].n }));
  return rows;
}

/** What the speed test of this model is doing, in words. `busy` is true while requests may still be sent. */
export function testStatus(data, model, { reviewing = false } = {}, tr = (s) => s) {
  const say = (state, text, values = {}, extra = '') => ({ state, busy: state === 'running', text: [fill(tr(text), values), extra && tr(extra)].filter(Boolean).join(' ') });
  const run = (data?.tests || []).find(t => t.model === model);
  if (run?.state === 'running') return say('running', 'Testing: {done} of {total} requests finished.', run);
  if (reviewing) return say('reviewing', 'Review the test. Nothing has been sent.');
  const reason = REASONS[run?.reason] || '';
  switch (run?.state) {
    case 'completed': return say('completed', 'Test finished. {total} of {total} requests measured.', run);
    case 'partial': return run.done === run.total ? say('partial', 'Partly measured. This provider did not report every figure.')
      : say('partial', 'Partly measured. {done} of {total} requests finished.', run, reason);
    case 'cancelled': return say('cancelled', 'Test cancelled. No more requests will be sent.');
    case 'rate_limited': return say('rate_limited', 'Rate limited.', {}, REASONS.rate_limited);
    case 'failed': return say('failed', 'Test failed.', {}, reason || REASONS.error);
    case 'unavailable': return say('unavailable', 'Test not available.', {}, reason);
  }
  if (data && !data.testable) return say('unavailable', 'Test not available.', {}, 'Check this key first. Only a working chat key can be tested.');
  if (!model) return say('unavailable', data ? 'Choose a model to see its response times.' : '');
  return say('idle', '');
}
/** What a review says about money. Only a verified price gives an amount. */
export function costLine(review, tr = (s) => s) {
  if (review.priceKind === 'paid') return fill(tr('This test may cost up to ${usd}.'), { usd: review.maxUsd < 0.01 ? review.maxUsd.toFixed(5) : review.maxUsd.toFixed(2) });
  return tr({ free: 'This model has a verified zero price.', allowance: 'This uses your provider\'s free allowance, which can run out.' }[review.priceKind] || 'The price of this model is unknown. Your provider may charge you.');
}

/** The section under the key's figures. `p` is { data, model, source, reviewing, error }; `when` formats a time. */
export function responsePerformance(p, { esc, tr, when }) {
  const { data } = p;
  const head = `<h3>${esc(tr('Response Performance'))}</h3>`;
  if (!data) return `${head}<p class="small muted">${esc(tr(p.error ? 'Could not load response times.' : 'Loading…'))}</p>`;
  const model = pickModel(data, p.model);
  const choices = modelChoices(data);
  const row = data.models.find(m => m.model === model);
  const source = pickSource(row, p.source);
  const summary = source ? row[source] : null;
  const status = testStatus(data, model, p, tr);
  const both = row?.passive && row?.benchmark;
  const slow = spread(summary, tr);
  const picker = choices.length ? `<label class="rp-model"><span class="small muted">${esc(tr('Model'))}</span>
      <select id="rpModel">${model ? '' : `<option value="" selected>${esc(tr('Choose a model'))}</option>`}${choices.map(m => `<option value="${esc(m)}"${m === model ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select></label>` : '';
  const from = summary ? [tr(SOURCE_LABELS[source]), fill(tr('last measured {when}'), { when: when(summary.lastAt) })].join(' · ') : tr(model ? 'Not measured yet. Figures appear after your apps use this model, or after a speed test.' : 'No model has been used with this key yet.');
  return `<div class="rp-head">${head}${picker}</div>
    ${both ? `<div class="seg rp-source" role="group" aria-label="${esc(tr('Measured from'))}">${['passive', 'benchmark'].map(s => `<button type="button" data-act="rpSource" data-source="${s}" aria-pressed="${s === source}">${esc(tr(SOURCE_LABELS[s]))}</button>`).join('')}</div>` : ''}
    <dl class="rp-figs">${figures(summary, tr).map(f => `<div class="rp-fig${f.value === NONE ? ' none' : ''}" data-rp="${f.id}"><dt>${esc(f.label)}</dt><dd><b>${esc(f.value)}</b><span class="small muted">${esc(f.note)}</span></dd></div>`).join('')}</dl>
    <p class="small muted rp-from">${esc(from)}${summary?.stale ? ` <span class="tag rp-stale">${esc(tr('Out of date'))}</span>` : ''}</p>
    ${slow.length ? `<details class="inline-details rp-more"${p.more ? ' open' : ''}><summary>${esc(tr('Typical and slowest'))}</summary>
      <table class="rp-spread"><thead><tr><th scope="col">${esc(tr('Figure'))}</th><th scope="col">${esc(tr('Typical (p50)'))}</th><th scope="col">p95</th></tr></thead>
      <tbody>${slow.map(r => `<tr><th scope="row">${esc(r.label)}</th><td>${esc(r.p50)}</td><td>${esc(r.p95)}</td></tr>`).join('')}</tbody></table></details>` : ''}
    <div class="row rp-test" data-rp-state="${status.state}">
      ${status.busy ? `<button type="button" class="btn sm" data-act="rpCancel">${esc(tr('Cancel test'))}</button>` : `<button type="button" class="btn sm" data-act="rpTest"${!data.testable || !model || status.state === 'reviewing' ? ' disabled' : ''}>${esc(tr('Test response speed'))}</button>`}
      <span class="small grow rp-status rp-${status.state}">${esc(status.text)}</span></div>`;
}

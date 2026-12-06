import assert from 'node:assert/strict';
import test from 'node:test';
import { previewOpenRouterFreeWorkflow } from '../src/core/hosted-workflow.js';

const MODELS = ['example/alpha:free', 'example/beta:free'];
const freePricing = { prompt: '0', completion: '0.000', request: 0 };
const freeCatalog = MODELS.map(id => ({ id, pricing: freePricing }));
const responseWith = body => async () => Response.json(body);

test('OpenRouter preview fetches only the fixed unauthenticated pricing catalog', async () => {
  let attempts = 0;
  const plan = await previewOpenRouterFreeWorkflow(MODELS, {
    fetchImpl: async (url, opts) => {
      attempts++;
      assert.equal(url, 'https://openrouter.ai/api/v1/models');
      assert.equal(opts.method, 'GET');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.credentials, 'omit');
      assert.deepEqual(opts.headers, { Accept: 'application/json' });
      assert.equal(opts.body, undefined);
      return Response.json({ data: freeCatalog });
    }
  });
  assert.equal(attempts, 1);
  assert.deepEqual(plan.models, MODELS);
  assert.equal(plan.catalogPricingVerified, true);
  assert.equal(plan.executionAvailable, false);
  assert.match(plan.reason, /BYOK/);
});

test('OpenRouter preview rejects paid variants, aliases, and non-ID selections before catalog requests', async () => {
  for (const bad of ['example/alpha', 'openrouter/router:free', 'https://example.com/a:free', 'example/a:free\n', null]) {
    await assert.rejects(previewOpenRouterFreeWorkflow([bad, MODELS[1]], {
      fetchImpl: () => assert.fail('invalid model should not fetch')
    }), /exact OpenRouter model IDs/);
  }
});

test('OpenRouter preview fails closed for paid, missing, ambiguous, or incomplete catalog prices', async () => {
  for (const data of [
    freeCatalog.slice(0, 1),
    [...freeCatalog, freeCatalog[0]],
    [freeCatalog[0], { id: MODELS[1], pricing: { prompt: '0' } }],
    [freeCatalog[0], { id: MODELS[1], pricing: { ...freePricing, request: '' } }],
    [freeCatalog[0], { id: MODELS[1], pricing: { ...freePricing, internal_reasoning: '0.000001' } }],
    [freeCatalog[0], { id: MODELS[1], pricing: { ...freePricing, request: '1e-999' } }]
  ]) {
    await assert.rejects(previewOpenRouterFreeWorkflow(MODELS, {
      fetchImpl: responseWith({ data })
    }), /unavailable or does not list exclusively zero prices/);
  }
});

test('OpenRouter preview does not expose transport errors or accept unbounded bodies', async () => {
  for (const fetchImpl of [
    async () => { throw new Error('raw sensitive detail'); },
    async () => new Response('raw sensitive detail', { status: 500 }),
    async () => new Response(Buffer.alloc(4 * 1024 * 1024 + 1, 32))
  ]) {
    await assert.rejects(previewOpenRouterFreeWorkflow(MODELS, { fetchImpl }), {
      message: 'Could not verify prices in the public OpenRouter model catalog.'
    });
  }
});

test('both hosted catalogs are inspected without keys, prompts or execution permissions', async () => {
  const { listHostedFreeCandidates } = await import('../src/core/hosted-workflow.js');
  const entry = id => ({ id, pricing: freePricing, architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    supported_parameters: ['max_tokens'] });
  for (const [provider, endpoint] of [
    ['nous', 'https://inference-api.nousresearch.com/v1/models'],
    ['openrouter', 'https://openrouter.ai/api/v1/models']
  ]) {
    const seen = [];
    const price = await listHostedFreeCandidates(provider, { fetchImpl: async (url, opts) => {
      seen.push(url);
      assert.equal(opts.method, 'GET');
      assert.equal(opts.redirect, 'error');
      assert.equal(opts.credentials, 'omit');
      assert.deepEqual(opts.headers, { Accept: 'application/json' });
      assert.equal(opts.body, undefined);
      return Response.json({ data: [entry('vendor/yes:free'), entry('vendor/no-alias'), entry('openrouter/unpinned:free'),
        entry('vendor/duplicate:free'), entry('vendor/duplicate:free'),
        { ...entry('vendor/unbounded:free'), supported_parameters: [] },
        { ...entry('vendor/paid-feature:free'), pricing: { ...freePricing, image: '0.01' } },
        { ...entry('vendor/no-text:free'), architecture: { input_modalities: ['image'], output_modalities: ['text'] } }] });
    } });
    assert.deepEqual(seen, [endpoint]);
    assert.deepEqual(price.models, ['vendor/yes:free']);
    assert.equal(price.catalogPricingVerified, true);
    assert.equal(price.executionAvailable, false);
  }
  await assert.rejects(listHostedFreeCandidates('https://example.invalid', { fetchImpl: () => assert.fail() }), /Select nous/);
  assert.deepEqual(await listHostedFreeCandidates('nous', { fetchImpl: () => { throw Error('sensitive'); } }), {
    provider: 'nous', models: [], catalogPricingVerified: false, executionAvailable: false, reason: 'catalog-unavailable'
  });
});

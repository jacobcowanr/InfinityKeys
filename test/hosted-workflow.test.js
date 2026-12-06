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

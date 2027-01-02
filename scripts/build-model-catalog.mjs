#!/usr/bin/env node
// Writes data/models-catalog.json, the copy of the model catalogs inside the app. Public lists only; no key is used.
// Usage: node scripts/build-model-catalog.mjs [folder with <source>.json files, instead of downloading]
import fs from 'node:fs';
import path from 'node:path';
import { SOURCES, fetchJsonBounded, readSource } from '../src/core/model-catalog.js';

const dir = process.argv[2], sources = {}, at = new Date().toISOString();
for (const [id, s] of Object.entries(SOURCES)) {
  const json = dir
    ? JSON.parse(fs.readFileSync(path.join(dir, `${id}.json`), 'utf8'))
    : (await fetchJsonBounded(s.url, { maxBytes: s.max, headers: { Accept: 'application/json' } })).json;
  sources[id] = { at, data: readSource(id, json) };
}
const file = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'data', 'models-catalog.json');
fs.writeFileSync(file, `${JSON.stringify({ v: 1, notice: 'Model facts from Models.dev (MIT, Copyright (c) 2025 models.dev) and the public model lists of OpenRouter, OpenCode, Nous Research and Hermes Agent. See THIRD_PARTY_NOTICES.md.', sources })}\n`);
console.log(`${file}: ${fs.statSync(file).size} bytes`);

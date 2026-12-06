import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { isWav, speechText } from '../src/core/local-speech.js';

test('local speech accepts only bounded plain text and a valid WAV header', () => {
  assert.equal(speechText({input:'Hello\nworld.'}), 'Hello\nworld.');
  for (const request of [{input:''}, {input:'é'.repeat(801)}, {input:'[[pbas]] Hello'}, {input:'Hi\u0000'}, {input:'Hello', voice:'custom'}]) {
    assert.throws(() => speechText(request), /plain text/);
  }
  assert.equal(isWav(Buffer.from('RIFF____WAVE')), false);
});

test('speech is local and explicit, blocks secrets, does not call a provider, and buffers audio privately', async t => {
  const home = tempHome();
  const { Vault } = await import('../src/core/vault.js');
  const { createGateway, readGatewayLog } = await import('../src/core/gateway.js');
  const v = new Vault().init();
  const key = v.getSettings().universalKey;
  const scoped = v.createScopedKey({label:'No local speech'}).key;
  const wave = Buffer.alloc(46);
  wave.write('RIFF',0); wave.writeUInt32LE(wave.length-8,4); wave.write('WAVE',8);
  const seen = [];
  let release;
  const gw = createGateway({vault:v, fetchImpl:async()=>{ throw Error('speech must not call a provider'); },
    renderSpeech:async input=>{ seen.push(input); if(input === 'Hold request') await new Promise(r=>{ release=r; }); return wave; }});
  const url = `http://127.0.0.1:${await gw.start(0)}/infinitykeys/media/speech`;
  t.after(async ()=>{ await gw.stop(); fs.rmSync(home,{recursive:true,force:true}); });
  const send=(input,token=key,more={})=>fetch(url,{method:'POST', headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`,...more},
     body:JSON.stringify({input})});
  for (const [input, token, more, code] of [
    ['Hi',scoped,{},403], ['Hi',key,{Origin:new URL(url).origin},403],
    ['[[inpt PHON]]',key,{},400], [key,key,{},400]
  ]) {
    const r=await send(input,token,more); assert.equal(r.status,code); await r.text();
  }
  assert.deepEqual(seen,[]);
  let r=await send('Private example phrase.');
  assert.equal(r.status,200);
  assert.equal(r.headers.get('content-type'),'audio/wav');
  assert.equal(r.headers.get('cache-control'),'no-store');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),wave);
  const first=send('Hold request');
  try {
    for(let i=0;i<50 && !release;i++) await new Promise(r=>setTimeout(r,10));
    assert.ok(release);
    r=await send('Second request');
    assert.equal(r.status,429); await r.text();
  } finally { release?.(); await (await first).arrayBuffer(); }
  assert.doesNotMatch(JSON.stringify(readGatewayLog()),/Private example phrase|Hold request|Second request/);
  assert.ok(!JSON.stringify(readGatewayLog()).includes(key));
});

test('the private WAV writer refuses existing files and leaves no temporary copy', async t => {
  const dir = fs.mkdtempSync((await import('node:os')).tmpdir() + '/ik-speech-output-');
  t.after(() => fs.rmSync(dir,{recursive:true,force:true}));
  const {writePrivate}=await import('../src/core/exporter.js');
  const dest=dir+'/output.wav';
  writePrivate(dest,Buffer.from([0,1,2]),{replace:false});
  assert.throws(()=>writePrivate(dest,Buffer.from([3,4]),{replace:false}), /already exists/);
  assert.deepEqual(fs.readFileSync(dest),Buffer.from([0,1,2]));
  assert.deepEqual(fs.readdirSync(dir),['output.wav']);
});

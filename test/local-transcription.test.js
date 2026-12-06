import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tempHome } from './helpers.js';
import { normalizeTranscriptionWav } from '../src/core/local-transcription.js';

const pcm = (rate = 22050, samples = 1000) => {
  const a = Buffer.alloc(44 + samples * 2);
  a.write('RIFF',0); a.writeUInt32LE(a.length-8,4); a.write('WAVEfmt ',8); a.writeUInt32LE(16,16);
  a.writeUInt16LE(1,20); a.writeUInt16LE(1,22); a.writeUInt32LE(rate,24); a.writeUInt32LE(rate*2,28);
  a.writeUInt16LE(2,32); a.writeUInt16LE(16,34); a.write('data',36); a.writeUInt32LE(samples*2,40);
  return a;
};

test('offline transcription validates and normalizes WAV without forwarding container metadata', () => {
  const wav = pcm();
  const junk=Buffer.concat([Buffer.from('JUNK'),Buffer.from([4,0,0,0]),Buffer.from('note')]);
  const wrapped=Buffer.concat([wav.subarray(0,36),junk,wav.subarray(36)]);
  wrapped.writeUInt32LE(wrapped.length-8,4);
  const bytes=normalizeTranscriptionWav(wrapped);
  assert.equal(bytes.readUInt32LE(24),16000);
  assert.equal(bytes.readUInt32LE(40),2*Math.floor(1000*16000/22050));
  assert.doesNotMatch(bytes.toString('latin1'),/JUNK|note/);
  assert.throws(()=>normalizeTranscriptionWav(wav.subarray(0,-1)),/PCM WAV/);
  assert.throws(()=>normalizeTranscriptionWav(pcm(48001)),/PCM WAV/);
  assert.throws(()=>normalizeTranscriptionWav(pcm(16000,1920001)),/PCM WAV/);
  const stereo=pcm(); stereo.writeUInt16LE(2,22);
  assert.throws(()=>normalizeTranscriptionWav(stereo),/PCM WAV/);
});

test('gateway sends only normalized WAV to the offline engine and never logs a transcript', async t => {
  const home=tempHome();
  const {Vault}=await import('../src/core/vault.js');
  const {createGateway,readGatewayLog}=await import('../src/core/gateway.js');
  const v=new Vault().init();
  const token=v.getSettings().universalKey;
  const scoped=v.createScopedKey({label:'No media'}).key;
  let n=0; let secretResult=false;
  const g=createGateway({vault:v, fetchImpl:()=>{throw Error('No provider calls allowed');}, transcribe:async wav=>{
    n++; assert.equal(wav.readUInt32LE(24),16000);
    return secretResult ? token : 'A private sample transcript.';
  }});
  const url=`http://127.0.0.1:${await g.start(0)}/infinitykeys/media/transcribe`;
  t.after(async()=>{await g.stop(); fs.rmSync(home,{recursive:true,force:true});});
  const send=(body,key=token,extra={})=>fetch(url,{method:'POST', headers:{Authorization:`Bearer ${key}`,'Content-Type':'audio/wav',...extra},body});
  for (const [payload,key,extra,expect] of [[Buffer.from('Not WAV'),token,{},400],[pcm(),scoped,{},403],
      [pcm(),token,{Origin:new URL(url).origin},403],[pcm(),token,{'Content-Type':'audio/mpeg'},415]]) {
    const r=await send(payload,key,extra); assert.equal(r.status,expect); await r.text();
  }
  assert.equal(n,0);
  let r=await send(pcm());
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{text:'A private sample transcript.',language:'en',provider:'whisper-local'});
  secretResult=true;
  r=await send(pcm()); assert.equal(r.status,400); assert.ok(!(await r.text()).includes(token));
  assert.equal(n,2);
  assert.doesNotMatch(JSON.stringify(readGatewayLog()),/private sample transcript/);
});

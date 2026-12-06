import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { canonicalizeAiff, stripAndValidateMp3 } from '../src/core/local-audio-formats.js';
import { tempHome } from './helpers.js';
import { localTranscriptionFormat, normalizeTranscriptionAudio, normalizeTranscriptionWav } from '../src/core/local-transcription.js';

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
      [pcm(),token,{Origin:new URL(url).origin},403],[pcm(),token,{'Content-Type':'audio/mpeg'},400],
      [pcm(),token,{'Content-Type':'audio/mp4'},415]]) {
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

test('local media accepts only explicitly supported media types and rejects disguised bytes', async () => {
  assert.equal(localTranscriptionFormat(' AUDIO/MPEG '), 'mp3');
  assert.equal(localTranscriptionFormat('audio/x-aiff'), 'aiff');
  assert.equal(localTranscriptionFormat('audio/wav'), 'wav');
  assert.equal(localTranscriptionFormat('audio/mp4'), null);
  assert.equal(localTranscriptionFormat('audio/mpeg; anything=true'), null);
  for (const format of ['mp3', 'aiff', 'https://example.test/audio.wav']) {
    await assert.rejects(normalizeTranscriptionAudio(pcm(), { format }), /valid MP3 or/);
  }
});

const aiff = () => {
  const a = Buffer.alloc(54 + 6400);
  a.write('FORM'); a.writeUInt32BE(a.length - 8, 4); a.write('AIFFCOMM', 8); a.writeUInt32BE(18, 16);
  a.writeUInt16BE(2, 20); a.writeUInt32BE(1600, 22); a.writeUInt16BE(16, 26);
  a.writeUInt16BE(16383 + 13, 28); a.writeBigUInt64BE(16000n << 50n, 30);
  a.write('SSND', 38); a.writeUInt32BE(a.length - 46, 42);
  return a;
};

test('AIFF strips extra chunks and validates sample accounting before decode', () => {
  const canonical = aiff(), invalid = () => new Error('invalid');
  const tagged = Buffer.concat([canonical, Buffer.from('ANNO\x00\x00\x00\x04note', 'latin1')]);
  tagged.writeUInt32BE(tagged.length - 8, 4);
  assert.deepEqual(canonicalizeAiff(tagged, 120, invalid), canonical);
  const wrongSampleCount = Buffer.from(canonical); wrongSampleCount.writeUInt32BE(1601, 22);
  assert.throws(() => canonicalizeAiff(wrongSampleCount, 120, invalid), /invalid/);
  assert.throws(() => canonicalizeAiff(tagged.subarray(0, -1), 120, invalid), /invalid/);
});

test('MP3 validates a complete bounded stream and strips both ID3 tags', () => {
  const frame = Buffer.alloc(417), invalid = () => new Error('invalid');
  frame.set([0xff, 0xfb, 0x90, 0x00]); // MPEG1 Layer III 128 kbps at 44.1 kHz
  const frames = Buffer.concat([frame, frame]);
  const tag = Buffer.alloc(128); tag.write('TAG');
  const tagged = Buffer.concat([Buffer.from([73,68,51,3,0,0,0,0,0,4]), Buffer.from('note'), frames, tag]);
  assert.deepEqual(stripAndValidateMp3(tagged, 120, invalid), frames);
  assert.throws(() => stripAndValidateMp3(frames.subarray(0, -1), 120, invalid), /invalid/);
  assert.throws(() => stripAndValidateMp3(frames, 0.05, invalid), /invalid/);
});

test('native conversion returns canonical mono PCM from local AIFF', {skip: process.platform !== 'darwin'}, async () => {
  const wav = await normalizeTranscriptionAudio(aiff(), { format: 'aiff' });
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt32LE(40), 3200);
});

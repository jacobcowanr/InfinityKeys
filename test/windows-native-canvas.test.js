import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const tar=require('tar');
const {ensureWindowsCanvas,verifyWindowsCanvas}=require('../build/windows-native-canvas.cjs');
const dep='@napi-rs/canvas-win32-arm64-msvc', bin='skia.win32-arm64-msvc.node';
async function setup(t, machine=0xaa64) {
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'ik-canvas-test-'));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const resources=path.join(tmp,'resources'), modules=path.join(resources,'app','node_modules'), src=path.join(tmp,'package');
 fs.mkdirSync(path.join(modules,'@napi-rs/canvas'),{recursive:true});
 fs.writeFileSync(path.join(modules,'@napi-rs/canvas','package.json'),JSON.stringify({version:'1.1.1'}));
 fs.mkdirSync(src);
 fs.writeFileSync(path.join(src,'package.json'),JSON.stringify({name:dep,version:'1.1.1',main:bin}));
 const pe=Buffer.alloc(134);pe.writeUInt16LE(0x5a4d,0);pe.writeUInt32LE(128,0x3c);pe.writeUInt32LE(0x4550,128);pe.writeUInt16LE(machine,132);
 fs.writeFileSync(path.join(src,bin),pe);
 fs.writeFileSync(path.join(src,'unused.txt'),'fixture');
 const archive=path.join(tmp,'test.tgz');await tar.c({cwd:tmp,file:archive,gzip:true},['package']);
 const bytes=fs.readFileSync(archive);
 const lock={packages:{
  'node_modules/@napi-rs/canvas':{version:'1.1.1',optionalDependencies:{[dep]:'1.1.1'}},
  [`node_modules/${dep}`]:{version:'1.1.1',resolved:'https://registry.npmjs.org/@napi-rs/canvas-win32-arm64-msvc/-/canvas-win32-arm64-msvc-1.1.1.tgz',integrity:'sha512-'+createHash('sha512').update(bytes).digest('base64')}
 }};
 return {resources,modules,bytes,lock,dst:path.join(modules,dep)};
}
test('stages the locked Windows ARM64 canvas PE module even on an x64 packaging host',async t=>{
 const f=await setup(t);
 assert.match(await ensureWindowsCanvas(f.resources,'arm64',f.lock,async()=>new Response(f.bytes)),/staged/);
 verifyWindowsCanvas(f.modules,'arm64','1.1.1');
 assert.deepEqual(fs.readdirSync(f.dst).sort(),['package.json',bin].sort());
 assert.equal(await ensureWindowsCanvas(f.resources,'arm64',f.lock,()=>assert.fail('no download for installed binding')),'already packaged');
});
test('refuses modified bytes or a wrong architecture without staging a module',async t=>{
 const f=await setup(t,0x8664);
 await assert.rejects(ensureWindowsCanvas(f.resources,'arm64',f.lock,async()=>new Response(Buffer.from('bad'))),/integrity mismatch/);
 await assert.rejects(ensureWindowsCanvas(f.resources,'arm64',f.lock,async()=>new Response(f.bytes)),/PE machine/);
 assert.equal(fs.existsSync(f.dst),false);
});

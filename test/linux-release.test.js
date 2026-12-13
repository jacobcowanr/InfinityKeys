import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import release from '../build/linux-release.cjs';

for (const target of release.targets) {
  test('Linux release requires a matching native canvas binding for ' + target.arch, t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ik-linux-release-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const file = path.join(dir, '@napi-rs', 'canvas-linux-' + target.arch + '-gnu',
      'skia.linux-' + target.arch + '-gnu.node');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    assert.throws(() => release.verifyCanvas(dir, target), /ENOENT/);
    fs.writeFileSync(file, 'not an ELF');
    assert.throws(() => release.verifyCanvas(dir, target), /not a matching .* ELF/);
    const header = Buffer.alloc(64);
    Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2, 1]).copy(header);
    header.writeUInt16LE(target.arch === 'arm64' ? 0x3e : 0xb7, 18);
    fs.writeFileSync(file, header);
    assert.throws(() => release.verifyCanvas(dir, target), /not a matching .* ELF/);
    header.writeUInt16LE(target.arch === 'arm64' ? 0xb7 : 0x3e, 18);
    fs.writeFileSync(file, header);
    assert.doesNotThrow(() => release.verifyCanvas(dir, target));
  });
}

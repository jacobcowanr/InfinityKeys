// Validate complete frame or PCM containers before the macOS decoder sees them.
const MPEG1_RATES = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
const MPEG2_RATES = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
const SAMPLE_RATES = [44100, 48000, 32000];

export function stripAndValidateMp3(audio, maxSeconds, invalid) {
  let start = 0, end = audio.length;
  if (audio.length >= 10 && audio.toString('latin1', 0, 3) === 'ID3') {
    const version = audio[3], flags = audio[5], size = audio.subarray(6, 10);
    if (version < 2 || version > 4 || audio[4] === 255 || size.some(b => b >= 128)
        || (flags & (version === 2 ? 0x3f : version === 3 ? 0x1f : 0x0f))) throw invalid();
    start = 10 + size.reduce((n, b) => n * 128 + b, 0);
    if (version === 4 && (flags & 0x10)) {
      if (start + 10 > end || audio.toString('latin1', start, start + 3) !== '3DI'
          || !audio.subarray(start + 3, start + 10).equals(audio.subarray(3, 10))) throw invalid();
      start += 10;
    }
  }
  if (end >= 128 && audio.toString('latin1', end - 128, end - 125) === 'TAG') end -= 128;
  let frames = 0, samples = 0, rate = 0, streamMode = -1, offset = start;
  while (offset + 4 <= end) {
    const [a, b, c, d] = audio.subarray(offset, offset + 4);
    const version = (b >> 3) & 3, bitrateIndex = c >> 4, rateIndex = (c >> 2) & 3;
    if (a !== 255 || (b & 0xe6) !== 0xe2 || version === 1 || rateIndex === 3 || (d & 3) === 2) throw invalid();
    const bitrate = (version === 3 ? MPEG1_RATES : MPEG2_RATES)[bitrateIndex];
    const hz = SAMPLE_RATES[rateIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    const mono = (d >> 6) === 3;
    const length = Math.floor((version === 3 ? 144000 : 72000) * bitrate / hz) + ((c >> 1) & 1);
    if (!bitrate || offset + length > end || (rate && (rate !== hz || streamMode !== mono))
        || length <= 4 + (b & 1 ? 0 : 2) + (version === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17))) throw invalid();
    rate = hz; streamMode = mono;
    samples += version === 3 ? 1152 : 576;
    if (samples > rate * maxSeconds) throw invalid();
    frames++; offset += length;
  }
  if (frames < 2 || offset !== end) throw invalid();
  return audio.subarray(start, end);
}

export function canonicalizeAiff(audio, maxSeconds, invalid) {
  if (audio.length < 56 || audio.toString('latin1', 0, 4) !== 'FORM'
      || audio.readUInt32BE(4) !== audio.length - 8 || audio.toString('latin1', 8, 12) !== 'AIFF') throw invalid();
  let offset = 12, count = 0, comm, pcm;
  while (offset + 8 <= audio.length && ++count <= 512) {
    const kind = audio.toString('latin1', offset, offset + 4);
    const size = audio.readUInt32BE(offset + 4), begin = offset + 8, end = begin + size;
    if (end + (size % 2) > audio.length) throw invalid();
    if (kind === 'COMM') {
      if (comm || size !== 18) throw invalid();
      const channels = audio.readUInt16BE(begin), frames = audio.readUInt32BE(begin + 2);
      const exponent = audio.readUInt16BE(begin + 8) - 16383;
      const mantissa = audio.readBigUInt64BE(begin + 10);
      if (exponent < 12 || exponent > 15 || mantissa < 1n << 63n
          || mantissa % (1n << BigInt(63 - exponent))) throw invalid();
      const rate = Number(mantissa >> BigInt(63 - exponent));
      if ((channels !== 1 && channels !== 2) || audio.readUInt16BE(begin + 6) !== 16
          || rate < 8000 || rate > 48000 || !frames || frames > rate * maxSeconds) throw invalid();
      comm = { channels, frames, chunk: audio.subarray(offset, end) };
    } else if (kind === 'SSND') {
      if (pcm || size < 10 || audio.readUInt32BE(begin) || audio.readUInt32BE(begin + 4)) throw invalid();
      pcm = audio.subarray(offset, end);
    }
    offset = end + (size % 2);
  }
  if (!comm || !pcm || offset !== audio.length || pcm.length - 16 !== comm.frames * comm.channels * 2) throw invalid();
  const header = Buffer.alloc(12);
  header.write('FORM'); header.writeUInt32BE(4 + comm.chunk.length + pcm.length, 4); header.write('AIFF', 8);
  return Buffer.concat([header, comm.chunk, pcm]);
}

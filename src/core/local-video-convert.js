import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { constants } from 'node:fs';
import { access, lstat, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { LOCAL_VIDEO_TEXT_MAX_BODY, validateLocalVideo } from './local-video-text.js';

export const LOCAL_VIDEO_CONVERT_MAX_BYTES = 48 * 1024 * 1024;
const run = promisify(execFile);
const SANDBOX = '/usr/bin/sandbox-exec';
const MAX_SECONDS = 30;

export class InvalidLocalVideo extends Error {}
export class LocalVideoConvertUnavailable extends Error {}

// Network, subprocesses, arbitrary writes, and reads in common private data roots are blocked.
// A global read deny with system/Brew exceptions fails dyld on current macOS. This profile instead blocks
// ordinary home, external-volume and temp paths, with a private-job exception. The source pathname is never
// given to either tool, and demuxer external tracks/alias resolution are independently disabled.
const profile = `(version 1)
(allow default)
(deny network*)
(deny process-fork)
(deny process-exec)
(allow process-exec (literal (param "TOOL")))
(deny file-read-data
  (subpath "/Users")
  (subpath "/Volumes")
  (subpath "/Network")
  (subpath "/Applications")
  (subpath "/Library")
  (subpath "/private/etc")
  (subpath "/private/tmp")
  (subpath "/private/var")
  (subpath "/cores")
  (subpath "/System/Volumes/Data/Users")
  (subpath "/System/Volumes/Data/Volumes")
  (subpath "/System/Volumes/Data/private"))
(allow file-read-data (subpath (param "JOB")))
(deny file-write*)
(allow file-write* (subpath (param "JOB")) (literal "/dev/null"))`;

const roots = ['/opt/homebrew', '/usr/local'];
async function brewTools() {
  if (process.platform !== 'darwin') throw new LocalVideoConvertUnavailable('Local MP4/MOV video conversion requires macOS.');
  try { await access(SANDBOX, constants.X_OK); }
  catch { throw new LocalVideoConvertUnavailable('macOS sandboxing is unavailable. Video conversion will not run without it.'); }
  for (const root of roots) {
    try {
      const tools = {};
      for (const name of ['ffmpeg', 'ffprobe']) {
        const bin = join(root, 'bin', name);
        const actual = await realpath(bin);
        const version = actual.slice(join(root, 'Cellar', 'ffmpeg').length + 1).split('/');
        if (actual !== bin && (!actual.startsWith(join(root, 'Cellar', 'ffmpeg') + '/') ||
            version.length !== 3 || version[1] !== 'bin' || version[2] !== name)) throw Error();
        if (!(await lstat(actual)).isFile()) throw Error();
        await access(actual, constants.X_OK);
        tools[name] = actual;
      }
      return tools;
    } catch { /* try the other fixed Homebrew prefix */ }
  }
  throw new LocalVideoConvertUnavailable('Install FFmpeg with Homebrew to convert local MP4/MOV files. No download was started.');
}

async function snapshot(file, signal) {
  if (typeof file !== 'string' || !file || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(file) || !/\.(?:mp4|mov)$/i.test(file))
    throw new InvalidLocalVideo('Choose a local MP4 or MOV file, not a URL.');
  let handle;
  try {
    handle = await open(resolve(file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await handle.stat();
    const { size } = info;
    if (!info.isFile() || !size || size > LOCAL_VIDEO_CONVERT_MAX_BYTES)
      throw new InvalidLocalVideo('Choose a regular MP4 or MOV file no larger than 48 MiB.');
    const buffer = Buffer.alloc(size);
    let pos = 0;
    while (pos < size) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(buffer, pos, Math.min(size - pos, 1024 * 1024), pos);
      if (!bytesRead) throw new InvalidLocalVideo('The video changed while it was being read.');
      pos += bytesRead;
    }
    if ((await handle.read(Buffer.alloc(1), 0, 1, pos)).bytesRead)
      throw new InvalidLocalVideo('The video changed while it was being read.');
    // Limit this path to normal MP4/QuickTime containers, not other formats or URL-bearing playlists.
    if (size < 20 || buffer.toString('latin1', 4, 8) !== 'ftyp' || buffer.readUInt32BE(0) < 16 ||
        buffer.readUInt32BE(0) > Math.min(1024, size))
      throw new InvalidLocalVideo('This file is not a supported MP4/MOV video.');
    return buffer;
  } catch (e) {
    signal?.throwIfAborted();
    if (e instanceof InvalidLocalVideo) throw e;
    throw new InvalidLocalVideo('Could not open the local video as a regular file.');
  } finally { await handle?.close(); }
}

function launch(tool, job, args, signal, timeout) {
  return run(SANDBOX, ['-p', profile, '-D', `JOB=${job}`, '-D', `TOOL=${tool}`,
    tool, ...args], { signal, timeout, cwd: job, killSignal: 'SIGKILL', maxBuffer: 64 * 1024,
    env: { PATH: '/usr/bin:/bin', TMPDIR: job, HOME: job, LANG: 'C' } });
}

const movInput = ['-protocol_whitelist', 'file', '-f', 'mov', '-enable_drefs', '0', '-use_absolute_path', '0'];
const supportedCodecs = new Set(['h264', 'hevc', 'mjpeg', 'mpeg4', 'av1']);
export async function convertLocalVideo(filePath, { signal } = {}) {
  signal?.throwIfAborted();
  const { ffmpeg, ffprobe } = await brewTools();
  const source = await snapshot(filePath, signal);
  const job = await mkdtemp(join(await realpath(tmpdir()), 'infinitykeys-video-'));
  try {
    const input = join(job, 'source.mp4'), output = join(job, 'clip.avi');
    await writeFile(input, source, { mode: 0o600, flag: 'wx', signal });
    // Check enforcement before parsing user bytes; if sandboxing is refused never fall back.
    try { await launch(ffprobe, job, ['-version'], signal, 4000); }
    catch {
      signal?.throwIfAborted();
      throw new LocalVideoConvertUnavailable('The sandboxed video tools could not start. No unsandboxed fallback was attempted.');
    }
    const { stdout } = await launch(ffprobe, job, ['-hide_banner', '-v', 'error', ...movInput, '-max_pixels', '9000000',
      '-probesize', '2097152', '-analyzeduration', '2000000', '-select_streams', 'V:0', '-show_entries', 'format=duration:stream=codec_name,width,height', '-of', 'json', input], signal, 8000);
    const { format, streams } = JSON.parse(stdout);
    const stream = streams?.[0], duration = Number(format?.duration);
    if (!Number.isFinite(duration) || duration < 0.5 || duration > MAX_SECONDS)
      throw new InvalidLocalVideo('Choose a video with a known duration between 0.5 and 30 seconds.');
    if (!stream || !supportedCodecs.has(stream.codec_name) || !Number.isInteger(stream.width) || !Number.isInteger(stream.height) ||
        Math.min(stream.width, stream.height) < 2 || Math.max(stream.width, stream.height) > 4096 ||
        Math.min(stream.width, stream.height) > 2160)
      throw new InvalidLocalVideo('Choose an MP4/MOV with a supported video stream at up to 4K resolution.');
    await launch(ffmpeg, job, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-n',
      ...movInput, '-max_pixels', '9000000', '-threads', '2', '-i', input, '-map', '0:V:0',
      '-an', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-t', String(MAX_SECONDS),
      '-frames:v', String(MAX_SECONDS * 2), '-filter_threads', '1', '-vf',
      'setpts=PTS-STARTPTS,fps=2,scale=960:540:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1',
      '-c:v', 'mjpeg', '-threads', '1', '-pix_fmt', 'yuvj420p', '-q:v', '6',
      '-fs', String(LOCAL_VIDEO_TEXT_MAX_BODY), '-f', 'avi', output], signal, 25000);
    const info = await lstat(output);
    if (!info.isFile() || info.size > LOCAL_VIDEO_TEXT_MAX_BODY) throw new InvalidLocalVideo('Converted video exceeded the 16 MiB output limit.');
    const avi = await readFile(output, { signal });
    validateLocalVideo(avi);
    return avi;
  } catch (e) {
    signal?.throwIfAborted();
    if (e instanceof LocalVideoConvertUnavailable || e instanceof InvalidLocalVideo) throw e;
    throw new InvalidLocalVideo('This MP4/MOV could not be safely converted to bounded video OCR input.');
  } finally { await rm(job, { recursive: true, force: true }); }
}

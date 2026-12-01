// The packaged app refuses to start with a debugger attached: any program running as you could otherwise relaunch it
// with one and drive the page (reveal and copy). Development runs (npm start, UI tests) are not affected.
// NODE_OPTIONS and --inspect are also switched off by the Electron fuses (see package.json, build.electronFuses).
const REFUSED = ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'inspect-brk', 'inspect-port', 'inspect-publish-uid', 'inspect-brk-node'];

/** The first refused switch on the command line ("--name"), or null. Chromium accepts one dash or two. */
export function refusedLaunchSwitch(argv = [], packaged = true) {
  if (!packaged) return null;
  for (const a of argv) {
    const name = String(a).split('=')[0].replace(/^-{1,2}/, '').toLowerCase();
    if (/^-/.test(String(a)) && REFUSED.includes(name)) return `--${name}`;
  }
  return null;
}

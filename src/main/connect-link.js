// The infinitykeys:// link that a browser opens to bring a connection request to this app. Any page or program can open
// one, so the whole link has to match, and it carries nothing but a request code. Everything else is asked of the relay.

/** The request ID in our own link, or null. */
export function readConnectLink(url, scheme) {
  if (typeof url !== 'string' || url.length > 100) return null;
  const at = url.indexOf('://');
  if (url.slice(0, at).toLowerCase() !== scheme) return null;
  return /^connect\/?\?request=([0-9A-HJKMNP-TV-Z]{10})$/.exec(url.slice(at + 3))?.[1] ?? null;
}

/** Windows and Linux start the app, or a second copy of it, with the link as an argument. */
export function linkFromArgs(argv, scheme) {
  for (const a of argv || []) { const id = readConnectLink(a, scheme); if (id) return id; }
  return null;
}

/** macOS and the Microsoft Store read the link type from the package. The other installers don't register it. */
export const registersLinkItself = ({ packaged, platform, windowsStore }) => packaged && platform !== 'darwin' && !windowsStore;

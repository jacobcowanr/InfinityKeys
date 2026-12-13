// Inspect staged release files by name only. Runs before signing on every platform.
const fs = require('node:fs');
const path = require('node:path');

function forbiddenPackageEntry(name) {
  return /^(?:\.env(?:\..*)?|\.infinitykeys|\.npmrc|\.pypirc|\.netrc|master\.key|vault\.enc|gateway-log\.jsonl|audit\.jsonl|providers-cache\.json|profiles\.json|id_(?:rsa|ed25519).*|composio.*)$/i.test(name)
    || /(?:\.map|\.ikbackup|\.ikexport\.json|-plaintext\.json|\.pem|\.p12|\.pfx)$/i.test(name);
}

function verifyAppFiles(resources) {
  const root = path.join(resources, 'app');
  if (!fs.existsSync(path.join(root, 'package.json'))) throw new Error('Cannot verify the staged InfinityKeys application.');
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (forbiddenPackageEntry(entry.name)) throw new Error(`Unexpected staged package file: ${path.relative(root, file)}`);
      if (entry.isDirectory()) visit(file);
    }
  }
  visit(root);
}

module.exports = { forbiddenPackageEntry, verifyAppFiles };

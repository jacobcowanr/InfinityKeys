import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { tempHome } from './helpers.js';

let Vault, cloud, importer, vault;
before(async () => {
  tempHome();
  ({ Vault } = await import('../src/core/vault.js'));
  cloud = await import('../src/core/cloud.js');
  importer = await import('../src/core/importer.js');
  vault = new Vault().init();
});

test('endpoint autofill per provider', () => {
  assert.equal(cloud.endpointFor('cloudflare-r2', { accountId: 'abc123' }), 'https://abc123.r2.cloudflarestorage.com');
  assert.equal(cloud.endpointFor('cloudflare-r2', {}), '');
  assert.equal(cloud.endpointFor('aws-s3', { region: 'eu-west-1' }), 'https://s3.eu-west-1.amazonaws.com');
  assert.equal(cloud.endpointFor('backblaze-b2', { region: 'us-east-005' }), 'https://s3.us-east-005.backblazeb2.com');
  assert.equal(cloud.endpointFor('do-spaces', { region: 'sfo3' }), 'https://sfo3.digitaloceanspaces.com');
  assert.equal(cloud.endpointFor('wasabi', {}), 'https://s3.us-east-1.wasabisys.com');
  assert.equal(cloud.endpointFor('s3-compatible', {}), '');
});

test('vault stores, masks, edits and removes a credential', () => {
  const c = vault.addCredential({ provider: 'cloudflare-r2', fields: { accessKeyId: 'FAKEACCESSKEYID0001', secretAccessKey: 'fake-secret-access-key-000000000001', bucket: 'b1', accountId: 'acct1' } });
  assert.equal(c.fields.endpoint, 'https://acct1.r2.cloudflarestorage.com');
  assert.equal(c.fields.region, 'auto');
  assert.ok(!JSON.stringify(c).includes('fake-secret-access-key-000000000001'));
  assert.match(c.fields.secretAccessKey, /^•+0001$/);
  const u = vault.updateCredential(c.id, { fields: { secretAccessKey: '', bucket: 'b2' } });
  assert.equal(u.fields.bucket, 'b2');
  assert.equal(vault.getCredential(c.id).fields.secretAccessKey, 'fake-secret-access-key-000000000001', 'blank secret keeps the stored one');
  assert.throws(() => vault.addCredential({ provider: 'aws-s3', fields: { bucket: 'x' } }), /access key/);
  assert.throws(() => vault.addCredential({ provider: 'cloudflare-r2', fields: { accessKeyId: 'a', secretAccessKey: 'fake-secret-access-key-000000000001' } }), /already/);
  assert.equal(vault.read().chain.length, 0, 'never added to the LLM chain');
  assert.ok(vault.removeCredential(c.id));
});

test('snippets: env vars, AWS CLI and rclone; masked view never has the secret', () => {
  const c = { name: 'My R2', provider: 'cloudflare-r2', fields: { accessKeyId: 'FAKEACCESSKEYID0001', secretAccessKey: 'fake-secret-0000000000002', endpoint: 'https://a.r2.cloudflarestorage.com', bucket: 'b', region: 'auto' } };
  const real = cloud.cloudSnippets(c);
  assert.deepEqual(real.map(s => s.id), ['env', 'awscli', 'rclone']);
  assert.match(real[0].text, /AWS_ACCESS_KEY_ID='FAKEACCESSKEYID0001'/);
  assert.match(real[0].text, /AWS_ENDPOINT_URL='https:\/\/a\.r2\.cloudflarestorage\.com'/);
  assert.match(real[0].text, /S3_BUCKET='b'/);
  assert.match(real[2].text, /provider = Cloudflare/);
  const shown = cloud.cloudSnippets(cloud.maskedForSnippets(c)).map(s => s.text).join('\n');
  assert.ok(!shown.includes('fake-secret-0000000000002') && !shown.includes('FAKEACCESSKEYID0001'));
  assert.equal(cloud.cloudSnippets({ provider: 'cloudflare-api', fields: { apiToken: 'fake-token-00000000000003', accountId: 'acct' } })[0].id, 'cfapi');
});

test('importer groups AWS, S3 and Cloudflare variables into credentials', () => {
  const text = [
    'OPENAI_API_KEY=sk-proj-fakefakefakefakefakefakefake0000000000',
    'AWS_ACCESS_KEY_ID=AKIAFAKEFAKEFAKE0001', 'AWS_SECRET_ACCESS_KEY=fakeAwsSecretAccessKey0000000000000001', 'AWS_REGION=us-west-2',
    'S3_BUCKET=fake-aws-bucket', 'S3_ENDPOINT=https://minio.example.com',
    'CLOUDFLARE_API_TOKEN=fakeCloudflareApiToken000000000000001', 'CLOUDFLARE_ACCOUNT_ID=fedcba9876543210fedcba9876543210'
  ].join('\n');
  const out = importer.scanFiles([{ name: 'API Secrets', text }], vault);
  const clouds = out.filter(c => c.kind === 'cloud');
  const keys = out.filter(c => c.kind !== 'cloud');
  assert.deepEqual(keys.map(k => k.provider), ['openai'], 'cloud values are not separate keys');
  const aws = clouds.find(c => c.provider === 'aws-s3');
  assert.equal(aws.cloud.bucket, 'fake-aws-bucket');
  assert.equal(aws.cloud.endpoint, 'https://minio.example.com');
  assert.equal(aws.cloud.region, 'us-west-2');
  const cf = clouds.find(c => c.provider === 'cloudflare-api');
  assert.equal(cf.cloud.accountId, 'fedcba9876543210fedcba9876543210');
  const pub = importer.publicCandidate(aws);
  assert.ok(!JSON.stringify(pub).includes('fakeAwsSecretAccessKey0000000000000001'));
  assert.equal(pub.fields.bucket.value, 'fake-aws-bucket');
});

test('a bucket name alone is not a credential', () => {
  assert.equal(cloud.groupCloudVars('CLOUDFLARE_R2_BUCKET=x\nAWS_REGION=us-east-1').length, 0);
});

test('R2 keys and a general Cloudflare API token in one file stay two credentials; the account ID reaches both', () => {
  const text = [
    'CLOUDFLARE_API_TOKEN=fakeCloudflareApiToken000000000000002', 'CLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef',
    'CLOUDFLARE_R2_ACCESS_KEY_ID=FAKER2ACCESSKEYID000000000000002', 'CLOUDFLARE_R2_SECRET_ACCESS_KEY=fakeR2SecretAccessKey0000000000000000000000000000000000000000002',
    'CLOUDFLARE_R2_BUCKET=fake-r2-bucket'
  ].join('\n');
  const groups = cloud.groupCloudVars(text);
  const r2 = groups.find(g => g.provider === 'cloudflare-r2');
  const api = groups.find(g => g.provider === 'cloudflare-api');
  assert.equal(groups.length, 2);
  assert.equal(r2.fields.apiToken, undefined, 'the general API token is not part of the R2 credential');
  assert.equal(r2.fields.bucket, 'fake-r2-bucket');
  assert.equal(r2.fields.endpoint, 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com');
  assert.equal(api.fields.apiToken, 'fakeCloudflareApiToken000000000000002');
  assert.equal(api.fields.accountId, '0123456789abcdef0123456789abcdef');
});

test('a CSV with R2 rows (plain labels or variable names) imports one R2 credential; other rows stay keys', async () => {
  const stub = { read: () => ({ keys: [], credentials: [], oauthTokens: [] }) };
  for (const [id, secret, bucket] of [
    ['Cloudflare R2 access key ID', 'Cloudflare R2 secret access key', 'Cloudflare R2 bucket'],
    ['CLOUDFLARE_R2_ACCESS_KEY_ID', 'CLOUDFLARE_R2_SECRET_ACCESS_KEY', 'CLOUDFLARE_R2_BUCKET']
  ]) {
    const csv = ['name,API key,base_url', `${id},FAKER2ACCESSKEYID000000000000003,`,
      `${secret},fakeR2SecretAccessKey0000000000000000000000000000000000000000003,`, `${bucket},fake-r2-bucket,`,
      'Cloudflare,fakeCloudflareApiToken000000000000003,https://api.cloudflare.com/client/v4', 'Acme,acmeFAKEFAKEFAKEFAKEFAKEFAKEFAKE42,'].join('\n');
    const out = await importer.scanUploads([{ name: 'keys.csv', bytes: Buffer.from(csv) }], stub);
    const clouds = out.filter(c => c.kind === 'cloud');
    assert.deepEqual(clouds.map(c => c.provider), ['cloudflare-r2'], id);
    assert.equal(clouds[0].cloud.accessKeyId, 'FAKER2ACCESSKEYID000000000000003');
    assert.equal(clouds[0].cloud.bucket, 'fake-r2-bucket');
    assert.deepEqual(out.filter(c => c.kind === 'key').map(c => c.name).sort(), ['Acme API key', 'Cloudflare API key'], 'the R2 secret is not also a key');
  }
});

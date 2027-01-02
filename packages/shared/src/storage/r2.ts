import crypto from 'crypto';

export interface R2Config {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
}

export function getR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const endpoint = process.env.R2_ENDPOINT?.trim() || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '');
  const bucket = process.env.R2_BUCKET?.trim() || '';
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || '';
  const region = process.env.R2_REGION?.trim() || 'auto';

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    return null;
  }

  return {
    endpoint: endpoint.replace(/\/+$/, ''),
    bucket,
    accessKeyId,
    secretAccessKey,
    region,
  };
}

export function isR2Configured(): boolean {
  return getR2Config() !== null;
}

function sha256Hex(data: string | Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function encodeS3Key(key: string): string {
  return key
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function signRequest(
  config: R2Config,
  method: 'PUT' | 'GET' | 'DELETE' | 'HEAD',
  key: string,
  payloadHash: string,
  extraHeaders: Record<string, string> = {}
): { url: string; headers: Record<string, string> } {
  const encodedKey = encodeS3Key(key);
  const url = `${config.endpoint}/${encodeURIComponent(config.bucket)}/${encodedKey}`;
  const parsed = new URL(url);

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);

  const headers: Record<string, string> = {
    host: parsed.host,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    ...extraHeaders,
  };

  const sortedKeys = Object.keys(headers).map((k) => k.toLowerCase()).sort();
  const canonicalHeaders = sortedKeys
    .map((k) => `${k}:${(headers[k] ?? headers[Object.keys(headers).find((orig) => orig.toLowerCase() === k)!]).trim()}\n`)
    .join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    method,
    parsed.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${config.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${config.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, config.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign, 'utf8').digest('hex');

  return {
    url,
    headers: {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

/**
 * Zero-dependency S3 / Cloudflare R2 client using native Node crypto (AWS SigV4) + fetch.
 * Compatible with Cloudflare R2, AWS S3, Backblaze B2, and MinIO.
 */
export const r2Storage = {
  isConfigured: isR2Configured,

  async putObject(key: string, body: Buffer | Uint8Array, contentType: string): Promise<{ key: string; size: number }> {
    const config = getR2Config();
    if (!config) throw new Error('R2 object storage is not configured');
    const signed = signRequest(config, 'PUT', key, sha256Hex(body), { 'content-type': contentType });
    const res = await fetch(signed.url, {
      method: 'PUT',
      headers: signed.headers,
      body: Buffer.from(body),
    });
    if (!res.ok) {
      throw new Error(`R2 putObject failed (${res.status}): ${await res.text().catch(() => '')}`);
    }
    return { key, size: body.byteLength };
  },

  async getObjectBuffer(key: string): Promise<Buffer> {
    const config = getR2Config();
    if (!config) throw new Error('R2 object storage is not configured');
    const signed = signRequest(config, 'GET', key, sha256Hex(''));
    const res = await fetch(signed.url, { method: 'GET', headers: signed.headers });
    if (!res.ok) {
      throw new Error(`R2 getObject failed (${res.status})`);
    }
    return Buffer.from(await res.arrayBuffer());
  },

  async deleteObject(key: string): Promise<void> {
    const config = getR2Config();
    if (!config) throw new Error('R2 object storage is not configured');
    const signed = signRequest(config, 'DELETE', key, sha256Hex(''));
    const res = await fetch(signed.url, { method: 'DELETE', headers: signed.headers });
    if (!res.ok && res.status !== 404) {
      throw new Error(`R2 deleteObject failed (${res.status})`);
    }
  },
};

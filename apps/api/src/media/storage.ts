import { createHash, createHmac, randomUUID } from 'node:crypto';

export type SupportedMediaType = 'video' | 'file';

const MAX_PDF_BYTES = 50 * 1024 * 1024;
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

export function mediaStorageConfigured(): boolean {
  return Boolean(
    process.env.MEDIA_STORAGE_ENDPOINT &&
    process.env.MEDIA_STORAGE_BUCKET &&
    process.env.MEDIA_STORAGE_ACCESS_KEY_ID &&
    process.env.MEDIA_STORAGE_SECRET_ACCESS_KEY &&
    process.env.MEDIA_PUBLIC_BASE_URL,
  );
}

function hmac(key: Buffer | string, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

function encode(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (character) =>
    '%' + character.charCodeAt(0).toString(16).toUpperCase(),
  );
}

function objectPath(key: string): string {
  return key.split('/').map(encode).join('/');
}

export function createMediaUploadUrl(input: {
  courseId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
}): { uploadUrl: string; publicUrl: string; objectKey: string; expiresInSeconds: number } {
  if (!mediaStorageConfigured()) throw new Error('MEDIA_STORAGE_NOT_CONFIGURED');

  const allowedTypes = new Set(['application/pdf', 'video/mp4', 'video/webm', 'video/quicktime']);
  if (!allowedTypes.has(input.contentType)) throw new Error('UNSUPPORTED_MEDIA_TYPE');
  const maxBytes = input.contentType === 'application/pdf' ? MAX_PDF_BYTES : MAX_VIDEO_BYTES;
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > maxBytes) {
    throw new Error(input.contentType === 'application/pdf' ? 'PDF_TOO_LARGE' : 'VIDEO_TOO_LARGE');
  }

  const safeName = input.fileName.normalize('NFKD')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(-120) || 'course-material';
  const objectKey = 'courses/' + input.courseId + '/' + randomUUID() + '-' + safeName;
  const endpoint = new URL(process.env.MEDIA_STORAGE_ENDPOINT!);
  const bucket = process.env.MEDIA_STORAGE_BUCKET!;
  const region = process.env.MEDIA_STORAGE_REGION || 'auto';
  const accessKey = process.env.MEDIA_STORAGE_ACCESS_KEY_ID!;
  const secretKey = process.env.MEDIA_STORAGE_SECRET_ACCESS_KEY!;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '') ;
  const dateStamp = amzDate.slice(0, 8);
  const expiresInSeconds = 600;
  const scope = dateStamp + '/' + region + '/s3/aws4_request';
  const pathPrefix = endpoint.pathname.replace(/\/$/, '');
  const canonicalPath = pathPrefix + '/' + encode(bucket) + '/' + objectPath(objectKey);
  const params: Record<string, string> = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': accessKey + '/' + scope,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresInSeconds),
    'X-Amz-SignedHeaders': 'content-type;host',
  };
  const canonicalQuery = Object.keys(params).sort().map((key) => encode(key) + '=' + encode(params[key])).join('&');
  const canonicalHeaders = 'content-type:' + input.contentType.trim() + '\n' + 'host:' + endpoint.host + '\n';
  const signedHeaders = 'content-type;host';
  const canonicalRequest = [
    'PUT',
    canonicalPath || '/',
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD',
  ].join('\n');
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    scope,
    createHash('sha256').update(canonicalRequest).digest('hex'),
  ].join('\n');
  const dateKey = hmac('AWS4' + secretKey, dateStamp);
  const regionKey = hmac(dateKey, region);
  const serviceKey = hmac(regionKey, 's3');
  const signingKey = hmac(serviceKey, 'aws4_request');
  const signature = hmac(signingKey, stringToSign).toString('hex');
  const uploadUrl = new URL(endpoint.origin + canonicalPath);
  uploadUrl.search = canonicalQuery + '&X-Amz-Signature=' + signature;

  const publicBase = new URL(process.env.MEDIA_PUBLIC_BASE_URL!);
  const publicUrl = new URL(objectPath(objectKey), publicBase.toString().replace(/\/$/, '') + '/').toString();
  return { uploadUrl: uploadUrl.toString(), publicUrl, objectKey, expiresInSeconds };
}

export function mediaUploadLimit(contentType: string): number {
  return contentType === 'application/pdf' ? MAX_PDF_BYTES : MAX_VIDEO_BYTES;
}

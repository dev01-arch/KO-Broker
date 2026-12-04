import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { prisma } from '@/lib/db';

function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID?.trim() ?? '';
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() ?? '';
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() ?? '';
  const bucketName = process.env.R2_BUCKET_NAME?.trim() ?? '';
  const publicUrl = process.env.R2_PUBLIC_URL?.trim() ?? '';
  return { accountId, accessKeyId, secretAccessKey, bucketName, publicUrl };
}

export function isR2Configured(): boolean {
  const cfg = getR2Config();
  return Boolean(cfg.accountId && cfg.accessKeyId && cfg.secretAccessKey && cfg.bucketName);
}

export class R2StorageError extends Error {
  readonly code = 'STORAGE_UNAVAILABLE';
  readonly statusCode = 503;

  constructor(message = 'Document storage is temporarily unavailable. Please try again.') {
    super(message);
    this.name = 'R2StorageError';
  }
}

const initialCfg = getR2Config();
if (!initialCfg.accountId || !initialCfg.accessKeyId || !initialCfg.secretAccessKey || !initialCfg.bucketName) {
  console.warn('R2 storage credentials missing — file uploads will fail or use mock URLs.');
}

export const s3Client = new S3Client({
  region: 'auto',
  endpoint: `https://${initialCfg.accountId || 'missing'}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: initialCfg.accessKeyId || 'mock-key',
    secretAccessKey: initialCfg.secretAccessKey || 'mock-secret',
  },
});

function getClientForCurrentEnv(): { client: S3Client; bucketName: string; publicUrl: string } {
  const cfg = getR2Config();
  if (!cfg.accountId || !cfg.accessKeyId || !cfg.secretAccessKey || !cfg.bucketName) {
    throw new R2StorageError('R2 storage credentials are not configured.');
  }
  const client =
    cfg.accountId === initialCfg.accountId &&
    cfg.accessKeyId === initialCfg.accessKeyId &&
    cfg.secretAccessKey === initialCfg.secretAccessKey
      ? s3Client
      : new S3Client({
          region: 'auto',
          endpoint: `https://${cfg.accountId}.r2.cloudflarestorage.com`,
          credentials: {
            accessKeyId: cfg.accessKeyId,
            secretAccessKey: cfg.secretAccessKey,
          },
        });
  return { client, bucketName: cfg.bucketName, publicUrl: cfg.publicUrl };
}

async function withR2Retry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const status = (error as { $metadata?: { httpStatusCode?: number } })?.$metadata
        ?.httpStatusCode;
      // Do not retry 4xx client/auth/not-found errors
      if (status && status >= 400 && status < 500 && status !== 429) {
        throw error;
      }
      if (attempt < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 150 * 2 ** (attempt - 1)));
      }
    }
  }
  throw lastError;
}

export async function resolveR2StorageUrl(key: string): Promise<string> {
  const { client, bucketName, publicUrl } = getClientForCurrentEnv();
  if (publicUrl) {
    return `${publicUrl.replace(/\/$/, '')}/${key}`;
  }
  const getCommand = new GetObjectCommand({ Bucket: bucketName, Key: key });
  return await getSignedUrl(client, getCommand, { expiresIn: 604800 });
}

export async function uploadToR2(
  buffer: Buffer,
  key: string,
  mimeType: string = 'application/pdf',
): Promise<string> {
  const cfg = getR2Config();
  if (!cfg.accountId) {
    console.warn(`[Mock Upload] Skipping upload for ${key}`);
    return `https://mock-storage.local/${key}`;
  }

  try {
    const { client, bucketName } = getClientForCurrentEnv();
    await withR2Retry(() =>
      client.send(
        new PutObjectCommand({
          Bucket: bucketName,
          Key: key,
          Body: buffer,
          ContentType: mimeType,
        }),
      ),
    );
    return await resolveR2StorageUrl(key);
  } catch (error) {
    if (error instanceof R2StorageError) throw error;
    throw new R2StorageError('Failed to store document in R2.');
  }
}

export async function createPresignedUploadUrl(
  key: string,
  mimeType: string,
  expiresInSeconds = 900,
): Promise<string> {
  try {
    const { client, bucketName } = getClientForCurrentEnv();
    const command = new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      ContentType: mimeType,
    });
    return await getSignedUrl(client, command, { expiresIn: expiresInSeconds });
  } catch (error) {
    if (error instanceof R2StorageError) throw error;
    throw new R2StorageError('Failed to issue presigned upload URL.');
  }
}

export async function headR2Object(
  key: string,
): Promise<{ exists: true; contentLength?: number; contentType?: string } | { exists: false }> {
  try {
    const { client, bucketName } = getClientForCurrentEnv();
    const res = await withR2Retry(() =>
      client.send(new HeadObjectCommand({ Bucket: bucketName, Key: key })),
    );
    return {
      exists: true,
      contentLength: res.ContentLength,
      contentType: res.ContentType,
    };
  } catch (error) {
    if (error instanceof R2StorageError) throw error;
    const status = (error as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata
      ?.httpStatusCode;
    const name = (error as { name?: string })?.name;
    if (status === 404 || name === 'NotFound' || name === 'NoSuchKey') {
      return { exists: false };
    }
    throw new R2StorageError('Failed to verify uploaded object in R2.');
  }
}

export async function getR2ObjectBuffer(
  key: string,
): Promise<{ buffer: Buffer; contentType?: string; contentLength?: number } | null> {
  try {
    const { client, bucketName } = getClientForCurrentEnv();
    const res = await withR2Retry(() =>
      client.send(new GetObjectCommand({ Bucket: bucketName, Key: key })),
    );
    if (!res.Body) {
      return null;
    }
    const bytes = await res.Body.transformToByteArray();
    return {
      buffer: Buffer.from(bytes),
      contentType: res.ContentType,
      contentLength: res.ContentLength ?? bytes.byteLength,
    };
  } catch (error) {
    if (error instanceof R2StorageError) throw error;
    const status = (error as { $metadata?: { httpStatusCode?: number }; name?: string })?.$metadata
      ?.httpStatusCode;
    const name = (error as { name?: string })?.name;
    if (status === 404 || name === 'NotFound' || name === 'NoSuchKey') {
      return null;
    }
    throw new R2StorageError('Failed to read uploaded object from R2.');
  }
}

export function extractR2Key(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'mock-storage.local') return null;
    return parsed.pathname.replace(/^\//, '') || null;
  } catch {
    return null;
  }
}

export async function refreshSignedUrl(storageUrl: string): Promise<string> {
  const r2Key = extractR2Key(storageUrl);
  if (!r2Key || !isR2Configured()) {
    return storageUrl;
  }

  try {
    const { client, bucketName } = getClientForCurrentEnv();
    const command = new GetObjectCommand({ Bucket: bucketName, Key: r2Key });
    return await getSignedUrl(client, command, { expiresIn: 604800 });
  } catch (err) {
    console.warn('[R2] Could not refresh signed URL:', err);
    return storageUrl;
  }
}

export interface CleanupOrphanUploadsDeps {
  listObjects: (
    prefix: string,
    maxKeys: number,
  ) => Promise<Array<{ key: string; lastModified?: Date }>>;
  findReferencedKeys: (keys: string[]) => Promise<Set<string>>;
  deleteKeys: (keys: string[]) => Promise<void>;
}

const defaultCleanupDeps: CleanupOrphanUploadsDeps = {
  listObjects: async (prefix, maxKeys) => {
    const { client, bucketName } = getClientForCurrentEnv();
    const res = await client.send(
      new ListObjectsV2Command({ Bucket: bucketName, Prefix: prefix, MaxKeys: maxKeys }),
    );
    return (res.Contents ?? [])
      .filter((item): item is { Key: string; LastModified?: Date } => Boolean(item.Key))
      .map((item) => ({ key: item.Key, lastModified: item.LastModified }));
  },
  findReferencedKeys: async (keys) => {
    if (keys.length === 0) return new Set();
    const docs = await prisma.document.findMany({
      where: {
        OR: keys.map((k) => ({ storageUrl: { contains: k } })),
      },
      select: { storageUrl: true },
    });
    const referenced = new Set<string>();
    for (const doc of docs) {
      for (const k of keys) {
        if (doc.storageUrl.includes(k)) referenced.add(k);
      }
    }
    return referenced;
  },
  deleteKeys: async (keys) => {
    if (keys.length === 0) return;
    const { client, bucketName } = getClientForCurrentEnv();
    await client.send(
      new DeleteObjectsCommand({
        Bucket: bucketName,
        Delete: { Objects: keys.map((Key) => ({ Key })) },
      }),
    );
  },
};

/**
 * Remove orphaned presigned uploads in R2 that were never confirmed as Document rows (PRD-19 B19-8).
 */
export async function cleanupOrphanedR2Uploads(
  options: { olderThanHours?: number; maxKeys?: number; nowMs?: number } = {},
  deps: CleanupOrphanUploadsDeps = defaultCleanupDeps,
): Promise<{ skipped?: boolean; scanned: number; deleted: number }> {
  if (deps === defaultCleanupDeps && !isR2Configured()) {
    return { skipped: true, scanned: 0, deleted: 0 };
  }
  const olderThanHours = options.olderThanHours ?? 24;
  const maxKeys = options.maxKeys ?? 100;
  const nowMs = options.nowMs ?? Date.now();
  const cutoffMs = nowMs - olderThanHours * 60 * 60 * 1000;

  const objects = await deps.listObjects('documents/', maxKeys);
  const candidates = objects
    .filter((obj) => obj.lastModified && obj.lastModified.getTime() < cutoffMs)
    .map((obj) => obj.key);

  if (candidates.length === 0) {
    return { scanned: objects.length, deleted: 0 };
  }

  const referenced = await deps.findReferencedKeys(candidates);
  const orphans = candidates.filter((key) => !referenced.has(key));
  if (orphans.length > 0) {
    await deps.deleteKeys(orphans);
  }

  return { scanned: objects.length, deleted: orphans.length };
}

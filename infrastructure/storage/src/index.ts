import { DeleteObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface R2StorageConfig {
  accountId?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  bucketName?: string;
  publicUrl?: string;
}

export interface StorageObjectResult {
  key: string;
  publicUrl: string | null;
  provider: 'r2' | 'local';
}

export class AssetStorageService {
  private readonly client: S3Client | null;
  private readonly bucket: string;
  private readonly publicUrl: string | null;
  private readonly localObjects = new Map<string, { data: Uint8Array; contentType: string }>();

  constructor(config: R2StorageConfig) {
    this.bucket = config.bucketName ?? 'noteloo-assets';
    this.publicUrl = config.publicUrl ?? null;

    if (config.accountId && config.accessKeyId && config.secretAccessKey) {
      this.client = new S3Client({
        region: 'auto',
        endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
        credentials: {
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey,
        },
      });
    } else {
      this.client = null;
    }
  }

  get isCloudConfigured(): boolean {
    return this.client !== null;
  }

  async uploadObject(
    key: string,
    body: Uint8Array,
    contentType: string,
  ): Promise<StorageObjectResult> {
    if (this.client) {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
        }),
      );
      return {
        key,
        publicUrl: this.publicUrl ? `${this.publicUrl.replace(/\/$/, '')}/${key}` : null,
        provider: 'r2',
      };
    }

    this.localObjects.set(key, { data: body, contentType });
    return {
      key,
      publicUrl: `/api/assets/local/${encodeURIComponent(key)}`,
      provider: 'local',
    };
  }

  async createUploadPresignedUrl(key: string, contentType: string): Promise<string | null> {
    if (!this.client) return null;
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    return getSignedUrl(this.client, command, { expiresIn: 600 });
  }

  getLocalObject(key: string): { data: Uint8Array; contentType: string } | undefined {
    return this.localObjects.get(key);
  }

  async deleteObject(key: string): Promise<void> {
    if (this.client) {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: key,
        }),
      );
      return;
    }
    this.localObjects.delete(key);
  }
}

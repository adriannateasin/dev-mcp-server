import { BlobServiceClient } from "@azure/storage-blob";
import { TableClient, TableServiceClient } from "@azure/data-tables";
import { env } from "../config/env.js";
import { normalizeLimit } from "./http.js";

function ensureConfigured() {
  if (!env.AZURE_STORAGE_CONNECTION_STRING) {
    throw new Error("AZURE_STORAGE_CONNECTION_STRING is required.");
  }
}

function getBlobServiceClient() {
  ensureConfigured();
  return BlobServiceClient.fromConnectionString(env.AZURE_STORAGE_CONNECTION_STRING);
}

function getTableServiceClient() {
  ensureConfigured();
  return TableServiceClient.fromConnectionString(env.AZURE_STORAGE_CONNECTION_STRING);
}

export async function listBlobContainers(limit = 100) {
  const max = normalizeLimit(limit);
  const blobServiceClient = getBlobServiceClient();
  const containers = [];

  for await (const container of blobServiceClient.listContainers()) {
    containers.push({
      name: container.name,
      lastModified: container.properties?.lastModified ?? null,
      leaseStatus: container.properties?.leaseStatus ?? null,
      leaseState: container.properties?.leaseState ?? null
    });
    if (containers.length >= max) {
      break;
    }
  }

  return {
    count: containers.length,
    containers
  };
}

export async function listBlobs(containerName = env.AZURE_STORAGE_DEFAULT_CONTAINER, prefix = "", limit = 100) {
  if (!containerName) {
    throw new Error("container_name is required (or set AZURE_STORAGE_DEFAULT_CONTAINER).");
  }

  const max = normalizeLimit(limit);
  const blobServiceClient = getBlobServiceClient();
  const containerClient = blobServiceClient.getContainerClient(containerName);
  const blobs = [];

  for await (const blob of containerClient.listBlobsFlat({ prefix: prefix || undefined })) {
    blobs.push({
      name: blob.name,
      contentLength: blob.properties?.contentLength ?? null,
      contentType: blob.properties?.contentType ?? null,
      lastModified: blob.properties?.lastModified ?? null,
      accessTier: blob.properties?.accessTier ?? null,
      etag: blob.properties?.etag ?? null
    });
    if (blobs.length >= max) {
      break;
    }
  }

  return {
    container: containerName,
    prefix,
    count: blobs.length,
    blobs
  };
}

export async function getBlobProperties(containerName = env.AZURE_STORAGE_DEFAULT_CONTAINER, blobName) {
  if (!containerName) {
    throw new Error("container_name is required (or set AZURE_STORAGE_DEFAULT_CONTAINER).");
  }
  if (!blobName) {
    throw new Error("blob_name is required.");
  }

  const blobServiceClient = getBlobServiceClient();
  const containerClient = blobServiceClient.getContainerClient(containerName);
  const blobClient = containerClient.getBlobClient(blobName);
  const properties = await blobClient.getProperties();

  return {
    container: containerName,
    blob: blobName,
    properties: {
      contentLength: properties.contentLength ?? null,
      contentType: properties.contentType ?? null,
      contentEncoding: properties.contentEncoding ?? null,
      contentLanguage: properties.contentLanguage ?? null,
      cacheControl: properties.cacheControl ?? null,
      blobType: properties.blobType ?? null,
      etag: properties.etag ?? null,
      lastModified: properties.lastModified ?? null,
      accessTier: properties.accessTier ?? null,
      metadata: properties.metadata ?? {}
    }
  };
}

export async function listStorageTables(limit = 100) {
  const max = normalizeLimit(limit);
  const tableServiceClient = getTableServiceClient();
  const tables = [];

  for await (const table of tableServiceClient.listTables()) {
    tables.push({ name: table.name });
    if (tables.length >= max) {
      break;
    }
  }

  return {
    count: tables.length,
    tables
  };
}

export async function queryTableEntities(
  tableName = env.AZURE_TABLE_DEFAULT_NAME,
  filter = undefined,
  select = [],
  limit = 100
) {
  if (!tableName) {
    throw new Error("table_name is required (or set AZURE_TABLE_DEFAULT_NAME).");
  }

  const max = normalizeLimit(limit);
  ensureConfigured();
  const tableClient = TableClient.fromConnectionString(env.AZURE_STORAGE_CONNECTION_STRING, tableName);
  const entities = [];
  const queryOptions = {};

  if (filter && String(filter).trim()) {
    queryOptions.filter = String(filter).trim();
  }
  if (Array.isArray(select) && select.length > 0) {
    queryOptions.select = select;
  }

  for await (const entity of tableClient.listEntities({ queryOptions })) {
    entities.push(entity);
    if (entities.length >= max) {
      break;
    }
  }

  return {
    table: tableName,
    count: entities.length,
    entities
  };
}

export async function healthCheck() {
  const started = Date.now();
  const blobServiceClient = getBlobServiceClient();
  await blobServiceClient.getProperties();
  const tableServiceClient = getTableServiceClient();
  const iterator = tableServiceClient.listTables();
  await iterator.next();
  return {
    status: "ok",
    latencyMs: Date.now() - started
  };
}

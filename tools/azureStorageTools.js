import {
  getBlobProperties,
  listBlobContainers,
  listBlobs,
  listStorageTables,
  queryTableEntities
} from "../connectors/azureStorage.js";
import { defineTool } from "./helpers.js";

export const azureStorageTools = [
  defineTool({
    name: "azure_list_blob_containers",
    description: "List Azure Blob Storage containers.",
    properties: {
      limit: {
        type: "integer",
        description: "Maximum number of containers to return.",
        default: 100
      }
    },
    execute: async ({ limit = 100 }) => await listBlobContainers(limit)
  }),
  defineTool({
    name: "azure_list_blobs",
    description: "List blobs from an Azure Blob container.",
    properties: {
      container_name: {
        type: "string",
        description: "Blob container name. Uses AZURE_STORAGE_DEFAULT_CONTAINER when omitted."
      },
      prefix: {
        type: "string",
        description: "Optional blob prefix."
      },
      limit: {
        type: "integer",
        description: "Maximum number of blobs to return.",
        default: 100
      }
    },
    execute: async ({ container_name, prefix = "", limit = 100 }) => await listBlobs(container_name, prefix, limit)
  }),
  defineTool({
    name: "azure_get_blob_properties",
    description: "Get metadata/properties for a specific Azure blob.",
    properties: {
      container_name: {
        type: "string",
        description: "Blob container name. Uses AZURE_STORAGE_DEFAULT_CONTAINER when omitted."
      },
      blob_name: {
        type: "string",
        description: "Blob name/path."
      }
    },
    required: ["blob_name"],
    execute: async ({ container_name, blob_name }) => await getBlobProperties(container_name, blob_name)
  }),
  defineTool({
    name: "azure_list_storage_tables",
    description: "List Azure Table Storage tables.",
    properties: {
      limit: {
        type: "integer",
        description: "Maximum number of tables to return.",
        default: 100
      }
    },
    execute: async ({ limit = 100 }) => await listStorageTables(limit)
  }),
  defineTool({
    name: "azure_query_table_entities",
    description: "Query entities from an Azure Table Storage table.",
    properties: {
      table_name: {
        type: "string",
        description: "Table name. Uses AZURE_TABLE_DEFAULT_NAME when omitted."
      },
      filter: {
        type: "string",
        description: "OData filter expression."
      },
      select: {
        type: "array",
        items: { type: "string" },
        description: "Optional list of columns/properties to select."
      },
      limit: {
        type: "integer",
        description: "Maximum number of entities to return.",
        default: 100
      }
    },
    execute: async ({ table_name, filter, select = [], limit = 100 }) =>
      await queryTableEntities(table_name, filter, select, limit)
  })
];

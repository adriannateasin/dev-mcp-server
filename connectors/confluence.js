import { env } from "../config/env.js";
import { createJsonClient, getBasicOrBearerHeaders, trimTrailingSlash } from "./http.js";

function ensureConfigured() {
  if (!env.CONFLUENCE_BASE_URL) {
    throw new Error("CONFLUENCE_BASE_URL is required.");
  }
}

function createClient() {
  ensureConfigured();
  return createJsonClient({
    baseURL: trimTrailingSlash(env.CONFLUENCE_BASE_URL),
    headers: {
      ...getBasicOrBearerHeaders({
        bearerToken: env.CONFLUENCE_BEARER_TOKEN,
        username: env.CONFLUENCE_EMAIL,
        password: env.CONFLUENCE_API_TOKEN,
        serviceName: "CONFLUENCE"
      })
    }
  });
}

function confluenceBaseUrl() {
  return trimTrailingSlash(env.CONFLUENCE_BASE_URL);
}

function escapeCqlText(input) {
  return String(input).replace(/"/g, '\\"');
}

function escapeStorageHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function toStorageRepresentation(content) {
  const normalized = String(content ?? "").replace(/\r\n/g, "\n").trim();
  if (!normalized) {
    throw new Error("content is required.");
  }

  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((paragraph) => `<p>${escapeStorageHtml(paragraph).replace(/\n/g, "<br />")}</p>`);

  return paragraphs.join("");
}

export async function searchPages(query, limit = env.CONFLUENCE_DEFAULT_LIMIT) {
  if (!query) {
    throw new Error("query is required.");
  }
  const client = createClient();
  const cql = `text~"${escapeCqlText(query)}"`;
  const response = await client.get("/rest/api/content/search", {
    params: {
      cql,
      limit,
      expand: "space,version"
    }
  });
  const results = response.data.results ?? [];
  return {
    count: results.length,
    results: results.map((page) => ({
      id: page.id,
      title: page.title,
      type: page.type,
      space: page.space?.name,
      version: page.version?.number,
      url: `${confluenceBaseUrl()}${page._links?.webui ?? ""}`
    }))
  };
}

export async function getPage(pageId) {
  if (!pageId) {
    throw new Error("page_id is required.");
  }
  const client = createClient();
  const response = await client.get(`/rest/api/content/${encodeURIComponent(pageId)}`, {
    params: {
      expand: "body.storage,space,version"
    }
  });
  const page = response.data;
  return {
    id: page.id,
    title: page.title,
    type: page.type,
    space: page.space?.name,
    version: page.version?.number,
    bodyStorage: page.body?.storage?.value ?? null,
    url: `${confluenceBaseUrl()}${page._links?.webui ?? ""}`,
    raw: page
  };
}

export async function updatePage(pageId, { title, content }) {
  if (!pageId) {
    throw new Error("page_id is required.");
  }
  if (title === undefined && content === undefined) {
    throw new Error("Provide at least one editable field: title or content.");
  }

  const client = createClient();
  const currentResponse = await client.get(`/rest/api/content/${encodeURIComponent(pageId)}`, {
    params: {
      expand: "body.storage,space,version"
    }
  });

  const currentPage = currentResponse.data;
  const nextTitle = title !== undefined ? String(title).trim() : currentPage.title;
  if (!nextTitle) {
    throw new Error("title must be a non-empty string when provided.");
  }

  const nextBody = content !== undefined ? toStorageRepresentation(content) : currentPage.body?.storage?.value;
  if (!nextBody) {
    throw new Error("Unable to resolve page body content for update.");
  }

  const nextVersion = (currentPage.version?.number ?? 0) + 1;
  const response = await client.put(`/rest/api/content/${encodeURIComponent(pageId)}`, {
    id: currentPage.id,
    type: currentPage.type ?? "page",
    title: nextTitle,
    version: {
      number: nextVersion
    },
    body: {
      storage: {
        value: nextBody,
        representation: "storage"
      }
    }
  });

  const updatedPage = response.data;
  return {
    id: updatedPage.id,
    title: updatedPage.title,
    version: updatedPage.version?.number ?? nextVersion,
    url: `${confluenceBaseUrl()}${updatedPage._links?.webui ?? currentPage._links?.webui ?? ""}`
  };
}

export async function healthCheck() {
  const client = createClient();
  const started = Date.now();
  await client.get("/rest/api/space", {
    params: { limit: 1 }
  });
  return {
    status: "ok",
    latencyMs: Date.now() - started
  };
}

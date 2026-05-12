import axios from "axios";

export function trimTrailingSlash(value) {
  return String(value ?? "").replace(/\/$/, "");
}

export function normalizeLimit(limit, fallback = 100, max = 1000) {
  const parsed = Number.parseInt(limit ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }

  return Math.min(parsed, max);
}

export function getBasicOrBearerHeaders({ bearerToken, username, password, serviceName }) {
  if (bearerToken) {
    return { Authorization: `Bearer ${bearerToken}` };
  }

  if (username && password) {
    const encoded = Buffer.from(`${username}:${password}`).toString("base64");
    return { Authorization: `Basic ${encoded}` };
  }

  throw new Error(`Provide either ${serviceName}_BEARER_TOKEN or ${serviceName}_EMAIL + ${serviceName}_API_TOKEN.`);
}

export function createJsonClient({ baseURL, timeout = 20000, headers = {}, auth }) {
  return axios.create({
    baseURL,
    timeout,
    auth,
    headers: {
      Accept: "application/json",
      ...headers
    }
  });
}
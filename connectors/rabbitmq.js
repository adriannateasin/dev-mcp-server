import { env } from "../config/env.js";
import { createJsonClient, normalizeLimit, trimTrailingSlash } from "./http.js";

function ensureConfigured() {
  if (!env.RABBITMQ_MANAGEMENT_URL) {
    throw new Error("RABBITMQ_MANAGEMENT_URL is required.");
  }
  if (!env.RABBITMQ_USERNAME || !env.RABBITMQ_PASSWORD) {
    throw new Error("RABBITMQ_USERNAME and RABBITMQ_PASSWORD are required.");
  }
}

function apiBaseUrl() {
  const trimmed = trimTrailingSlash(env.RABBITMQ_MANAGEMENT_URL);
  return trimmed.endsWith("/api") ? trimmed : `${trimmed}/api`;
}

function createClient() {
  ensureConfigured();
  return createJsonClient({
    baseURL: apiBaseUrl(),
    auth: {
      username: env.RABBITMQ_USERNAME,
      password: env.RABBITMQ_PASSWORD
    }
  });
}

export async function listQueues(vhost = env.RABBITMQ_VHOST, limit = 100) {
  const client = createClient();
  const encodedVhost = encodeURIComponent(vhost ?? "/");
  const response = await client.get(`/queues/${encodedVhost}`);
  const max = normalizeLimit(limit);
  const queues = (response.data ?? []).slice(0, max).map((queue) => ({
    name: queue.name,
    vhost: queue.vhost,
    state: queue.state,
    durable: queue.durable,
    autoDelete: queue.auto_delete,
    consumers: queue.consumers,
    messages: queue.messages,
    messagesReady: queue.messages_ready,
    messagesUnacknowledged: queue.messages_unacknowledged
  }));

  return {
    vhost: vhost ?? "/",
    count: queues.length,
    queues
  };
}

export async function getQueue(queueName, vhost = env.RABBITMQ_VHOST) {
  if (!queueName) {
    throw new Error("queue_name is required.");
  }

  const client = createClient();
  const encodedVhost = encodeURIComponent(vhost ?? "/");
  const encodedQueue = encodeURIComponent(queueName);
  const response = await client.get(`/queues/${encodedVhost}/${encodedQueue}`);
  const queue = response.data;

  return {
    name: queue.name,
    vhost: queue.vhost,
    state: queue.state,
    durable: queue.durable,
    autoDelete: queue.auto_delete,
    arguments: queue.arguments ?? {},
    consumers: queue.consumers,
    messages: queue.messages,
    messagesReady: queue.messages_ready,
    messagesUnacknowledged: queue.messages_unacknowledged,
    messageStats: queue.message_stats ?? {}
  };
}

export async function healthCheck() {
  const client = createClient();
  const started = Date.now();
  const response = await client.get("/overview");
  return {
    status: "ok",
    rabbitmqVersion: response.data?.rabbitmq_version ?? null,
    clusterName: response.data?.cluster_name ?? null,
    latencyMs: Date.now() - started
  };
}

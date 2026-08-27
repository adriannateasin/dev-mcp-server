import { env } from "../config/env.js";
import { createJsonClient, normalizeLimit, trimTrailingSlash } from "./http.js";

const DEAD_LETTER_NAME_PATTERNS = [/_error$/i, /\.dlq$/i, /dead[\-_]?letter/i, /^dlq[\._\-]/i];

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

function asRegExp(pattern, useRegex) {
  if (!pattern) {
    return null;
  }

  if (!useRegex) {
    const normalized = String(pattern).toLowerCase();
    return {
      test: (value) => String(value ?? "").toLowerCase().includes(normalized)
    };
  }

  try {
    return new RegExp(String(pattern), "i");
  } catch (error) {
    throw new Error(`Invalid regex pattern: ${error.message}`);
  }
}

function isDeadLetterQueueName(name) {
  return DEAD_LETTER_NAME_PATTERNS.some((pattern) => pattern.test(String(name ?? "")));
}

function mapQueueSummary(queue) {
  return {
    name: queue.name,
    vhost: queue.vhost,
    state: queue.state,
    durable: queue.durable,
    autoDelete: queue.auto_delete,
    consumers: queue.consumers,
    messages: queue.messages,
    messagesReady: queue.messages_ready,
    messagesUnacknowledged: queue.messages_unacknowledged,
    isDeadLetter: isDeadLetterQueueName(queue.name)
  };
}

function mapExchangeSummary(exchange) {
  return {
    name: exchange.name,
    vhost: exchange.vhost,
    type: exchange.type,
    durable: exchange.durable,
    autoDelete: exchange.auto_delete,
    internal: exchange.internal,
    arguments: exchange.arguments ?? {}
  };
}

function toAckMode(requeue) {
  return requeue ? "ack_requeue_true" : "ack_requeue_false";
}

function evaluateThreshold(value, warningThreshold, criticalThreshold) {
  if (Number(value) >= Number(criticalThreshold)) {
    return "red";
  }
  if (Number(value) >= Number(warningThreshold)) {
    return "amber";
  }
  return "green";
}

function mergeStatus(current, incoming) {
  const rank = { green: 0, amber: 1, red: 2 };
  return rank[incoming] > rank[current] ? incoming : current;
}

function toQueueTelemetry(queue) {
  const messagesReady = Number(queue.messages_ready ?? 0);
  const messagesUnacknowledged = Number(queue.messages_unacknowledged ?? 0);
  const messagesTotal = Number(queue.messages ?? messagesReady + messagesUnacknowledged);
  const consumers = Number(queue.consumers ?? 0);

  return {
    name: queue.name,
    vhost: queue.vhost,
    state: queue.state,
    consumers,
    messages: messagesTotal,
    messagesReady,
    messagesUnacknowledged,
    isDeadLetter: isDeadLetterQueueName(queue.name),
    backlogPerConsumer: consumers > 0 ? Number((messagesReady / consumers).toFixed(2)) : (messagesReady > 0 ? null : 0)
  };
}

async function listQueueTelemetry(vhost = env.RABBITMQ_VHOST) {
  const client = createClient();
  const encodedVhost = encodeURIComponent(vhost ?? "/");
  const response = await client.get(`/queues/${encodedVhost}`);
  return (response.data ?? []).map(toQueueTelemetry);
}

export async function listQueues(vhost = env.RABBITMQ_VHOST, limit = 100) {
  const client = createClient();
  const encodedVhost = encodeURIComponent(vhost ?? "/");
  const response = await client.get(`/queues/${encodedVhost}`);
  const max = normalizeLimit(limit);
  const queues = (response.data ?? []).slice(0, max).map(mapQueueSummary);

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

export async function listExchanges(vhost = env.RABBITMQ_VHOST, limit = 100) {
  const client = createClient();
  const encodedVhost = encodeURIComponent(vhost ?? "/");
  const response = await client.get(`/exchanges/${encodedVhost}`);
  const max = normalizeLimit(limit);
  const exchanges = (response.data ?? []).slice(0, max).map(mapExchangeSummary);

  return {
    vhost: vhost ?? "/",
    count: exchanges.length,
    exchanges
  };
}

export async function getQueueBindings(queueName, vhost = env.RABBITMQ_VHOST, limit = 100) {
  if (!queueName) {
    throw new Error("queue_name is required.");
  }

  const client = createClient();
  const encodedVhost = encodeURIComponent(vhost ?? "/");
  const encodedQueue = encodeURIComponent(queueName);
  const response = await client.get(`/queues/${encodedVhost}/${encodedQueue}/bindings`);
  const max = normalizeLimit(limit);

  const bindings = (response.data ?? []).slice(0, max).map((binding) => ({
    source: binding.source,
    destination: binding.destination,
    destinationType: binding.destination_type,
    routingKey: binding.routing_key,
    arguments: binding.arguments ?? {},
    propertiesKey: binding.properties_key
  }));

  return {
    queue: queueName,
    vhost: vhost ?? "/",
    count: bindings.length,
    bindings
  };
}

export async function getMessages({ queueName, vhost = env.RABBITMQ_VHOST, count = 1, requeue = true, encoding = "auto", truncate = 50000 } = {}) {
  if (!queueName) {
    throw new Error("queue_name is required.");
  }

  const client = createClient();
  const encodedVhost = encodeURIComponent(vhost ?? "/");
  const encodedQueue = encodeURIComponent(queueName);
  const safeCount = normalizeLimit(count, 1, 100);

  const response = await client.post(`/queues/${encodedVhost}/${encodedQueue}/get`, {
    count: safeCount,
    ackmode: toAckMode(requeue),
    encoding,
    truncate
  });

  const messages = (response.data ?? []).map((message) => ({
    payload: message.payload,
    payloadBytes: message.payload_bytes,
    payloadEncoding: message.payload_encoding,
    redelivered: message.redelivered,
    exchange: message.exchange,
    routingKey: message.routing_key,
    messageCount: message.message_count,
    properties: message.properties ?? {},
    headers: message.properties?.headers ?? {}
  }));

  return {
    queue: queueName,
    vhost: vhost ?? "/",
    requestedCount: safeCount,
    requeue,
    count: messages.length,
    messages
  };
}

export async function publishToQueue({ queueName, vhost = env.RABBITMQ_VHOST, payload, persistent = true, contentType, headers = {} } = {}) {
  if (!queueName) {
    throw new Error("queue_name is required.");
  }
  if (payload === undefined || payload === null) {
    throw new Error("payload is required.");
  }

  const client = createClient();
  const encodedVhost = encodeURIComponent(vhost ?? "/");
  const response = await client.post(`/exchanges/${encodedVhost}/amq.default/publish`, {
    properties: {
      delivery_mode: persistent ? 2 : 1,
      ...(contentType ? { content_type: contentType } : {}),
      headers: headers ?? {}
    },
    routing_key: queueName,
    payload: String(payload),
    payload_encoding: "string"
  });

  return {
    queue: queueName,
    vhost: vhost ?? "/",
    published: Boolean(response.data?.routed)
  };
}

export async function searchQueues({ vhost = env.RABBITMQ_VHOST, query, useRegex = false, deadLetterOnly = false, limit = 100 } = {}) {
  const client = createClient();
  const encodedVhost = encodeURIComponent(vhost ?? "/");
  const response = await client.get(`/queues/${encodedVhost}`);
  const matcher = asRegExp(query, useRegex);
  const max = normalizeLimit(limit);

  const filtered = (response.data ?? [])
    .map(mapQueueSummary)
    .filter((queue) => {
      if (deadLetterOnly && !queue.isDeadLetter) {
        return false;
      }

      if (!matcher) {
        return true;
      }

      return matcher.test(queue.name);
    });

  return {
    vhost: vhost ?? "/",
    query: query ?? null,
    useRegex,
    deadLetterOnly,
    totalMatches: filtered.length,
    count: Math.min(filtered.length, max),
    queues: filtered.slice(0, max)
  };
}

export async function getDeadLetterReport({ vhost = env.RABBITMQ_VHOST, query, useRegex = false, onlyWithMessages = true, limit = 25 } = {}) {
  const matcher = asRegExp(query, useRegex);
  const max = normalizeLimit(limit, 25, 500);
  const telemetry = await listQueueTelemetry(vhost);

  const matches = telemetry
    .filter((queue) => queue.isDeadLetter)
    .filter((queue) => (onlyWithMessages ? queue.messages > 0 : true))
    .filter((queue) => (matcher ? matcher.test(queue.name) : true))
    .sort((a, b) => b.messages - a.messages || b.messagesReady - a.messagesReady || a.name.localeCompare(b.name));

  const totalQueues = matches.length;
  const totals = matches.reduce(
    (acc, queue) => {
      acc.messages += queue.messages;
      acc.messagesReady += queue.messagesReady;
      acc.messagesUnacknowledged += queue.messagesUnacknowledged;
      return acc;
    },
    { messages: 0, messagesReady: 0, messagesUnacknowledged: 0 }
  );

  return {
    vhost: vhost ?? "/",
    query: query ?? null,
    useRegex,
    onlyWithMessages,
    totalQueues,
    totals,
    count: Math.min(totalQueues, max),
    queues: matches.slice(0, max)
  };
}

export async function getBacklogReport({
  vhost = env.RABBITMQ_VHOST,
  query,
  useRegex = false,
  includeDeadLetter = true,
  onlyWithMessages = true,
  sortBy = "messagesReady",
  limit = 25
} = {}) {
  const matcher = asRegExp(query, useRegex);
  const max = normalizeLimit(limit, 25, 500);
  const telemetry = await listQueueTelemetry(vhost);

  const allowedSort = new Set(["messages", "messagesReady", "messagesUnacknowledged", "backlogPerConsumer"]);
  const sortKey = allowedSort.has(sortBy) ? sortBy : "messagesReady";

  const matches = telemetry
    .filter((queue) => (includeDeadLetter ? true : !queue.isDeadLetter))
    .filter((queue) => (onlyWithMessages ? queue.messages > 0 : true))
    .filter((queue) => (matcher ? matcher.test(queue.name) : true))
    .sort((a, b) => {
      const aValue = a[sortKey] ?? -1;
      const bValue = b[sortKey] ?? -1;
      if (bValue !== aValue) {
        return bValue - aValue;
      }
      return b.messagesReady - a.messagesReady || a.name.localeCompare(b.name);
    });

  const totalQueues = matches.length;
  const totals = matches.reduce(
    (acc, queue) => {
      acc.messages += queue.messages;
      acc.messagesReady += queue.messagesReady;
      acc.messagesUnacknowledged += queue.messagesUnacknowledged;
      acc.consumers += queue.consumers;
      if (queue.messagesReady > 0 && queue.consumers === 0) {
        acc.queuesWithBacklogAndNoConsumers += 1;
      }
      return acc;
    },
    { messages: 0, messagesReady: 0, messagesUnacknowledged: 0, consumers: 0, queuesWithBacklogAndNoConsumers: 0 }
  );

  return {
    vhost: vhost ?? "/",
    query: query ?? null,
    useRegex,
    includeDeadLetter,
    onlyWithMessages,
    sortBy: sortKey,
    totalQueues,
    totals,
    count: Math.min(totalQueues, max),
    queues: matches.slice(0, max)
  };
}

export async function getConsumerHealthReport({
  vhost = env.RABBITMQ_VHOST,
  environment = "development",
  query,
  useRegex = false,
  includeDeadLetter = true,
  topN = 10,
  warningReadyMessages = 200,
  criticalReadyMessages = 1000,
  warningDeadLetterMessages = 50,
  criticalDeadLetterMessages = 250,
  warningNoConsumerBacklogQueues = 1,
  criticalNoConsumerBacklogQueues = 3,
  warningUnackedMessages = 200,
  criticalUnackedMessages = 1000
} = {}) {
  const matcher = asRegExp(query, useRegex);
  const safeTop = normalizeLimit(topN, 10, 50);
  const telemetry = await listQueueTelemetry(vhost);

  const filtered = telemetry
    .filter((queue) => (includeDeadLetter ? true : !queue.isDeadLetter))
    .filter((queue) => (matcher ? matcher.test(queue.name) : true));

  const totals = filtered.reduce(
    (acc, queue) => {
      acc.messages += queue.messages;
      acc.messagesReady += queue.messagesReady;
      acc.messagesUnacknowledged += queue.messagesUnacknowledged;
      acc.consumers += queue.consumers;
      if (queue.messagesReady > 0 && queue.consumers === 0) {
        acc.queuesWithBacklogAndNoConsumers += 1;
      }
      if (queue.isDeadLetter) {
        acc.deadLetterMessages += queue.messages;
        if (queue.messages > 0) {
          acc.deadLetterQueuesWithMessages += 1;
        }
      }
      return acc;
    },
    {
      messages: 0,
      messagesReady: 0,
      messagesUnacknowledged: 0,
      consumers: 0,
      queuesWithBacklogAndNoConsumers: 0,
      deadLetterMessages: 0,
      deadLetterQueuesWithMessages: 0
    }
  );

  const signals = [
    {
      key: "ready_backlog",
      label: "Ready message backlog",
      value: totals.messagesReady,
      warningThreshold: warningReadyMessages,
      criticalThreshold: criticalReadyMessages,
      status: evaluateThreshold(totals.messagesReady, warningReadyMessages, criticalReadyMessages)
    },
    {
      key: "dead_letter_messages",
      label: "Dead-letter queued messages",
      value: totals.deadLetterMessages,
      warningThreshold: warningDeadLetterMessages,
      criticalThreshold: criticalDeadLetterMessages,
      status: evaluateThreshold(totals.deadLetterMessages, warningDeadLetterMessages, criticalDeadLetterMessages)
    },
    {
      key: "no_consumer_backlog_queues",
      label: "Queues with backlog and no consumers",
      value: totals.queuesWithBacklogAndNoConsumers,
      warningThreshold: warningNoConsumerBacklogQueues,
      criticalThreshold: criticalNoConsumerBacklogQueues,
      status: evaluateThreshold(
        totals.queuesWithBacklogAndNoConsumers,
        warningNoConsumerBacklogQueues,
        criticalNoConsumerBacklogQueues
      )
    },
    {
      key: "unacknowledged_messages",
      label: "Unacknowledged messages",
      value: totals.messagesUnacknowledged,
      warningThreshold: warningUnackedMessages,
      criticalThreshold: criticalUnackedMessages,
      status: evaluateThreshold(totals.messagesUnacknowledged, warningUnackedMessages, criticalUnackedMessages)
    }
  ];

  const overallStatus = signals.reduce((status, signal) => mergeStatus(status, signal.status), "green");

  const topQueuesByReady = filtered
    .filter((queue) => queue.messagesReady > 0)
    .sort((a, b) => b.messagesReady - a.messagesReady || b.messagesUnacknowledged - a.messagesUnacknowledged || a.name.localeCompare(b.name))
    .slice(0, safeTop);

  const topDeadLetterQueues = filtered
    .filter((queue) => queue.isDeadLetter && queue.messages > 0)
    .sort((a, b) => b.messages - a.messages || a.name.localeCompare(b.name))
    .slice(0, safeTop);

  const recommendations = [];
  if (totals.queuesWithBacklogAndNoConsumers > 0) {
    recommendations.push("Investigate consumers for queues with ready messages but zero consumers.");
  }
  if (totals.deadLetterMessages > 0) {
    recommendations.push("Inspect dead-letter queues and classify failures before purging.");
  }
  if (totals.messagesUnacknowledged > warningUnackedMessages) {
    recommendations.push("High unacknowledged volume suggests slow consumers or long processing time; verify ack behavior and timeouts.");
  }
  if (totals.messagesReady > warningReadyMessages) {
    recommendations.push("Backlog is growing; consider scaling consumers or reducing producer rate.");
  }
  if (recommendations.length === 0) {
    recommendations.push("Consumer health looks stable for current thresholds.");
  }

  return {
    environment,
    vhost: vhost ?? "/",
    query: query ?? null,
    useRegex,
    includeDeadLetter,
    generatedAt: new Date().toISOString(),
    status: overallStatus,
    queueCount: filtered.length,
    thresholds: {
      warningReadyMessages,
      criticalReadyMessages,
      warningDeadLetterMessages,
      criticalDeadLetterMessages,
      warningNoConsumerBacklogQueues,
      criticalNoConsumerBacklogQueues,
      warningUnackedMessages,
      criticalUnackedMessages
    },
    totals,
    signals,
    topQueuesByReady,
    topDeadLetterQueues,
    recommendations
  };
}

export async function purgeQueue(queueName, vhost = env.RABBITMQ_VHOST) {
  if (!queueName) {
    throw new Error("queue_name is required.");
  }

  const client = createClient();
  const encodedVhost = encodeURIComponent(vhost ?? "/");
  const encodedQueue = encodeURIComponent(queueName);
  await client.delete(`/queues/${encodedVhost}/${encodedQueue}/contents`, {
    headers: {
      Accept: "*/*"
    }
  });

  return {
    queue: queueName,
    vhost: vhost ?? "/",
    purged: true
  };
}

export async function purgeDeadLetterQueues({ vhost = env.RABBITMQ_VHOST, query, useRegex = false, limit = 100, dryRun = true } = {}) {
  const { queues, totalMatches } = await searchQueues({
    vhost,
    query,
    useRegex,
    deadLetterOnly: true,
    limit
  });

  if (dryRun) {
    return {
      vhost: vhost ?? "/",
      query: query ?? null,
      useRegex,
      dryRun: true,
      totalMatches,
      selectedCount: queues.length,
      candidateQueues: queues.map((queue) => ({ name: queue.name, messages: queue.messages }))
    };
  }

  const purged = [];
  const failed = [];

  for (const queue of queues) {
    try {
      await purgeQueue(queue.name, vhost);
      purged.push(queue.name);
    } catch (error) {
      failed.push({ queue: queue.name, error: error.message });
    }
  }

  return {
    vhost: vhost ?? "/",
    query: query ?? null,
    useRegex,
    dryRun: false,
    totalMatches,
    selectedCount: queues.length,
    purgedCount: purged.length,
    failedCount: failed.length,
    purged,
    failed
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

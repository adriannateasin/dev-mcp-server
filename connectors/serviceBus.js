import { ServiceBusAdministrationClient, ServiceBusClient } from "@azure/service-bus";
import { env } from "../config/env.js";
import { normalizeLimit } from "./http.js";

function connectionStringFor(entry) {
  if (typeof entry === "string") {
    return entry;
  }
  if (entry && typeof entry === "object" && typeof entry.connectionString === "string") {
    return entry.connectionString;
  }
  return null;
}

export function resolveNamespace(namespaceName) {
  const name = namespaceName || env.SERVICEBUS_DEFAULT_NAMESPACE;
  const named = connectionStringFor(env.SERVICEBUS_CONNECTIONS[name]);

  if (named) {
    return { name, connectionString: named };
  }

  if (env.SERVICEBUS_CONNECTION_STRING && (!namespaceName || namespaceName === env.SERVICEBUS_DEFAULT_NAMESPACE)) {
    return { name, connectionString: env.SERVICEBUS_CONNECTION_STRING };
  }

  const known = new Set(Object.keys(env.SERVICEBUS_CONNECTIONS));
  if (env.SERVICEBUS_CONNECTION_STRING) {
    known.add(env.SERVICEBUS_DEFAULT_NAMESPACE);
  }
  if (known.size > 0) {
    throw new Error(`Unknown Service Bus namespace '${name}'. Known namespaces: ${[...known].join(", ")}.`);
  }
  throw new Error("Set SERVICEBUS_CONNECTION_STRING or SERVICEBUS_CONNECTIONS_JSON to enable Service Bus tools.");
}

function endpointHost(connectionString) {
  const match = /Endpoint=sb:\/\/([^/;]+)/i.exec(connectionString ?? "");
  return match ? match[1] : null;
}

function createAdminClient(namespaceName) {
  const { name, connectionString } = resolveNamespace(namespaceName);
  return {
    name,
    host: endpointHost(connectionString),
    client: new ServiceBusAdministrationClient(connectionString)
  };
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

async function collect(iterable, { matcher = null, nameOf = (item) => item.name, max = 100 } = {}) {
  const items = [];
  for await (const item of iterable) {
    if (matcher && !matcher.test(nameOf(item))) {
      continue;
    }
    items.push(item);
    if (items.length >= max) {
      break;
    }
  }
  return items;
}

function mapQueueRuntime(queue) {
  return {
    name: queue.name,
    totalMessageCount: queue.totalMessageCount,
    activeMessageCount: queue.activeMessageCount,
    deadLetterMessageCount: queue.deadLetterMessageCount,
    scheduledMessageCount: queue.scheduledMessageCount,
    transferMessageCount: queue.transferMessageCount,
    transferDeadLetterMessageCount: queue.transferDeadLetterMessageCount,
    sizeInBytes: queue.sizeInBytes,
    createdAt: queue.createdAt ?? null,
    modifiedAt: queue.modifiedAt ?? null,
    accessedAt: queue.accessedAt ?? null
  };
}

function mapSubscriptionRuntime(subscription) {
  return {
    topicName: subscription.topicName,
    subscriptionName: subscription.subscriptionName,
    totalMessageCount: subscription.totalMessageCount,
    activeMessageCount: subscription.activeMessageCount,
    deadLetterMessageCount: subscription.deadLetterMessageCount,
    transferMessageCount: subscription.transferMessageCount,
    transferDeadLetterMessageCount: subscription.transferDeadLetterMessageCount,
    createdAt: subscription.createdAt ?? null,
    modifiedAt: subscription.modifiedAt ?? null,
    accessedAt: subscription.accessedAt ?? null
  };
}

function normalizeBody(body, truncate) {
  if (body === null || body === undefined) {
    return null;
  }

  const max = normalizeLimit(truncate, 50000, 500000);

  if (Buffer.isBuffer(body) || body instanceof Uint8Array) {
    const text = Buffer.from(body).toString("utf8");
    return text.length > max ? `${text.slice(0, max)}… [truncated]` : text;
  }

  if (typeof body === "string") {
    return body.length > max ? `${body.slice(0, max)}… [truncated]` : body;
  }

  return body;
}

function mapPeekedMessage(message, truncate) {
  return {
    sequenceNumber: message.sequenceNumber?.toString() ?? null,
    messageId: message.messageId ?? null,
    correlationId: message.correlationId ?? null,
    subject: message.subject ?? null,
    contentType: message.contentType ?? null,
    enqueuedTimeUtc: message.enqueuedTimeUtc ?? null,
    scheduledEnqueueTimeUtc: message.scheduledEnqueueTimeUtc ?? null,
    deliveryCount: message.deliveryCount ?? null,
    state: message.state ?? null,
    deadLetterReason: message.deadLetterReason ?? null,
    deadLetterErrorDescription: message.deadLetterErrorDescription ?? null,
    applicationProperties: message.applicationProperties ?? {},
    body: normalizeBody(message.body, truncate)
  };
}

export function listNamespaces() {
  const namespaces = Object.entries(env.SERVICEBUS_CONNECTIONS).map(([name, entry]) => ({
    name,
    host: endpointHost(connectionStringFor(entry)),
    isDefault: name === env.SERVICEBUS_DEFAULT_NAMESPACE
  }));

  if (env.SERVICEBUS_CONNECTION_STRING && !namespaces.some((ns) => ns.name === env.SERVICEBUS_DEFAULT_NAMESPACE)) {
    namespaces.unshift({
      name: env.SERVICEBUS_DEFAULT_NAMESPACE,
      host: endpointHost(env.SERVICEBUS_CONNECTION_STRING),
      isDefault: true
    });
  }

  return {
    defaultNamespace: env.SERVICEBUS_DEFAULT_NAMESPACE,
    count: namespaces.length,
    namespaces
  };
}

export async function listQueues({ namespaceName, query, useRegex = false, limit = 100 } = {}) {
  const { name, host, client } = createAdminClient(namespaceName);
  const matcher = asRegExp(query, useRegex);
  const max = normalizeLimit(limit);

  const queues = await collect(client.listQueuesRuntimeProperties(), { matcher, max });

  return {
    namespace: name,
    host,
    query: query ?? null,
    useRegex,
    count: queues.length,
    queues: queues.map(mapQueueRuntime)
  };
}

export async function getQueue(queueName, namespaceName) {
  if (!queueName) {
    throw new Error("queue_name is required.");
  }

  const { name, host, client } = createAdminClient(namespaceName);
  const [properties, runtime] = await Promise.all([
    client.getQueue(queueName),
    client.getQueueRuntimeProperties(queueName)
  ]);

  return {
    namespace: name,
    host,
    ...mapQueueRuntime(runtime),
    status: properties.status,
    lockDuration: properties.lockDuration,
    maxDeliveryCount: properties.maxDeliveryCount,
    maxSizeInMegabytes: properties.maxSizeInMegabytes,
    requiresSession: properties.requiresSession,
    requiresDuplicateDetection: properties.requiresDuplicateDetection,
    deadLetteringOnMessageExpiration: properties.deadLetteringOnMessageExpiration,
    defaultMessageTimeToLive: properties.defaultMessageTimeToLive,
    forwardTo: properties.forwardTo ?? null,
    forwardDeadLetteredMessagesTo: properties.forwardDeadLetteredMessagesTo ?? null
  };
}

export async function listTopics({ namespaceName, query, useRegex = false, limit = 100 } = {}) {
  const { name, host, client } = createAdminClient(namespaceName);
  const matcher = asRegExp(query, useRegex);
  const max = normalizeLimit(limit);

  const topics = await collect(client.listTopicsRuntimeProperties(), { matcher, max });

  return {
    namespace: name,
    host,
    query: query ?? null,
    useRegex,
    count: topics.length,
    topics: topics.map((topic) => ({
      name: topic.name,
      subscriptionCount: topic.subscriptionCount,
      scheduledMessageCount: topic.scheduledMessageCount,
      sizeInBytes: topic.sizeInBytes,
      createdAt: topic.createdAt ?? null,
      modifiedAt: topic.modifiedAt ?? null,
      accessedAt: topic.accessedAt ?? null
    }))
  };
}

export async function listSubscriptions(topicName, { namespaceName, limit = 100 } = {}) {
  if (!topicName) {
    throw new Error("topic_name is required.");
  }

  const { name, host, client } = createAdminClient(namespaceName);
  const max = normalizeLimit(limit);

  const subscriptions = await collect(client.listSubscriptionsRuntimeProperties(topicName), { max });

  return {
    namespace: name,
    host,
    topic: topicName,
    count: subscriptions.length,
    subscriptions: subscriptions.map(mapSubscriptionRuntime)
  };
}

export async function peekMessages({
  queueName,
  topicName,
  subscriptionName,
  deadLetter = false,
  count = 10,
  truncate = 50000,
  namespaceName
} = {}) {
  if (!queueName && !(topicName && subscriptionName)) {
    throw new Error("Provide queue_name, or topic_name together with subscription_name.");
  }
  if (queueName && topicName) {
    throw new Error("Provide either queue_name or topic_name + subscription_name, not both.");
  }

  const { name, connectionString } = resolveNamespace(namespaceName);
  const client = new ServiceBusClient(connectionString);
  const safeCount = normalizeLimit(count, 10, 100);
  const receiverOptions = {
    receiveMode: "peekLock",
    ...(deadLetter ? { subQueueType: "deadLetter" } : {})
  };

  try {
    const receiver = queueName
      ? client.createReceiver(queueName, receiverOptions)
      : client.createReceiver(topicName, subscriptionName, receiverOptions);

    try {
      const messages = await receiver.peekMessages(safeCount);
      return {
        namespace: name,
        host: endpointHost(connectionString),
        entity: queueName ?? `${topicName}/subscriptions/${subscriptionName}`,
        deadLetter,
        requestedCount: safeCount,
        count: messages.length,
        messages: messages.map((message) => mapPeekedMessage(message, truncate))
      };
    } finally {
      await receiver.close();
    }
  } finally {
    await client.close();
  }
}

export async function getDeadLetterReport({
  namespaceName,
  query,
  useRegex = false,
  onlyWithMessages = true,
  includeSubscriptions = true,
  limit = 25
} = {}) {
  const { name, host, client } = createAdminClient(namespaceName);
  const matcher = asRegExp(query, useRegex);
  const max = normalizeLimit(limit, 25, 500);

  const queues = (await collect(client.listQueuesRuntimeProperties(), { matcher, max: 1000 }))
    .map((queue) => ({
      entityType: "queue",
      entity: queue.name,
      deadLetterMessageCount: queue.deadLetterMessageCount,
      transferDeadLetterMessageCount: queue.transferDeadLetterMessageCount,
      activeMessageCount: queue.activeMessageCount
    }));

  const subscriptions = [];
  if (includeSubscriptions) {
    const topics = await collect(client.listTopics(), { max: 1000 });
    for (const topic of topics) {
      const subs = await collect(client.listSubscriptionsRuntimeProperties(topic.name), {
        matcher,
        nameOf: (sub) => `${sub.topicName}/${sub.subscriptionName}`,
        max: 1000
      });
      subscriptions.push(
        ...subs.map((sub) => ({
          entityType: "subscription",
          entity: `${sub.topicName}/subscriptions/${sub.subscriptionName}`,
          deadLetterMessageCount: sub.deadLetterMessageCount,
          transferDeadLetterMessageCount: sub.transferDeadLetterMessageCount,
          activeMessageCount: sub.activeMessageCount
        }))
      );
    }
  }

  const matches = [...queues, ...subscriptions]
    .filter((entity) => (onlyWithMessages ? entity.deadLetterMessageCount > 0 : true))
    .sort(
      (a, b) =>
        b.deadLetterMessageCount - a.deadLetterMessageCount ||
        b.activeMessageCount - a.activeMessageCount ||
        a.entity.localeCompare(b.entity)
    );

  const totals = matches.reduce(
    (acc, entity) => {
      acc.deadLetterMessages += entity.deadLetterMessageCount;
      acc.transferDeadLetterMessages += entity.transferDeadLetterMessageCount;
      return acc;
    },
    { deadLetterMessages: 0, transferDeadLetterMessages: 0 }
  );

  return {
    namespace: name,
    host,
    query: query ?? null,
    useRegex,
    onlyWithMessages,
    includeSubscriptions,
    totalEntities: matches.length,
    totals,
    count: Math.min(matches.length, max),
    entities: matches.slice(0, max)
  };
}

export async function healthCheck() {
  const { name, host, client } = createAdminClient();
  const started = Date.now();
  const properties = await client.getNamespaceProperties();
  return {
    status: "ok",
    namespace: name,
    host,
    namespaceName: properties.name ?? null,
    messagingSku: properties.messagingSku ?? null,
    latencyMs: Date.now() - started
  };
}

import {
  getDeadLetterReport,
  getQueue,
  listNamespaces,
  listQueues,
  listSubscriptions,
  listTopics,
  peekMessages
} from "../connectors/serviceBus.js";
import { defineTool } from "./helpers.js";

const namespaceProperty = {
  type: "string",
  description: "Named Service Bus namespace from SERVICEBUS_CONNECTIONS_JSON (for example dev). Defaults to SERVICEBUS_DEFAULT_NAMESPACE."
};

export const serviceBusTools = [
  defineTool({
    name: "servicebus_list_namespaces",
    description: "List configured Azure Service Bus namespaces (connection names) available to tools.",
    execute: async () => listNamespaces()
  }),
  defineTool({
    name: "servicebus_list_queues",
    description:
      "List Azure Service Bus queues with message counts (active, dead-letter, scheduled). Supports optional name filtering.",
    properties: {
      namespace: namespaceProperty,
      query: {
        type: "string",
        description: "Optional queue name filter (substring or regex)."
      },
      use_regex: {
        type: "boolean",
        description: "Treat query as case-insensitive regex when true.",
        default: false
      },
      limit: {
        type: "integer",
        description: "Maximum number of queues to return.",
        default: 100
      }
    },
    execute: async ({ namespace, query, use_regex = false, limit = 100 }) =>
      await listQueues({ namespaceName: namespace, query, useRegex: use_regex, limit })
  }),
  defineTool({
    name: "servicebus_get_queue",
    description: "Get Azure Service Bus queue details, settings, and runtime message counts for a single queue.",
    properties: {
      queue_name: {
        type: "string",
        description: "Queue name."
      },
      namespace: namespaceProperty
    },
    required: ["queue_name"],
    execute: async ({ queue_name, namespace }) => await getQueue(queue_name, namespace)
  }),
  defineTool({
    name: "servicebus_list_topics",
    description: "List Azure Service Bus topics with subscription counts and sizes.",
    properties: {
      namespace: namespaceProperty,
      query: {
        type: "string",
        description: "Optional topic name filter (substring or regex)."
      },
      use_regex: {
        type: "boolean",
        description: "Treat query as case-insensitive regex when true.",
        default: false
      },
      limit: {
        type: "integer",
        description: "Maximum number of topics to return.",
        default: 100
      }
    },
    execute: async ({ namespace, query, use_regex = false, limit = 100 }) =>
      await listTopics({ namespaceName: namespace, query, useRegex: use_regex, limit })
  }),
  defineTool({
    name: "servicebus_list_subscriptions",
    description: "List subscriptions of an Azure Service Bus topic with message counts (active, dead-letter).",
    properties: {
      topic_name: {
        type: "string",
        description: "Topic name."
      },
      namespace: namespaceProperty,
      limit: {
        type: "integer",
        description: "Maximum number of subscriptions to return.",
        default: 100
      }
    },
    required: ["topic_name"],
    execute: async ({ topic_name, namespace, limit = 100 }) =>
      await listSubscriptions(topic_name, { namespaceName: namespace, limit })
  }),
  defineTool({
    name: "servicebus_peek_messages",
    description:
      "Peek messages from a Service Bus queue or topic subscription without removing them (non-destructive). Set dead_letter=true to inspect the dead-letter sub-queue.",
    properties: {
      queue_name: {
        type: "string",
        description: "Queue name. Provide either queue_name, or topic_name + subscription_name."
      },
      topic_name: {
        type: "string",
        description: "Topic name (requires subscription_name)."
      },
      subscription_name: {
        type: "string",
        description: "Subscription name (requires topic_name)."
      },
      dead_letter: {
        type: "boolean",
        description: "When true, peek the dead-letter sub-queue instead of the active queue.",
        default: false
      },
      count: {
        type: "integer",
        description: "Number of messages to peek (1-100).",
        default: 10
      },
      truncate: {
        type: "integer",
        description: "Maximum body characters returned per message.",
        default: 50000
      },
      namespace: namespaceProperty
    },
    execute: async ({ queue_name, topic_name, subscription_name, dead_letter = false, count = 10, truncate = 50000, namespace }) =>
      await peekMessages({
        queueName: queue_name,
        topicName: topic_name,
        subscriptionName: subscription_name,
        deadLetter: dead_letter,
        count,
        truncate,
        namespaceName: namespace
      })
  }),
  defineTool({
    name: "servicebus_dead_letter_report",
    description:
      "Report Service Bus queues and topic subscriptions with dead-lettered messages, sorted by highest dead-letter count.",
    properties: {
      namespace: namespaceProperty,
      query: {
        type: "string",
        description: "Optional entity name filter (substring or regex)."
      },
      use_regex: {
        type: "boolean",
        description: "Treat query as case-insensitive regex when true.",
        default: false
      },
      only_with_messages: {
        type: "boolean",
        description: "When true, include only entities that currently have dead-lettered messages.",
        default: true
      },
      include_subscriptions: {
        type: "boolean",
        description: "When true, also scan topic subscriptions (slower on namespaces with many topics).",
        default: true
      },
      limit: {
        type: "integer",
        description: "Maximum number of entities to return.",
        default: 25
      }
    },
    execute: async ({ namespace, query, use_regex = false, only_with_messages = true, include_subscriptions = true, limit = 25 }) =>
      await getDeadLetterReport({
        namespaceName: namespace,
        query,
        useRegex: use_regex,
        onlyWithMessages: only_with_messages,
        includeSubscriptions: include_subscriptions,
        limit
      })
  })
];

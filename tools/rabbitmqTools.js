import {
  getBacklogReport,
  getConsumerHealthReport,
  getDeadLetterReport,
  getMessages,
  getQueue,
  getQueueBindings,
  listExchanges,
  listQueues,
  publishToQueue,
  purgeDeadLetterQueues,
  purgeQueue,
  searchQueues
} from "../connectors/rabbitmq.js";
import { defineTool } from "./helpers.js";

export const rabbitmqTools = [
  defineTool({
    name: "rabbitmq_list_queues",
    description: "List RabbitMQ queues in a vhost via RabbitMQ management API.",
    properties: {
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      },
      limit: {
        type: "integer",
        description: "Maximum number of queues to return.",
        default: 100
      }
    },
    execute: async ({ vhost, limit = 100 }) => await listQueues(vhost, limit)
  }),
  defineTool({
    name: "rabbitmq_get_queue",
    description: "Get RabbitMQ queue details for a single queue.",
    properties: {
      queue_name: {
        type: "string",
        description: "Queue name."
      },
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      }
    },
    required: ["queue_name"],
    execute: async ({ queue_name, vhost }) => await getQueue(queue_name, vhost)
  }),
  defineTool({
    name: "rabbitmq_consumer_health_report",
    description:
      "Generate a RabbitMQ consumer health report (RAG status) using backlog, dead-letter, unacknowledged, and no-consumer signals.",
    properties: {
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      },
      environment: {
        type: "string",
        description: "Environment label for the report (for example development).",
        default: "development"
      },
      query: {
        type: "string",
        description: "Optional queue name filter (substring or regex)."
      },
      use_regex: {
        type: "boolean",
        description: "Treat query as case-insensitive regex when true.",
        default: false
      },
      include_dead_letter: {
        type: "boolean",
        description: "When false, excludes dead-letter queues from the analyzed population.",
        default: true
      },
      top_n: {
        type: "integer",
        description: "Maximum number of top queues returned in each section.",
        default: 10
      },
      warning_ready_messages: {
        type: "integer",
        description: "Amber threshold for total ready messages.",
        default: 200
      },
      critical_ready_messages: {
        type: "integer",
        description: "Red threshold for total ready messages.",
        default: 1000
      },
      warning_dead_letter_messages: {
        type: "integer",
        description: "Amber threshold for dead-letter messages.",
        default: 50
      },
      critical_dead_letter_messages: {
        type: "integer",
        description: "Red threshold for dead-letter messages.",
        default: 250
      },
      warning_no_consumer_backlog_queues: {
        type: "integer",
        description: "Amber threshold for queues with ready messages and zero consumers.",
        default: 1
      },
      critical_no_consumer_backlog_queues: {
        type: "integer",
        description: "Red threshold for queues with ready messages and zero consumers.",
        default: 3
      },
      warning_unacked_messages: {
        type: "integer",
        description: "Amber threshold for unacknowledged messages.",
        default: 200
      },
      critical_unacked_messages: {
        type: "integer",
        description: "Red threshold for unacknowledged messages.",
        default: 1000
      }
    },
    execute: async ({
      vhost,
      environment = "development",
      query,
      use_regex = false,
      include_dead_letter = true,
      top_n = 10,
      warning_ready_messages = 200,
      critical_ready_messages = 1000,
      warning_dead_letter_messages = 50,
      critical_dead_letter_messages = 250,
      warning_no_consumer_backlog_queues = 1,
      critical_no_consumer_backlog_queues = 3,
      warning_unacked_messages = 200,
      critical_unacked_messages = 1000
    }) =>
      await getConsumerHealthReport({
        vhost,
        environment,
        query,
        useRegex: use_regex,
        includeDeadLetter: include_dead_letter,
        topN: top_n,
        warningReadyMessages: warning_ready_messages,
        criticalReadyMessages: critical_ready_messages,
        warningDeadLetterMessages: warning_dead_letter_messages,
        criticalDeadLetterMessages: critical_dead_letter_messages,
        warningNoConsumerBacklogQueues: warning_no_consumer_backlog_queues,
        criticalNoConsumerBacklogQueues: critical_no_consumer_backlog_queues,
        warningUnackedMessages: warning_unacked_messages,
        criticalUnackedMessages: critical_unacked_messages
      })
  }),
  defineTool({
    name: "rabbitmq_dead_letter_report",
    description: "Report dead-letter queues and backlog totals, sorted by highest queued messages.",
    properties: {
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      },
      query: {
        type: "string",
        description: "Optional queue name filter (substring or regex)."
      },
      use_regex: {
        type: "boolean",
        description: "Treat query as case-insensitive regex when true.",
        default: false
      },
      only_with_messages: {
        type: "boolean",
        description: "When true, include only dead-letter queues that currently have messages.",
        default: true
      },
      limit: {
        type: "integer",
        description: "Maximum number of queues to return.",
        default: 25
      }
    },
    execute: async ({ vhost, query, use_regex = false, only_with_messages = true, limit = 25 }) =>
      await getDeadLetterReport({
        vhost,
        query,
        useRegex: use_regex,
        onlyWithMessages: only_with_messages,
        limit
      })
  }),
  defineTool({
    name: "rabbitmq_backlog_report",
    description:
      "Report queues with highest backlog to assess consumer pressure. Includes no-consumer backlog counts.",
    properties: {
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      },
      query: {
        type: "string",
        description: "Optional queue name filter (substring or regex)."
      },
      use_regex: {
        type: "boolean",
        description: "Treat query as case-insensitive regex when true.",
        default: false
      },
      include_dead_letter: {
        type: "boolean",
        description: "When false, excludes dead-letter queues from ranking.",
        default: true
      },
      only_with_messages: {
        type: "boolean",
        description: "When true, include only queues with messages.",
        default: true
      },
      sort_by: {
        type: "string",
        description: "Sort metric: messages, messagesReady, messagesUnacknowledged, backlogPerConsumer.",
        default: "messagesReady"
      },
      limit: {
        type: "integer",
        description: "Maximum number of queues to return.",
        default: 25
      }
    },
    execute: async ({
      vhost,
      query,
      use_regex = false,
      include_dead_letter = true,
      only_with_messages = true,
      sort_by = "messagesReady",
      limit = 25
    }) =>
      await getBacklogReport({
        vhost,
        query,
        useRegex: use_regex,
        includeDeadLetter: include_dead_letter,
        onlyWithMessages: only_with_messages,
        sortBy: sort_by,
        limit
      })
  }),
  defineTool({
    name: "rabbitmq_search_queues",
    description: "Search RabbitMQ queues by name (substring or regex), with optional dead-letter-only filtering.",
    properties: {
      query: {
        type: "string",
        description: "Queue name filter. Omit to return all queues (subject to limit)."
      },
      use_regex: {
        type: "boolean",
        description: "Treat query as case-insensitive regex when true.",
        default: false
      },
      dead_letter_only: {
        type: "boolean",
        description: "When true, include only likely dead-letter queues (for example *_error, *.dlq, deadletter*).",
        default: false
      },
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      },
      limit: {
        type: "integer",
        description: "Maximum number of queue results to return.",
        default: 100
      }
    },
    execute: async ({ query, use_regex = false, dead_letter_only = false, vhost, limit = 100 }) =>
      await searchQueues({
        vhost,
        query,
        useRegex: use_regex,
        deadLetterOnly: dead_letter_only,
        limit
      })
  }),
  defineTool({
    name: "rabbitmq_purge_queue",
    description: "Purge all messages in one RabbitMQ queue via the management API.",
    properties: {
      queue_name: {
        type: "string",
        description: "Queue name."
      },
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      }
    },
    required: ["queue_name"],
    execute: async ({ queue_name, vhost }) => await purgeQueue(queue_name, vhost)
  }),
  defineTool({
    name: "rabbitmq_purge_dead_letter_queues",
    description:
      "Find likely dead-letter queues and optionally purge them. Run with dry_run=true first to preview what would be purged.",
    properties: {
      query: {
        type: "string",
        description: "Optional queue name filter (substring or regex)."
      },
      use_regex: {
        type: "boolean",
        description: "Treat query as case-insensitive regex when true.",
        default: false
      },
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      },
      limit: {
        type: "integer",
        description: "Maximum number of matched dead-letter queues to process.",
        default: 100
      },
      dry_run: {
        type: "boolean",
        description: "When true, preview candidate queues without purging.",
        default: true
      }
    },
    execute: async ({ query, use_regex = false, vhost, limit = 100, dry_run = true }) =>
      await purgeDeadLetterQueues({
        vhost,
        query,
        useRegex: use_regex,
        limit,
        dryRun: dry_run
      })
  }),
  defineTool({
    name: "rabbitmq_list_exchanges",
    description: "List RabbitMQ exchanges in a vhost.",
    properties: {
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      },
      limit: {
        type: "integer",
        description: "Maximum number of exchanges to return.",
        default: 100
      }
    },
    execute: async ({ vhost, limit = 100 }) => await listExchanges(vhost, limit)
  }),
  defineTool({
    name: "rabbitmq_get_queue_bindings",
    description: "List exchange bindings for a specific RabbitMQ queue.",
    properties: {
      queue_name: {
        type: "string",
        description: "Queue name."
      },
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      },
      limit: {
        type: "integer",
        description: "Maximum number of bindings to return.",
        default: 100
      }
    },
    required: ["queue_name"],
    execute: async ({ queue_name, vhost, limit = 100 }) => await getQueueBindings(queue_name, vhost, limit)
  }),
  defineTool({
    name: "rabbitmq_get_messages",
    description:
      "Fetch messages from a queue for inspection. Default requeues messages to avoid destructive reads.",
    properties: {
      queue_name: {
        type: "string",
        description: "Queue name."
      },
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      },
      count: {
        type: "integer",
        description: "Number of messages to fetch (1-100).",
        default: 1
      },
      requeue: {
        type: "boolean",
        description: "When true (default), fetched messages are requeued.",
        default: true
      },
      encoding: {
        type: "string",
        description: "Payload encoding strategy (for example 'auto', 'base64').",
        default: "auto"
      },
      truncate: {
        type: "integer",
        description: "Maximum payload bytes returned per message.",
        default: 50000
      }
    },
    required: ["queue_name"],
    execute: async ({ queue_name, vhost, count = 1, requeue = true, encoding = "auto", truncate = 50000 }) =>
      await getMessages({ queueName: queue_name, vhost, count, requeue, encoding, truncate })
  }),
  defineTool({
    name: "rabbitmq_publish_to_queue",
    description: "Publish one message directly to a queue via the default exchange.",
    properties: {
      queue_name: {
        type: "string",
        description: "Queue name."
      },
      payload: {
        type: "string",
        description: "Message payload string."
      },
      vhost: {
        type: "string",
        description: "RabbitMQ vhost. Defaults to RABBITMQ_VHOST or '/'."
      },
      persistent: {
        type: "boolean",
        description: "When true, publish with delivery_mode=2.",
        default: true
      },
      content_type: {
        type: "string",
        description: "Optional content type (for example application/json)."
      }
    },
    required: ["queue_name", "payload"],
    execute: async ({ queue_name, payload, vhost, persistent = true, content_type }) =>
      await publishToQueue({
        queueName: queue_name,
        payload,
        vhost,
        persistent,
        contentType: content_type
      })
  })
];

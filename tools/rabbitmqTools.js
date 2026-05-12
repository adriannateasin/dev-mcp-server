import { getQueue, listQueues } from "../connectors/rabbitmq.js";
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
  })
];

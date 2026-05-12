import { describeResource, getLogs, getPods } from "../connectors/kubernetes.js";
import { defineTool } from "./helpers.js";

export const kubernetesTools = [
  defineTool({
    name: "get_pods",
    description: "List pods in a Kubernetes namespace.",
    properties: {
      namespace: {
        type: "string",
        description: "Kubernetes namespace.",
        default: "default"
      }
    },
    execute: async ({ namespace = "default" }) => ({
      namespace,
      pods: await getPods(namespace)
    })
  }),
  defineTool({
    name: "get_logs",
    description: "Get recent logs for a Kubernetes pod.",
    properties: {
      pod: {
        type: "string",
        description: "Pod name."
      },
      namespace: {
        type: "string",
        description: "Kubernetes namespace.",
        default: "default"
      }
    },
    required: ["pod"],
    execute: async ({ pod, namespace = "default" }) => ({
      pod,
      namespace,
      logs: await getLogs(pod, namespace)
    })
  }),
  defineTool({
    name: "describe_resource",
    description: "Describe a Kubernetes resource by type, name, and namespace.",
    properties: {
      type: {
        type: "string",
        description: "Resource type (pod, service, deployment, statefulset, daemonset, configmap, secret, job, cronjob, namespace, node)."
      },
      name: {
        type: "string",
        description: "Resource name."
      },
      namespace: {
        type: "string",
        description: "Kubernetes namespace (if namespaced resource).",
        default: "default"
      }
    },
    required: ["type", "name"],
    execute: async ({ type, name, namespace = "default" }) => ({
      type,
      name,
      namespace,
      resource: await describeResource(type, name, namespace)
    })
  })
];

import { describeResource, getLogs, getPods, listClusters } from "../connectors/kubernetes.js";
import { defineTool } from "./helpers.js";

export const kubernetesTools = [
  defineTool({
    name: "list_kube_clusters",
    description: "List configured Kubernetes cluster names and the default cluster used when clusterName is omitted.",
    execute: async () => ({
      result: listClusters()
    })
  }),
  defineTool({
    name: "get_pods",
    description: "List pods in a Kubernetes namespace. Supports named Kubernetes cluster selection.",
    properties: {
      namespace: {
        type: "string",
        description: "Kubernetes namespace.",
        default: "default"
      },
      clusterName: {
        type: "string",
        description: "Optional named Kubernetes cluster (for example: dev, prod). Defaults to KUBE_DEFAULT_CLUSTER."
      }
    },
    execute: async ({ namespace = "default", clusterName }) => ({
      namespace,
      ...(clusterName ? { clusterName } : {}),
      ...(await getPods(namespace, { clusterName }))
    })
  }),
  defineTool({
    name: "get_logs",
    description: "Get recent logs for a Kubernetes pod. Supports named Kubernetes cluster selection.",
    properties: {
      pod: {
        type: "string",
        description: "Pod name."
      },
      namespace: {
        type: "string",
        description: "Kubernetes namespace.",
        default: "default"
      },
      clusterName: {
        type: "string",
        description: "Optional named Kubernetes cluster (for example: dev, prod). Defaults to KUBE_DEFAULT_CLUSTER."
      }
    },
    required: ["pod"],
    execute: async ({ pod, namespace = "default", clusterName }) => ({
      pod,
      namespace,
      ...(clusterName ? { clusterName } : {}),
      ...(await getLogs(pod, namespace, { clusterName }))
    })
  }),
  defineTool({
    name: "describe_resource",
    description: "Describe a Kubernetes resource by type, name, and namespace. Supports named Kubernetes cluster selection.",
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
      },
      clusterName: {
        type: "string",
        description: "Optional named Kubernetes cluster (for example: dev, prod). Defaults to KUBE_DEFAULT_CLUSTER."
      }
    },
    required: ["type", "name"],
    execute: async ({ type, name, namespace = "default", clusterName }) => ({
      type,
      name,
      namespace,
      ...(clusterName ? { clusterName } : {}),
      ...(await describeResource(type, name, namespace, { clusterName }))
    })
  })
];

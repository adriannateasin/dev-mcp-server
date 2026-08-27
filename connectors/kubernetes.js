import * as k8s from "@kubernetes/client-node";
import { env } from "../config/env.js";

const clientsByCluster = new Map();

function normalizeClusterConfig(name, config) {
  const raw = config && typeof config === "object" && !Array.isArray(config) ? config : {};

  return {
    kubeConfigPath: typeof raw.kubeConfigPath === "string" && raw.kubeConfigPath.trim() ? raw.kubeConfigPath.trim() : undefined,
    context: typeof raw.context === "string" && raw.context.trim() ? raw.context.trim() : undefined
  };
}

function resolveClusterConfigs() {
  const clusters = new Map();
  const defaultClusterName = (env.KUBE_DEFAULT_CLUSTER ?? "default").trim() || "default";

  if (env.KUBE_CONFIG_PATH || env.KUBE_CONTEXT) {
    clusters.set(
      defaultClusterName,
      normalizeClusterConfig(defaultClusterName, {
        kubeConfigPath: env.KUBE_CONFIG_PATH,
        context: env.KUBE_CONTEXT
      })
    );
  }

  for (const [name, config] of Object.entries(env.KUBE_CLUSTERS ?? {})) {
    clusters.set(name, normalizeClusterConfig(name, config));
  }

  if (clusters.size === 0) {
    clusters.set(defaultClusterName, normalizeClusterConfig(defaultClusterName, {}));
  }

  if (!clusters.has(defaultClusterName)) {
    throw new Error(
      `Kubernetes default cluster \"${defaultClusterName}\" is not configured. Add it to KUBE_CLUSTERS_JSON or set KUBE_CONTEXT/KUBE_CONFIG_PATH for the default cluster.`
    );
  }

  return {
    defaultClusterName,
    clusters
  };
}

function getSelectedCluster(clusterName) {
  const { defaultClusterName, clusters } = resolveClusterConfigs();
  const selectedName = (clusterName ?? defaultClusterName).trim();

  if (!clusters.has(selectedName)) {
    const available = [...clusters.keys()].sort();
    throw new Error(
      `Unknown Kubernetes cluster \"${selectedName}\". Available clusters: ${available.join(", ") || "none"}.`
    );
  }

  return {
    name: selectedName,
    config: clusters.get(selectedName),
    defaultClusterName
  };
}

function getClientCacheKey(selected) {
  return JSON.stringify({
    name: selected.name,
    kubeConfigPath: selected.config.kubeConfigPath ?? "",
    context: selected.config.context ?? ""
  });
}

function withFallback(primary, fallback, operationName) {
  return primary().catch(async (primaryError) => {
    try {
      return await fallback();
    } catch (fallbackError) {
      throw new Error(
        `${operationName} failed. Primary error: ${primaryError.message}. Fallback error: ${fallbackError.message}`
      );
    }
  });
}

function normalizeResponse(response) {
  if (response?.body !== undefined) {
    return response.body;
  }
  return response;
}

function getClients(options = {}) {
  const selected = getSelectedCluster(options.clusterName);
  const cacheKey = getClientCacheKey(selected);

  if (clientsByCluster.has(cacheKey)) {
    return {
      clusterName: selected.name,
      defaultClusterName: selected.defaultClusterName,
      ...clientsByCluster.get(cacheKey)
    };
  }

  const kc = new k8s.KubeConfig();
  if (selected.config.kubeConfigPath) {
    kc.loadFromFile(selected.config.kubeConfigPath);
  } else {
    kc.loadFromDefault();
  }

  if (selected.config.context) {
    const availableContexts = kc.getContexts().map((context) => context.name);
    if (!availableContexts.includes(selected.config.context)) {
      throw new Error(
        `Kubernetes context \"${selected.config.context}\" was not found for cluster \"${selected.name}\". Available contexts: ${availableContexts.join(", ") || "none"}.`
      );
    }
    kc.setCurrentContext(selected.config.context);
  }

  const clients = {
    core: kc.makeApiClient(k8s.CoreV1Api),
    apps: kc.makeApiClient(k8s.AppsV1Api),
    batch: kc.makeApiClient(k8s.BatchV1Api),
    context: kc.getCurrentContext()
  };

  clientsByCluster.set(cacheKey, clients);

  return {
    clusterName: selected.name,
    defaultClusterName: selected.defaultClusterName,
    ...clients
  };
}

export function listClusters() {
  const { defaultClusterName, clusters } = resolveClusterConfigs();
  return {
    defaultCluster: defaultClusterName,
    clusters: [...clusters.entries()]
      .map(([name, config]) => ({
        name,
        context: config.context ?? null,
        kubeConfigPath: config.kubeConfigPath ?? null
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  };
}

export async function getPods(namespace = "default", options = {}) {
  const { core, clusterName, context } = getClients(options);
  const response = await withFallback(
    () => core.listNamespacedPod({ namespace }),
    () => core.listNamespacedPod(namespace),
    "list namespaced pods"
  );
  const data = normalizeResponse(response);
  const items = data.items ?? [];

  return {
    clusterName,
    context,
    pods: items.map((pod) => ({
      name: pod.metadata?.name,
      namespace: pod.metadata?.namespace,
      phase: pod.status?.phase,
      node: pod.spec?.nodeName,
      startTime: pod.status?.startTime,
      containerStatuses: (pod.status?.containerStatuses ?? []).map((status) => ({
        name: status.name,
        ready: status.ready,
        restartCount: status.restartCount
      }))
    }))
  };
}

export async function getLogs(pod, namespace = "default", options = {}) {
  if (!pod) {
    throw new Error("pod is required.");
  }

  const { core, clusterName, context } = getClients(options);
  const response = await withFallback(
    () =>
      core.readNamespacedPodLog({
        name: pod,
        namespace,
        tailLines: env.K8S_LOG_TAIL_LINES,
        timestamps: true
      }),
    () =>
      core.readNamespacedPodLog(
        pod,
        namespace,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        env.K8S_LOG_TAIL_LINES,
        true
      ),
    "read pod logs"
  );
  const data = normalizeResponse(response);
  return {
    clusterName,
    context,
    logs: typeof data === "string" ? data : JSON.stringify(data, null, 2)
  };
}

export async function describeResource(type, name, namespace = "default", options = {}) {
  if (!type || !name) {
    throw new Error("type and name are required.");
  }

  const resourceType = String(type).toLowerCase();
  const { core, apps, batch, clusterName, context } = getClients(options);

  let resource;

  switch (resourceType) {
    case "pod":
      resource = normalizeResponse(
        await withFallback(
          () => core.readNamespacedPod({ name, namespace }),
          () => core.readNamespacedPod(name, namespace),
          "describe pod"
        )
      );
      break;
    case "service":
      resource = normalizeResponse(
        await withFallback(
          () => core.readNamespacedService({ name, namespace }),
          () => core.readNamespacedService(name, namespace),
          "describe service"
        )
      );
      break;
    case "deployment":
      resource = normalizeResponse(
        await withFallback(
          () => apps.readNamespacedDeployment({ name, namespace }),
          () => apps.readNamespacedDeployment(name, namespace),
          "describe deployment"
        )
      );
      break;
    case "statefulset":
      resource = normalizeResponse(
        await withFallback(
          () => apps.readNamespacedStatefulSet({ name, namespace }),
          () => apps.readNamespacedStatefulSet(name, namespace),
          "describe statefulset"
        )
      );
      break;
    case "daemonset":
      resource = normalizeResponse(
        await withFallback(
          () => apps.readNamespacedDaemonSet({ name, namespace }),
          () => apps.readNamespacedDaemonSet(name, namespace),
          "describe daemonset"
        )
      );
      break;
    case "configmap":
      resource = normalizeResponse(
        await withFallback(
          () => core.readNamespacedConfigMap({ name, namespace }),
          () => core.readNamespacedConfigMap(name, namespace),
          "describe configmap"
        )
      );
      break;
    case "secret": {
      const secret = normalizeResponse(
        await withFallback(
          () => core.readNamespacedSecret({ name, namespace }),
          () => core.readNamespacedSecret(name, namespace),
          "describe secret"
        )
      );
      resource = {
        kind: secret.kind,
        metadata: secret.metadata,
        type: secret.type,
        dataKeys: Object.keys(secret.data ?? {})
      };
      break;
    }
    case "job":
      resource = normalizeResponse(
        await withFallback(
          () => batch.readNamespacedJob({ name, namespace }),
          () => batch.readNamespacedJob(name, namespace),
          "describe job"
        )
      );
      break;
    case "cronjob":
      resource = normalizeResponse(
        await withFallback(
          () => batch.readNamespacedCronJob({ name, namespace }),
          () => batch.readNamespacedCronJob(name, namespace),
          "describe cronjob"
        )
      );
      break;
    case "namespace":
      resource = normalizeResponse(
        await withFallback(
          () => core.readNamespace({ name }),
          () => core.readNamespace(name),
          "describe namespace"
        )
      );
      break;
    case "node":
      resource = normalizeResponse(
        await withFallback(
          () => core.readNode({ name }),
          () => core.readNode(name),
          "describe node"
        )
      );
      break;
    default:
      throw new Error(
        `Unsupported resource type "${type}". Try one of: pod, service, deployment, statefulset, daemonset, configmap, secret, job, cronjob, namespace, node.`
      );
  }

  return {
    clusterName,
    context,
    resource
  };
}

export async function healthCheck(options = {}) {
  const { core, clusterName, context } = getClients(options);
  const started = Date.now();
  const response = await withFallback(
    () => core.listNamespace({ limit: 1 }),
    () => core.listNamespace(undefined, undefined, undefined, undefined, 1),
    "list namespaces"
  );
  const data = normalizeResponse(response);
  return {
    status: "ok",
    clusterName,
    context,
    namespacesSeen: data.items?.length ?? 0,
    latencyMs: Date.now() - started
  };
}

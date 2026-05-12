import * as k8s from "@kubernetes/client-node";
import { env } from "../config/env.js";

let clients;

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

function getClients() {
  if (clients) {
    return clients;
  }

  const kc = new k8s.KubeConfig();
  if (env.KUBE_CONFIG_PATH) {
    kc.loadFromFile(env.KUBE_CONFIG_PATH);
  } else {
    kc.loadFromDefault();
  }

  if (env.KUBE_CONTEXT) {
    kc.setCurrentContext(env.KUBE_CONTEXT);
  }

  clients = {
    core: kc.makeApiClient(k8s.CoreV1Api),
    apps: kc.makeApiClient(k8s.AppsV1Api),
    batch: kc.makeApiClient(k8s.BatchV1Api)
  };
  return clients;
}

export async function getPods(namespace = "default") {
  const { core } = getClients();
  const response = await withFallback(
    () => core.listNamespacedPod({ namespace }),
    () => core.listNamespacedPod(namespace),
    "list namespaced pods"
  );
  const data = normalizeResponse(response);
  const items = data.items ?? [];

  return items.map((pod) => ({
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
  }));
}

export async function getLogs(pod, namespace = "default") {
  if (!pod) {
    throw new Error("pod is required.");
  }

  const { core } = getClients();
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
  return typeof data === "string" ? data : JSON.stringify(data, null, 2);
}

export async function describeResource(type, name, namespace = "default") {
  if (!type || !name) {
    throw new Error("type and name are required.");
  }

  const resourceType = String(type).toLowerCase();
  const { core, apps, batch } = getClients();

  switch (resourceType) {
    case "pod":
      return normalizeResponse(
        await withFallback(
          () => core.readNamespacedPod({ name, namespace }),
          () => core.readNamespacedPod(name, namespace),
          "describe pod"
        )
      );
    case "service":
      return normalizeResponse(
        await withFallback(
          () => core.readNamespacedService({ name, namespace }),
          () => core.readNamespacedService(name, namespace),
          "describe service"
        )
      );
    case "deployment":
      return normalizeResponse(
        await withFallback(
          () => apps.readNamespacedDeployment({ name, namespace }),
          () => apps.readNamespacedDeployment(name, namespace),
          "describe deployment"
        )
      );
    case "statefulset":
      return normalizeResponse(
        await withFallback(
          () => apps.readNamespacedStatefulSet({ name, namespace }),
          () => apps.readNamespacedStatefulSet(name, namespace),
          "describe statefulset"
        )
      );
    case "daemonset":
      return normalizeResponse(
        await withFallback(
          () => apps.readNamespacedDaemonSet({ name, namespace }),
          () => apps.readNamespacedDaemonSet(name, namespace),
          "describe daemonset"
        )
      );
    case "configmap":
      return normalizeResponse(
        await withFallback(
          () => core.readNamespacedConfigMap({ name, namespace }),
          () => core.readNamespacedConfigMap(name, namespace),
          "describe configmap"
        )
      );
    case "secret": {
      const secret = normalizeResponse(
        await withFallback(
          () => core.readNamespacedSecret({ name, namespace }),
          () => core.readNamespacedSecret(name, namespace),
          "describe secret"
        )
      );
      return {
        kind: secret.kind,
        metadata: secret.metadata,
        type: secret.type,
        dataKeys: Object.keys(secret.data ?? {})
      };
    }
    case "job":
      return normalizeResponse(
        await withFallback(
          () => batch.readNamespacedJob({ name, namespace }),
          () => batch.readNamespacedJob(name, namespace),
          "describe job"
        )
      );
    case "cronjob":
      return normalizeResponse(
        await withFallback(
          () => batch.readNamespacedCronJob({ name, namespace }),
          () => batch.readNamespacedCronJob(name, namespace),
          "describe cronjob"
        )
      );
    case "namespace":
      return normalizeResponse(
        await withFallback(
          () => core.readNamespace({ name }),
          () => core.readNamespace(name),
          "describe namespace"
        )
      );
    case "node":
      return normalizeResponse(
        await withFallback(
          () => core.readNode({ name }),
          () => core.readNode(name),
          "describe node"
        )
      );
    default:
      throw new Error(
        `Unsupported resource type "${type}". Try one of: pod, service, deployment, statefulset, daemonset, configmap, secret, job, cronjob, namespace, node.`
      );
  }
}

export async function healthCheck() {
  const { core } = getClients();
  const started = Date.now();
  const response = await withFallback(
    () => core.listNamespace({ limit: 1 }),
    () => core.listNamespace(undefined, undefined, undefined, undefined, 1),
    "list namespaces"
  );
  const data = normalizeResponse(response);
  return {
    status: "ok",
    namespacesSeen: data.items?.length ?? 0,
    latencyMs: Date.now() - started
  };
}

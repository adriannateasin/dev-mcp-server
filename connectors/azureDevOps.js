import { env } from "../config/env.js";
import { createJsonClient, normalizeLimit, trimTrailingSlash } from "./http.js";

const API_VERSION = "7.1";

function ensureConfigured() {
  if (!env.AZURE_DEVOPS_ORGANIZATION_URL && !env.AZURE_DEVOPS_ORGANIZATION) {
    throw new Error("Provide AZURE_DEVOPS_ORGANIZATION_URL or AZURE_DEVOPS_ORGANIZATION.");
  }

  if (!env.AZURE_DEVOPS_PAT && !env.AZURE_DEVOPS_BEARER_TOKEN) {
    throw new Error("Provide either AZURE_DEVOPS_PAT or AZURE_DEVOPS_BEARER_TOKEN.");
  }
}

function organizationBaseUrl() {
  if (env.AZURE_DEVOPS_ORGANIZATION_URL) {
    return trimTrailingSlash(env.AZURE_DEVOPS_ORGANIZATION_URL);
  }

  return `https://dev.azure.com/${String(env.AZURE_DEVOPS_ORGANIZATION ?? "").trim()}`;
}

function createAuthHeaders() {
  if (env.AZURE_DEVOPS_BEARER_TOKEN) {
    return {
      Authorization: `Bearer ${env.AZURE_DEVOPS_BEARER_TOKEN}`
    };
  }

  const encoded = Buffer.from(`:${env.AZURE_DEVOPS_PAT}`).toString("base64");
  return {
    Authorization: `Basic ${encoded}`
  };
}

function simplifyIdentity(identity) {
  return identity
    ? {
        id: identity.id,
        displayName: identity.displayName,
        uniqueName: identity.uniqueName
      }
    : null;
}

function createClient(baseURL = organizationBaseUrl()) {
  ensureConfigured();
  return createJsonClient({
    baseURL,
    headers: createAuthHeaders()
  });
}

function normalizeSkip(skip, fallback = 0) {
  const parsed = Number.parseInt(skip ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return fallback;
  }

  return parsed;
}

function parsePullRequestUrl(prUrl) {
  if (!prUrl) {
    throw new Error("pr_url is required when explicit pull request identifiers are not provided.");
  }

  let url;
  try {
    url = new URL(String(prUrl).trim());
  } catch {
    throw new Error("pr_url must be a valid Azure DevOps pull request URL.");
  }

  const pathSegments = url.pathname.split("/").filter(Boolean);
  let organizationUrl;
  let segments;

  if (url.hostname === "dev.azure.com") {
    if (pathSegments.length < 6) {
      throw new Error("pr_url does not match the expected dev.azure.com pull request format.");
    }

    organizationUrl = `${url.origin}/${pathSegments[0]}`;
    segments = pathSegments.slice(1);
  } else if (url.hostname.endsWith(".visualstudio.com")) {
    organizationUrl = url.origin;
    segments = pathSegments;
  } else {
    throw new Error("pr_url must point to Azure DevOps.");
  }

  if (segments.length < 5 || segments[1] !== "_git" || segments[3] !== "pullrequest") {
    throw new Error("pr_url does not match the expected Azure DevOps pull request format.");
  }

  const pullRequestId = Number.parseInt(segments[4], 10);
  if (!Number.isFinite(pullRequestId) || pullRequestId <= 0) {
    throw new Error("pr_url does not contain a valid pull request id.");
  }

  return {
    organizationUrl,
    project: decodeURIComponent(segments[0]),
    repository: decodeURIComponent(segments[2]),
    pullRequestId
  };
}

function normalizePullRequestRef({
  prUrl,
  organizationUrl,
  project,
  repository,
  pullRequestId
}) {
  const fromUrl = prUrl ? parsePullRequestUrl(prUrl) : null;
  const resolvedOrganizationUrl = trimTrailingSlash(
    fromUrl?.organizationUrl ?? organizationUrl ?? organizationBaseUrl()
  );
  const resolvedProject = String(fromUrl?.project ?? project ?? env.AZURE_DEVOPS_DEFAULT_PROJECT ?? "").trim();
  const resolvedRepository = String(fromUrl?.repository ?? repository ?? env.AZURE_DEVOPS_DEFAULT_REPOSITORY ?? "").trim();
  const resolvedPullRequestId = Number.parseInt(fromUrl?.pullRequestId ?? pullRequestId ?? "", 10);

  if (!resolvedOrganizationUrl) {
    throw new Error("organization_url is required when not provided by pr_url or environment.");
  }

  if (!resolvedProject) {
    throw new Error("project is required when not provided by pr_url or environment.");
  }

  if (!resolvedRepository) {
    throw new Error("repository is required when not provided by pr_url or environment.");
  }

  if (!Number.isFinite(resolvedPullRequestId) || resolvedPullRequestId <= 0) {
    throw new Error("pull_request_id is required and must be a positive integer when not provided by pr_url.");
  }

  return {
    organizationUrl: resolvedOrganizationUrl,
    project: resolvedProject,
    repository: resolvedRepository,
    pullRequestId: resolvedPullRequestId
  };
}

function repositoryApiPath({ project, repository }) {
  return `/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repository)}`;
}

function pullRequestApiPath(ref) {
  return `${repositoryApiPath(ref)}/pullRequests/${ref.pullRequestId}`;
}

function simplifyReviewer(reviewer) {
  return {
    id: reviewer?.id,
    displayName: reviewer?.displayName,
    uniqueName: reviewer?.uniqueName,
    vote: reviewer?.vote,
    isRequired: reviewer?.isRequired ?? false,
    hasDeclined: reviewer?.hasDeclined ?? false
  };
}

function simplifyPullRequest(pr) {
  return {
    pullRequestId: pr.pullRequestId,
    repository: {
      id: pr.repository?.id,
      name: pr.repository?.name,
      url: pr.repository?.url,
      project: {
        id: pr.repository?.project?.id,
        name: pr.repository?.project?.name
      }
    },
    title: pr.title,
    description: pr.description,
    status: pr.status,
    sourceRefName: pr.sourceRefName,
    targetRefName: pr.targetRefName,
    createdBy: pr.createdBy
      ? {
          id: pr.createdBy.id,
          displayName: pr.createdBy.displayName,
          uniqueName: pr.createdBy.uniqueName
        }
      : null,
    creationDate: pr.creationDate,
    closedDate: pr.closedDate,
    mergeStatus: pr.mergeStatus,
    isDraft: pr.isDraft ?? false,
    reviewers: (pr.reviewers ?? []).map(simplifyReviewer),
    lastMergeSourceCommit: pr.lastMergeSourceCommit,
    lastMergeTargetCommit: pr.lastMergeTargetCommit,
    url: pr.url,
    webUrl: pr._links?.web?.href ?? null,
    raw: pr
  };
}

async function getPullRequestRaw(refInput) {
  const ref = normalizePullRequestRef(refInput);
  const client = createClient(ref.organizationUrl);
  const response = await client.get(pullRequestApiPath(ref), {
    params: {
      "api-version": API_VERSION
    }
  });

  return {
    ref,
    pullRequest: response.data
  };
}

async function getPullRequestIterations(ref) {
  const client = createClient(ref.organizationUrl);
  const response = await client.get(`${pullRequestApiPath(ref)}/iterations`, {
    params: {
      "api-version": API_VERSION
    }
  });

  return [...(response.data?.value ?? [])].sort((left, right) => (left.id ?? 0) - (right.id ?? 0));
}

export async function getPullRequest(refInput) {
  const { ref, pullRequest } = await getPullRequestRaw(refInput);
  return {
    ...simplifyPullRequest(pullRequest),
    ref
  };
}

export async function listPullRequestChanges(refInput, top = env.AZURE_DEVOPS_DEFAULT_TOP, skip = 0) {
  const { ref, pullRequest } = await getPullRequestRaw(refInput);
  const iterations = await getPullRequestIterations(ref);
  const latestIteration = iterations.at(-1);

  if (!latestIteration?.id) {
    return {
      ref,
      pullRequest: simplifyPullRequest(pullRequest),
      iteration: null,
      changeEntries: []
    };
  }

  const client = createClient(ref.organizationUrl);
  const response = await client.get(`${pullRequestApiPath(ref)}/iterations/${latestIteration.id}/changes`, {
    params: {
      "$top": normalizeLimit(top, env.AZURE_DEVOPS_DEFAULT_TOP, 1000),
      "$skip": normalizeSkip(skip),
      "api-version": API_VERSION
    }
  });

  const data = response.data ?? {};
  const changeEntries = data.changeEntries ?? [];

  return {
    ref,
    pullRequest: simplifyPullRequest(pullRequest),
    iteration: {
      id: latestIteration.id,
      description: latestIteration.description,
      author: latestIteration.author
        ? {
            id: latestIteration.author.id,
            displayName: latestIteration.author.displayName,
            uniqueName: latestIteration.author.uniqueName
          }
        : null,
      createdDate: latestIteration.createdDate,
      updatedDate: latestIteration.updatedDate
    },
    count: changeEntries.length,
    changeEntries: changeEntries.map((entry) => ({
      changeTrackingId: entry.changeTrackingId,
      changeId: entry.changeId,
      changeType: entry.changeType,
      item: entry.item
        ? {
            objectId: entry.item.objectId,
            originalObjectId: entry.item.originalObjectId,
            path: entry.item.path,
            url: entry.item.url,
            gitObjectType: entry.item.gitObjectType,
            isFolder: entry.item.isFolder ?? false,
            isSymLink: entry.item.isSymLink ?? false
          }
        : null
    }))
  };
}

export async function listPullRequestThreads(refInput) {
  const { ref, pullRequest } = await getPullRequestRaw(refInput);
  const client = createClient(ref.organizationUrl);
  const response = await client.get(`${pullRequestApiPath(ref)}/threads`, {
    params: {
      "api-version": API_VERSION
    }
  });

  const threads = response.data?.value ?? [];

  return {
    ref,
    pullRequest: simplifyPullRequest(pullRequest),
    count: threads.length,
    threads: threads.map((thread) => ({
      id: thread.id,
      status: thread.status,
      publishedDate: thread.publishedDate,
      lastUpdatedDate: thread.lastUpdatedDate,
      isDeleted: thread.isDeleted ?? false,
      filePath: thread.threadContext?.filePath ?? null,
      rightFileStart: thread.threadContext?.rightFileStart ?? null,
      rightFileEnd: thread.threadContext?.rightFileEnd ?? null,
      leftFileStart: thread.threadContext?.leftFileStart ?? null,
      leftFileEnd: thread.threadContext?.leftFileEnd ?? null,
      comments: (thread.comments ?? []).map((comment) => ({
        id: comment.id,
        parentCommentId: comment.parentCommentId,
        author: comment.author
          ? {
              id: comment.author.id,
              displayName: comment.author.displayName,
              uniqueName: comment.author.uniqueName
            }
          : null,
        publishedDate: comment.publishedDate,
        lastUpdatedDate: comment.lastUpdatedDate,
        content: comment.content,
        commentType: comment.commentType,
        isDeleted: comment.isDeleted ?? false
      }))
    }))
  };
}

export async function listPullRequestCommentIds(refInput) {
  const { ref, pullRequest } = await getPullRequestRaw(refInput);
  const client = createClient(ref.organizationUrl);
  const response = await client.get(`${pullRequestApiPath(ref)}/threads`, {
    params: {
      "api-version": API_VERSION
    }
  });


async function findThreadByCommentId(ref, commentId) {
  return {
    ref,
    pullRequest: simplifyPullRequest(pullRequest),
    count: threads.length,
    threads: threads.map((thread) => ({
      threadId: thread.id,
      status: thread.status,
      filePath: thread.threadContext?.filePath ?? null,
      comments: (thread.comments ?? []).map((comment) => ({
        commentId: comment.id,
        parentCommentId: comment.parentCommentId,
        author: simplifyIdentity(comment.author),
        publishedDate: comment.publishedDate,
        lastUpdatedDate: comment.lastUpdatedDate,
        content: comment.content,
        commentType: comment.commentType,
        isDeleted: comment.isDeleted ?? false
      }))
    }))
  };
}

async function findThreadByCommentId(ref, commentId) {
  const client = createClient(ref.organizationUrl);
  const response = await client.get(`${pullRequestApiPath(ref)}/threads`, {
    params: {
      "api-version": API_VERSION
    }
  });

  const threads = response.data?.value ?? [];
  for (const thread of threads) {
    const comment = (thread.comments ?? []).find((entry) => Number(entry.id) === commentId);
    if (comment) {
      return {
        threadId: thread.id,
        comment
      };
    }
  }

  return null;
}

  return {
    ref,
    pullRequest: simplifyPullRequest(pullRequest),
    count: threads.length,
    threads: threads.map((thread) => ({
      id: thread.id,
      status: thread.status,
      publishedDate: thread.publishedDate,
      lastUpdatedDate: thread.lastUpdatedDate,
      isDeleted: thread.isDeleted ?? false,
      filePath: thread.threadContext?.filePath ?? null,
      rightFileStart: thread.threadContext?.rightFileStart ?? null,
      rightFileEnd: thread.threadContext?.rightFileEnd ?? null,
      leftFileStart: thread.threadContext?.leftFileStart ?? null,
      leftFileEnd: thread.threadContext?.leftFileEnd ?? null,
      comments: (thread.comments ?? []).map((comment) => ({
        id: comment.id,
        parentCommentId: comment.parentCommentId,
        author: comment.author
          ? {
              id: comment.author.id,
              displayName: comment.author.displayName,
              uniqueName: comment.author.uniqueName
            }
          : null,
        publishedDate: comment.publishedDate,
        lastUpdatedDate: comment.lastUpdatedDate,
        content: comment.content,
        commentType: comment.commentType,
        isDeleted: comment.isDeleted ?? false
      }))
    }))
  };
}

export async function getPullRequestFile(refInput, path, versionType = "source") {
  const normalizedPath = String(path ?? "").trim();
  if (!normalizedPath) {
    throw new Error("path is required.");
  }

  const normalizedVersionType = String(versionType ?? "source").trim().toLowerCase();
  if (!["source", "target"].includes(normalizedVersionType)) {
    throw new Error('version_type must be either "source" or "target".');
  }

  const { ref, pullRequest } = await getPullRequestRaw(refInput);
  const commitId =
    normalizedVersionType === "source"
      ? pullRequest.lastMergeSourceCommit?.commitId
      : pullRequest.lastMergeTargetCommit?.commitId;

  if (!commitId) {
    throw new Error(`Unable to resolve the ${normalizedVersionType} commit for this pull request.`);
  }

  const client = createClient(ref.organizationUrl);
  const response = await client.get(`${repositoryApiPath(ref)}/items`, {
    params: {
      path: normalizedPath,
      includeContent: true,
      "versionDescriptor.version": commitId,
      "versionDescriptor.versionType": "commit",
      "api-version": API_VERSION
    }
  });

  const item = response.data ?? {};
  return {
    ref,
    pullRequest: simplifyPullRequest(pullRequest),
    path: normalizedPath,
    versionType: normalizedVersionType,
    commitId,
    objectId: item.objectId ?? null,
    gitObjectType: item.gitObjectType ?? null,
    contentMetadata: item.contentMetadata ?? null,
    content: item.content ?? null,
    isBinary: item.content === undefined,
    raw: item
  };
}

function buildThreadContext({ filePath, line, lineEnd, side = "right" }) {
  const normalizedFilePath = String(filePath ?? "").trim();
  if (!normalizedFilePath) {
    throw new Error("file_path is required.");
  }

  const startLine = Number.parseInt(line ?? "", 10);
  if (!Number.isFinite(startLine) || startLine <= 0) {
    throw new Error("line is required and must be a positive integer.");
  }

  const endLine = Number.parseInt(lineEnd ?? line ?? "", 10);
  if (!Number.isFinite(endLine) || endLine < startLine) {
    throw new Error("line_end must be greater than or equal to line when provided.");
  }

  const normalizedSide = String(side ?? "right").trim().toLowerCase();
  if (!["left", "right"].includes(normalizedSide)) {
    throw new Error('side must be either "left" or "right" when provided.');
  }

  const context = {
    filePath: normalizedFilePath
  };

  const range = {
    line: startLine,
    offset: 1
  };
  const rangeEnd = {
    line: endLine,
    offset: 1
  };

  if (normalizedSide === "right") {
    context.rightFileStart = range;
    context.rightFileEnd = rangeEnd;
  } else {
    context.leftFileStart = range;
    context.leftFileEnd = rangeEnd;
  }

  return context;
}

function simplifyThread(thread) {
  return {
    id: thread.id,
    status: thread.status,
    publishedDate: thread.publishedDate,
    lastUpdatedDate: thread.lastUpdatedDate,
    isDeleted: thread.isDeleted ?? false,
    filePath: thread.threadContext?.filePath ?? null,
    rightFileStart: thread.threadContext?.rightFileStart ?? null,
    rightFileEnd: thread.threadContext?.rightFileEnd ?? null,
    leftFileStart: thread.threadContext?.leftFileStart ?? null,
    leftFileEnd: thread.threadContext?.leftFileEnd ?? null,
    comments: (thread.comments ?? []).map((comment) => ({
      id: comment.id,
      parentCommentId: comment.parentCommentId,
      author: simplifyIdentity(comment.author),
      publishedDate: comment.publishedDate,
      lastUpdatedDate: comment.lastUpdatedDate,
      content: comment.content,
      commentType: comment.commentType,
      isDeleted: comment.isDeleted ?? false
    }))
  };
}

export async function createPullRequestThread(refInput, { content, filePath, line, lineEnd, side = "right" }) {
  const normalizedContent = String(content ?? "").trim();
  if (!normalizedContent) {
    throw new Error("content is required.");
  }

  const { ref, pullRequest } = await getPullRequestRaw(refInput);
  const client = createClient(ref.organizationUrl);
  const payload = {
    comments: [
      {
        parentCommentId: 0,
        content: normalizedContent,
        commentType: 1
      }
    ],
    status: 1
  };

  if (filePath) {
    payload.threadContext = buildThreadContext({ filePath, line, lineEnd, side });
  }

  const response = await client.post(`${pullRequestApiPath(ref)}/threads`, payload, {
    params: {
      "api-version": API_VERSION
    }
  });

  return {
    ref,
    pullRequest: simplifyPullRequest(pullRequest),
    thread: simplifyThread(response.data)
  };
}

export async function replyToPullRequestThread(refInput, threadId, content) {
  const normalizedThreadId = Number.parseInt(threadId ?? "", 10);
  if (!Number.isFinite(normalizedThreadId) || normalizedThreadId <= 0) {
    throw new Error("thread_id is required and must be a positive integer.");
  }

  const normalizedContent = String(content ?? "").trim();
  if (!normalizedContent) {
    throw new Error("content is required.");
  }

  const { ref, pullRequest } = await getPullRequestRaw(refInput);
  const client = createClient(ref.organizationUrl);
  const response = await client.post(
    `${pullRequestApiPath(ref)}/threads/${normalizedThreadId}/comments`,
    {
      content: normalizedContent,
      commentType: 1
    },
    {
      params: {
        "api-version": API_VERSION
      }
    }
  );

  return {
    ref,
    pullRequest: simplifyPullRequest(pullRequest),
    threadId: normalizedThreadId,
    comment: {
      id: response.data?.id,
      parentCommentId: response.data?.parentCommentId,
      author: simplifyIdentity(response.data?.author),
      publishedDate: response.data?.publishedDate,
      lastUpdatedDate: response.data?.lastUpdatedDate,
      content: response.data?.content,
      commentType: response.data?.commentType,
      isDeleted: response.data?.isDeleted ?? false
    }
  };
}

export async function replyToPullRequestComment(refInput, commentId, content) {
  const normalizedCommentId = Number.parseInt(commentId ?? "", 10);
  if (!Number.isFinite(normalizedCommentId) || normalizedCommentId <= 0) {
    throw new Error("comment_id is required and must be a positive integer.");
  }

  const normalizedContent = String(content ?? "").trim();
  if (!normalizedContent) {
    throw new Error("content is required.");
  }

  const { ref, pullRequest } = await getPullRequestRaw(refInput);
  const target = await findThreadByCommentId(ref, normalizedCommentId);

  if (!target?.threadId) {
    throw new Error(`Unable to find a pull request thread containing comment id ${normalizedCommentId}.`);
  }

  const client = createClient(ref.organizationUrl);
  const response = await client.post(
    `${pullRequestApiPath(ref)}/threads/${target.threadId}/comments`,
    {
      parentCommentId: normalizedCommentId,
      content: normalizedContent,
      commentType: 1
    },
    {
      params: {
        "api-version": API_VERSION
      }
    }
  );

  return {
    ref,
    pullRequest: simplifyPullRequest(pullRequest),
    threadId: target.threadId,
    repliedToCommentId: normalizedCommentId,
    comment: {
      id: response.data?.id,
      parentCommentId: response.data?.parentCommentId,
      author: simplifyIdentity(response.data?.author),
      publishedDate: response.data?.publishedDate,
      lastUpdatedDate: response.data?.lastUpdatedDate,
      content: response.data?.content,
      commentType: response.data?.commentType,
      isDeleted: response.data?.isDeleted ?? false
    }
  };
}

export async function getPullRequestDiff(refInput, path) {
  const normalizedPath = String(path ?? "").trim();
  if (!normalizedPath) {
    throw new Error("path is required.");
  }

  const { ref, pullRequest } = await getPullRequestRaw(refInput);
  const sourceCommitId = pullRequest.lastMergeSourceCommit?.commitId;
  const targetCommitId = pullRequest.lastMergeTargetCommit?.commitId;

  if (!sourceCommitId || !targetCommitId) {
    throw new Error("Unable to resolve the source and target commits for this pull request.");
  }

  const sourceFile = await getPullRequestFile(ref, normalizedPath, "source").catch((error) => {
    if (error?.response?.status === 404) {
      return null;
    }

    throw error;
  });
  const targetFile = await getPullRequestFile(ref, normalizedPath, "target").catch((error) => {
    if (error?.response?.status === 404) {
      return null;
    }

    throw error;
  });

  return {
    ref,
    pullRequest: simplifyPullRequest(pullRequest),
    path: normalizedPath,
    sourceCommitId,
    targetCommitId,
    source: sourceFile
      ? {
          commitId: sourceFile.commitId,
          objectId: sourceFile.objectId,
          content: sourceFile.content,
          isBinary: sourceFile.isBinary,
          contentMetadata: sourceFile.contentMetadata
        }
      : null,
    target: targetFile
      ? {
          commitId: targetFile.commitId,
          objectId: targetFile.objectId,
          content: targetFile.content,
          isBinary: targetFile.isBinary,
          contentMetadata: targetFile.contentMetadata
        }
      : null
  };
}

export async function summarizePullRequestForReview(
  refInput,
  { maxFiles = env.AZURE_DEVOPS_REVIEW_SUMMARY_MAX_FILES } = {}
) {
  const pullRequest = await getPullRequest(refInput);
  const changes = await listPullRequestChanges(refInput, maxFiles, 0);
  const threads = await listPullRequestThreads(refInput);

  const files = changes.changeEntries.map((entry) => entry.item?.path).filter(Boolean);

  return {
    ref: pullRequest.ref,
    pullRequest: {
      pullRequestId: pullRequest.pullRequestId,
      title: pullRequest.title,
      description: pullRequest.description,
      status: pullRequest.status,
      sourceRefName: pullRequest.sourceRefName,
      targetRefName: pullRequest.targetRefName,
      mergeStatus: pullRequest.mergeStatus,
      isDraft: pullRequest.isDraft,
      createdBy: pullRequest.createdBy,
      reviewers: pullRequest.reviewers,
      webUrl: pullRequest.webUrl
    },
    reviewSummary: {
      changedFileCount: changes.count,
      changedFiles: files,
      existingThreadCount: threads.count,
      activeThreadCount: threads.threads.filter((thread) => String(thread.status ?? "").toLowerCase() !== "closed").length,
      fileThreads: threads.threads
        .filter((thread) => thread.filePath)
        .map((thread) => ({
          id: thread.id,
          status: thread.status,
          filePath: thread.filePath,
          commentCount: thread.comments.length,
          latestComment: thread.comments.at(-1)?.content ?? null
        })),
      generalThreads: threads.threads
        .filter((thread) => !thread.filePath)
        .map((thread) => ({
          id: thread.id,
          status: thread.status,
          commentCount: thread.comments.length,
          latestComment: thread.comments.at(-1)?.content ?? null
        }))
    }
  };
}

import type {
  CreatedComment,
  GithubCommentRef,
  GithubIssue,
  GithubIssueComment,
  GithubReaction,
} from "./github.adapter.js";
import {
  GithubNotConfiguredError,
  type CreateIssueInput,
  type CreatedIssue,
  type GithubAdapter,
} from "./github.adapter.js";
import { httpFailure, httpRequest } from "../http.js";

const DEFAULT_REPO = "naasanov/greenroom";
const TIMEOUT_MS = 10_000;
const COMMENT_PAGES = 10;
const REACTION_PAGES = 5;
const REACTION_CONCURRENCY = 4;

/** Opens issues through the GitHub REST API with a fine-grained token. */
export class RealGithubAdapter implements GithubAdapter {
  async createIssue(input: CreateIssueInput): Promise<CreatedIssue> {
    const token = process.env.GITHUB_FEEDBACK_TOKEN;
    if (!token) throw new GithubNotConfiguredError();
    const repo = process.env.GITHUB_FEEDBACK_REPO || DEFAULT_REPO;
    const res = await httpRequest(
      `https://api.github.com/repos/${repo}/issues`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "Content-Type": "application/json",
          "User-Agent": "greenroom-feedback",
        },
        body: JSON.stringify({
          title: input.title,
          body: input.body,
          labels: input.labels ?? [],
        }),
      },
      { timeoutMs: TIMEOUT_MS },
    );
    if (!res.ok) {
      throw await httpFailure(
        res,
        300,
        (detail) =>
          `GitHub issue creation failed with ${res.status} repo=${repo}: ${detail}`,
      );
    }
    const data = (await res.json()) as { number: number; html_url: string };
    return { number: data.number, url: data.html_url };
  }

  private config(): { token: string; repo: string } {
    const token = process.env.GITHUB_FEEDBACK_TOKEN;
    if (!token) throw new GithubNotConfiguredError();
    return { token, repo: process.env.GITHUB_FEEDBACK_REPO || DEFAULT_REPO };
  }

  private headers(token: string, json: boolean): Record<string, string> {
    return {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(json ? { "Content-Type": "application/json" } : {}),
      "User-Agent": "greenroom-feedback",
    };
  }

  async getIssue(number: number): Promise<GithubIssue | null> {
    const { token, repo } = this.config();
    const res = await fetch(
      `https://api.github.com/repos/${repo}/issues/${number}`,
      {
        headers: this.headers(token, false),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `GitHub issue read failed with ${res.status} repo=${repo}: ${detail.slice(0, 300)}`,
      );
    }
    const data = (await res.json()) as {
      number: number;
      state: string;
      labels?: (string | { name?: string })[];
      pull_request?: unknown;
    };
    return {
      number: data.number,
      state: data.state,
      isPullRequest: data.pull_request != null,
      labels: (data.labels ?? []).flatMap((l) => {
        const name = typeof l === "string" ? l : l.name;
        return name ? [name] : [];
      }),
    };
  }

  async createIssueComment(
    number: number,
    body: string,
  ): Promise<CreatedComment> {
    const { token, repo } = this.config();
    const res = await fetch(
      `https://api.github.com/repos/${repo}/issues/${number}/comments`,
      {
        method: "POST",
        headers: this.headers(token, true),
        body: JSON.stringify({ body }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `GitHub comment creation failed with ${res.status} repo=${repo}: ${detail.slice(0, 300)}`,
      );
    }
    const data = (await res.json()) as { id: number; html_url: string };
    return { id: data.id, url: data.html_url };
  }

  /** The JSON list at `path`, or an empty list when it does not exist. */
  private async list(path: string): Promise<{ body?: string | null }[]> {
    const { token, repo } = this.config();
    const res = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      headers: this.headers(token, false),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) return [];
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `GitHub list failed with ${res.status} repo=${repo}: ${detail.slice(0, 300)}`,
      );
    }
    return (await res.json()) as { body?: string | null }[];
  }

  // The list endpoint, not search: search indexing lags behind a fresh write.
  async hasIssueWith(label: string, text: string): Promise<boolean> {
    const issues = await this.list(
      `issues?labels=${encodeURIComponent(label)}&state=all&sort=created&direction=desc&per_page=100`,
    );
    return issues.some((i) => i.body?.includes(text));
  }

  async hasCommentWith(
    number: number,
    text: string,
    since: Date,
  ): Promise<boolean> {
    for (let page = 1; page <= COMMENT_PAGES; page++) {
      const comments = await this.list(
        `issues/${number}/comments?since=${since.toISOString()}&per_page=100&page=${page}`,
      );
      if (comments.some((c) => c.body?.includes(text))) return true;
      if (comments.length < 100) break;
    }
    return false;
  }

  // `root` reads `path` from the API root instead of the repo.
  private async getJson<T>(path: string, root = false): Promise<T> {
    const { token, repo } = this.config();
    const base = root ? "" : `repos/${repo}/`;
    const res = await fetch(`https://api.github.com/${base}${path}`, {
      headers: this.headers(token, false),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `GitHub read failed with ${res.status} repo=${repo}: ${detail.slice(0, 300)}`,
      );
    }
    return (await res.json()) as T;
  }

  // The token's own login, read once; a failed read is retried on the next call.
  private login: Promise<string> | null = null;

  appLogin(): Promise<string> {
    this.login ??= this.getJson<{ login: string }>("user", true)
      .then((u) => u.login)
      .catch((e) => {
        this.login = null;
        throw e;
      });
    return this.login;
  }

  async getIssueComment(commentId: number): Promise<GithubCommentRef | null> {
    const { token, repo } = this.config();
    const res = await fetch(
      `https://api.github.com/repos/${repo}/issues/comments/${commentId}`,
      {
        headers: this.headers(token, false),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (res.status === 404) return null;
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `GitHub comment read failed with ${res.status} repo=${repo}: ${detail.slice(0, 300)}`,
      );
    }
    const data = (await res.json()) as {
      id: number;
      body?: string | null;
      user?: { login?: string } | null;
      issue_url?: string;
    };
    const issue = Number(/\/issues\/(\d+)$/.exec(data.issue_url ?? "")?.[1]);
    if (!Number.isInteger(issue)) return null;
    return {
      id: data.id,
      issue,
      body: data.body ?? "",
      author: data.user?.login ?? "",
    };
  }

  // GitHub answers 200 for a reaction that already exists and 201 for a new one.
  async addCommentReaction(commentId: number, content: string): Promise<void> {
    const { token, repo } = this.config();
    const res = await fetch(
      `https://api.github.com/repos/${repo}/issues/comments/${commentId}/reactions`,
      {
        method: "POST",
        headers: this.headers(token, true),
        body: JSON.stringify({ content }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      throw new Error(
        `GitHub reaction creation failed with ${res.status} repo=${repo}: ${detail.slice(0, 300)}`,
      );
    }
  }

  // Scans at most COMMENT_PAGES pages; reaction pages are capped at REACTION_PAGES.
  async listIssueComments(
    number: number,
    wantReactions: (c: { body: string; author: string }) => boolean,
  ): Promise<GithubIssueComment[]> {
    const all: GithubIssueComment[] = [];
    const reacted = new Set<number>();
    for (let page = 1; page <= COMMENT_PAGES; page++) {
      const batch = await this.getJson<
        {
          id: number;
          body?: string | null;
          user?: { login?: string } | null;
          reactions?: { total_count?: number };
        }[]
      >(`issues/${number}/comments?per_page=100&page=${page}`);
      for (const c of batch) {
        all.push({
          id: c.id,
          body: c.body ?? "",
          author: c.user?.login ?? "",
          reactions: [],
        });
        if (c.reactions?.total_count) reacted.add(c.id);
      }
      if (batch.length < 100) break;
    }
    const wanted = all.filter((c) => reacted.has(c.id) && wantReactions(c));
    for (let i = 0; i < wanted.length; i += REACTION_CONCURRENCY) {
      await Promise.all(
        wanted.slice(i, i + REACTION_CONCURRENCY).map(async (c) => {
          c.reactions = await this.reactionsOn(c.id);
        }),
      );
    }
    return all;
  }

  private async reactionsOn(commentId: number): Promise<GithubReaction[]> {
    const out: GithubReaction[] = [];
    for (let page = 1; page <= REACTION_PAGES; page++) {
      const batch = await this.getJson<
        { content: string; user?: { login?: string } | null }[]
      >(`issues/comments/${commentId}/reactions?per_page=100&page=${page}`);
      out.push(
        ...batch.map((r) => ({
          content: r.content,
          login: r.user?.login ?? "",
        })),
      );
      if (batch.length < 100) break;
    }
    return out;
  }
}

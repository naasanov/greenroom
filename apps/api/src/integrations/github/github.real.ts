import type {
  CreatedComment,
  GithubIssue,
  GithubIssueComment,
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

  private async getJson<T>(path: string): Promise<T> {
    const { token, repo } = this.config();
    const res = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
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

  // Reactions are fetched only for comments whose summary counts any.
  async listIssueComments(number: number): Promise<GithubIssueComment[]> {
    const out: GithubIssueComment[] = [];
    for (let page = 1; page <= COMMENT_PAGES; page++) {
      const batch = await this.getJson<
        {
          id: number;
          body?: string | null;
          reactions?: { total_count?: number };
        }[]
      >(`issues/${number}/comments?per_page=100&page=${page}`);
      out.push(
        ...(await Promise.all(
          batch.map(async (c) => ({
            id: c.id,
            body: c.body ?? "",
            reactions: c.reactions?.total_count
              ? (
                  await this.getJson<
                    { content: string; user?: { login?: string } | null }[]
                  >(`issues/comments/${c.id}/reactions?per_page=100`)
                ).map((r) => ({
                  content: r.content,
                  login: r.user?.login ?? "",
                }))
              : [],
          })),
        )),
      );
      if (batch.length < 100) break;
    }
    return out;
  }
}

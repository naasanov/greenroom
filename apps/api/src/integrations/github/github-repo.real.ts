import { GithubNotConfiguredError } from "./github.adapter.js";
import {
  ON_MAIN_CAP,
  buildChangelog,
  type RawCommit,
  type RawMainCommit,
  type RawPr,
  type RawRepoData,
} from "./github-repo.mapping.js";
import type { GithubRepoReader } from "./github-repo.reader.js";
import type { StagingChangelog } from "@greenroom/shared";
import { httpFailure, httpRequest } from "../http.js";

const DEFAULT_REPO = "naasanov/greenroom";
const TIMEOUT_MS = 10_000;
const PROD_WORKFLOW = "deploy-prod.yml";

const QUERY = `
query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, baseRefName: "main", first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number title url headRefOid isCrossRepository
        headRepository { nameWithOwner }
        closingIssuesReferences(first: 20) {
          nodes { number title url body labels(first: 20) { nodes { name } } }
        }
        lastCommit: commits(last: 1) {
          nodes { commit { oid status { context(name: "staging") { state description } } } }
        }
        commits(last: 100) {
          nodes { commit { oid messageHeadline authoredDate parents { totalCount } } }
        }
      }
    }
    ref(qualifiedName: "refs/heads/main") {
      target {
        ... on Commit {
          history(first: 20) {
            nodes {
              oid messageHeadline authoredDate parents { totalCount }
              status { context(name: "staging") { state } }
            }
          }
        }
      }
    }
  }
}`;

interface GqlCommit {
  oid: string;
  messageHeadline: string;
  authoredDate: string;
  parents: { totalCount: number };
  status?: {
    context: { state: string; description?: string | null } | null;
  } | null;
}

interface GqlPr {
  number: number;
  title: string;
  url: string;
  headRefOid: string;
  isCrossRepository: boolean;
  closingIssuesReferences: {
    nodes: {
      number: number;
      title: string;
      url: string;
      body: string | null;
      labels: { nodes: { name: string }[] };
    }[];
  };
  lastCommit: {
    nodes: { commit: { oid: string; status?: GqlCommit["status"] } }[];
  };
  commits: { nodes: { commit: GqlCommit }[] };
}

interface GqlResponse {
  data?: {
    repository: {
      pullRequests: { nodes: GqlPr[] };
      ref: { target: { history?: { nodes: GqlCommit[] } } | null } | null;
    } | null;
  };
  errors?: { message: string }[];
}

interface RestCommit {
  sha: string;
  commit: { message: string; author?: { date?: string } | null };
  parents: unknown[];
}

const firstLine = (s: string): string => s.split("\n", 1)[0].trim();

const toRaw = (c: GqlCommit): RawCommit => ({
  sha: c.oid,
  summary: c.messageHeadline,
  authoredAt: c.authoredDate,
  parentCount: c.parents.totalCount,
});

/** Reads PRs, statuses, and deploy history from GitHub with the feedback token. */
export class RealGithubRepoReader implements GithubRepoReader {
  private token = "";
  private repo = DEFAULT_REPO;

  async fetchStagingChangelog(): Promise<
    Omit<StagingChangelog, "ticketFeedback">
  > {
    const token = process.env.GITHUB_FEEDBACK_TOKEN;
    if (!token) throw new GithubNotConfiguredError();
    this.token = token;
    this.repo = process.env.GITHUB_FEEDBACK_REPO || DEFAULT_REPO;
    const [{ prs, mainHistory }, onMain] = await Promise.all([
      this.readGraphql(),
      this.readOnMain(),
    ]);
    return buildChangelog({ prs, mainHistory, onMain });
  }

  private async request(url: string, init?: RequestInit): Promise<Response> {
    const res = await httpRequest(
      url,
      {
        ...init,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "greenroom-staging",
          ...(init?.headers ?? {}),
        },
      },
      { timeoutMs: TIMEOUT_MS },
    );
    if (!res.ok) {
      throw await httpFailure(
        res,
        300,
        (detail) =>
          `GitHub request failed with ${res.status} repo=${this.repo}: ${detail}`,
      );
    }
    return res;
  }

  private async readGraphql(): Promise<
    Pick<RawRepoData, "prs" | "mainHistory">
  > {
    const [owner, name] = this.repo.split("/");
    const res = await this.request("https://api.github.com/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: QUERY, variables: { owner, name } }),
    });
    const body = (await res.json()) as GqlResponse;
    const repo = body.data?.repository;
    if (!repo) {
      throw new Error(
        `GitHub GraphQL failed repo=${this.repo}: ${(body.errors ?? [])
          .map((e) => e.message)
          .join("; ")
          .slice(0, 300)}`,
      );
    }
    const prs: RawPr[] = repo.pullRequests.nodes.map((p) => {
      const last = p.lastCommit.nodes[0]?.commit;
      // Status only counts when it belongs to the current head commit.
      const status =
        last?.oid === p.headRefOid ? last.status?.context : undefined;
      return {
        number: p.number,
        title: p.title,
        url: p.url,
        headSha: p.headRefOid,
        isCrossRepository: p.isCrossRepository,
        stagingState: status?.state?.toLowerCase() ?? null,
        stagingDescription: status?.description ?? null,
        issues: p.closingIssuesReferences.nodes.map((i) => ({
          number: i.number,
          title: i.title,
          url: i.url,
          body: i.body,
          labels: i.labels.nodes.map((l) => l.name),
        })),
        commits: p.commits.nodes.map((n) => toRaw(n.commit)),
      };
    });
    const history = repo.ref?.target?.history?.nodes ?? [];
    const mainHistory: RawMainCommit[] = history.map((c) => ({
      ...toRaw(c),
      stagingState: c.status?.context?.state?.toLowerCase() ?? null,
    }));
    return { prs, mainHistory };
  }

  private async readOnMain(): Promise<RawCommit[]> {
    const runs = (await (
      await this.request(
        `https://api.github.com/repos/${this.repo}/actions/workflows/${PROD_WORKFLOW}/runs?status=success&per_page=1`,
      )
    ).json()) as { workflow_runs?: { head_sha: string }[] };
    const prodSha = runs.workflow_runs?.[0]?.head_sha;
    if (!prodSha) return [];
    const base = `https://api.github.com/repos/${this.repo}/compare/${prodSha}...main`;
    const first = (await (
      await this.request(`${base}?per_page=100&page=1`)
    ).json()) as { total_commits: number; commits: RestCommit[] };
    // Compare lists oldest first, so the newest commits sit on the last page.
    const lastPage = Math.max(1, Math.ceil(first.total_commits / 100));
    let commits = first.commits;
    if (lastPage > 1) {
      const tail = (await (
        await this.request(`${base}?per_page=100&page=${lastPage}`)
      ).json()) as { commits: RestCommit[] };
      commits = tail.commits;
    }
    return commits
      .map((c): RawCommit => ({
        sha: c.sha,
        summary: firstLine(c.commit.message),
        authoredAt: c.commit.author?.date ?? "",
        parentCount: c.parents.length,
      }))
      .reverse()
      .filter((c) => c.parentCount === 1)
      .slice(0, ON_MAIN_CAP);
  }
}

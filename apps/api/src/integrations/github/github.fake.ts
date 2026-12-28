import type {
  CreateIssueInput,
  CreatedComment,
  CreatedIssue,
  GithubAdapter,
  GithubIssue,
  GithubIssueComment,
  GithubReaction,
} from "./github.adapter.js";

export type FakeIssue = CreateIssueInput & CreatedIssue;

export interface FakeComment {
  issue: number;
  id: number;
  url: string;
  body: string;
  reactions?: GithubReaction[];
}

export class FakeGithubAdapter implements GithubAdapter {
  private issues: FakeIssue[] = [];
  private seeded = new Map<number, GithubIssue>();
  private comments: FakeComment[] = [];

  async getIssue(number: number): Promise<GithubIssue | null> {
    const found = this.seeded.get(number);
    return found ? { ...found, labels: [...found.labels] } : null;
  }

  async createIssueComment(
    number: number,
    body: string,
  ): Promise<CreatedComment> {
    const id = this.comments.length + 1;
    const url = `https://github.test/naasanov/greenroom/issues/${number}#issuecomment-${id}`;
    this.comments.push({ issue: number, id, url, body });
    return { id, url };
  }

  async createIssue(input: CreateIssueInput): Promise<CreatedIssue> {
    const number = this.issues.length + 1;
    const created = {
      number,
      url: `https://github.test/naasanov/greenroom/issues/${number}`,
    };
    this.issues.push({
      ...input,
      labels: [...(input.labels ?? [])],
      ...created,
    });
    return created;
  }

  async hasIssueWith(label: string, text: string): Promise<boolean> {
    return this.issues.some(
      (i) => i.labels?.includes(label) && i.body.includes(text),
    );
  }

  async hasCommentWith(number: number, text: string): Promise<boolean> {
    return this.comments.some(
      (c) => c.issue === number && c.body.includes(text),
    );
  }

  async listIssueComments(number: number): Promise<GithubIssueComment[]> {
    return this.comments
      .filter((c) => c.issue === number)
      .map((c) => ({
        id: c.id,
        body: c.body,
        reactions: (c.reactions ?? []).map((r) => ({ ...r })),
      }));
  }

  // ---- test controls ----

  /** Adds a reaction by `login` to a recorded comment; false if it is unknown. */
  seedReaction(commentId: number, reaction: GithubReaction): boolean {
    const comment = this.comments.find((c) => c.id === commentId);
    if (!comment) return false;
    (comment.reactions ??= []).push({ ...reaction });
    return true;
  }

  createdIssues(): FakeIssue[] {
    return this.issues.map((i) => ({ ...i }));
  }

  /** Makes getIssue return this issue (or PR) for its number. */
  seedIssue(issue: Partial<GithubIssue> & { number: number }): void {
    this.seeded.set(issue.number, {
      labels: [],
      isPullRequest: false,
      state: "open",
      ...issue,
    });
  }

  recordedComments(): FakeComment[] {
    return this.comments.map((c) => ({ ...c }));
  }

  reset(): void {
    this.seeded.clear();
    this.comments = [];
    this.issues = [];
  }
}

import type {
  CreateIssueInput,
  CreatedComment,
  CreatedIssue,
  GithubAdapter,
  GithubCommentRef,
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
  /** Defaults to the app's login. */
  author?: string;
}

export const FAKE_APP_LOGIN = "greenroom-app";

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
    author?: string,
  ): Promise<CreatedComment> {
    const id = this.comments.length + 1;
    const url = `https://github.test/naasanov/greenroom/issues/${number}#issuecomment-${id}`;
    this.comments.push({ issue: number, id, url, body, author });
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

  async appLogin(): Promise<string> {
    return FAKE_APP_LOGIN;
  }

  async getIssueComment(commentId: number): Promise<GithubCommentRef | null> {
    const c = this.comments.find((x) => x.id === commentId);
    if (!c) return null;
    return {
      id: c.id,
      issue: c.issue,
      body: c.body,
      author: c.author ?? FAKE_APP_LOGIN,
    };
  }

  async addCommentReaction(commentId: number, content: string): Promise<void> {
    const comment = this.comments.find((c) => c.id === commentId);
    if (!comment) throw new Error(`Unknown comment ${commentId}`);
    const mine = (r: GithubReaction) =>
      r.content === content && r.login === FAKE_APP_LOGIN;
    if (!comment.reactions?.some(mine)) {
      (comment.reactions ??= []).push({ content, login: FAKE_APP_LOGIN });
    }
  }

  async listIssueComments(
    number: number,
    wantReactions: (c: { body: string; author: string }) => boolean,
  ): Promise<GithubIssueComment[]> {
    return this.comments
      .filter((c) => c.issue === number)
      .map((c) => {
        const author = c.author ?? FAKE_APP_LOGIN;
        const read =
          c.reactions?.length && wantReactions({ body: c.body, author });
        return {
          id: c.id,
          body: c.body,
          author,
          reactions: read ? c.reactions!.map((r) => ({ ...r })) : [],
        };
      });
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

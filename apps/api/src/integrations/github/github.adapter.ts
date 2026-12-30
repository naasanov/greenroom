export const GITHUB = Symbol("GITHUB");

export interface CreateIssueInput {
  title: string;
  body: string;
  labels?: string[];
}

export interface CreatedIssue {
  number: number;
  url: string;
}

export interface GithubIssue {
  number: number;
  labels: string[];
  /** True when the number belongs to a pull request. */
  isPullRequest: boolean;
  state: string;
}

export interface CreatedComment {
  id: number;
  url: string;
}

export interface GithubReaction {
  /** GitHub reaction content, e.g. `eyes`, `rocket`, `+1`. */
  content: string;
  login: string;
}

export interface GithubIssueComment {
  id: number;
  body: string;
  /** Login of the comment's author. */
  author: string;
  reactions: GithubReaction[];
}

export interface GithubCommentRef {
  id: number;
  /** Number of the issue the comment is on. */
  issue: number;
  body: string;
  /** Login of the comment's author. */
  author: string;
}

export interface GithubAdapter {
  createIssue(input: CreateIssueInput): Promise<CreatedIssue>;
  /** The issue or PR with this number, or null when it does not exist. */
  getIssue(number: number): Promise<GithubIssue | null>;
  createIssueComment(number: number, body: string): Promise<CreatedComment>;
  /** Whether a recent issue with this label has `text` in its body. */
  hasIssueWith(label: string, text: string): Promise<boolean>;
  /** Whether a comment on the issue updated since `since` contains `text`. */
  hasCommentWith(number: number, text: string, since: Date): Promise<boolean>;
  /** The login the adapter's token acts as. */
  appLogin(): Promise<string>;
  /** The comment with this id, or null when it does not exist. */
  getIssueComment(commentId: number): Promise<GithubCommentRef | null>;
  /** Adds a reaction by the adapter's login; adding one that exists is a no-op. */
  addCommentReaction(commentId: number, content: string): Promise<void>;
  /**
   * Comments on the issue, oldest first. Reactions are read only for comments that
   * have any and for which `wantReactions` (called in order) returns true.
   */
  listIssueComments(
    number: number,
    wantReactions: (c: { body: string; author: string }) => boolean,
  ): Promise<GithubIssueComment[]>;
}

/** Thrown by the real adapter when no GitHub token is set. */
export class GithubNotConfiguredError extends Error {
  constructor() {
    super("GITHUB_FEEDBACK_TOKEN is not set");
    this.name = "GithubNotConfiguredError";
  }
}

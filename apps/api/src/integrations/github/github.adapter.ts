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

export interface GithubAdapter {
  createIssue(input: CreateIssueInput): Promise<CreatedIssue>;
  /** The issue or PR with this number, or null when it does not exist. */
  getIssue(number: number): Promise<GithubIssue | null>;
  createIssueComment(number: number, body: string): Promise<CreatedComment>;
  /** Whether a recent issue with this label has `text` in its body. */
  hasIssueWith(label: string, text: string): Promise<boolean>;
  /** Whether a comment on the issue updated since `since` contains `text`. */
  hasCommentWith(number: number, text: string, since: Date): Promise<boolean>;
}

/** Thrown by the real adapter when no GitHub token is set. */
export class GithubNotConfiguredError extends Error {
  constructor() {
    super("GITHUB_FEEDBACK_TOKEN is not set");
    this.name = "GithubNotConfiguredError";
  }
}

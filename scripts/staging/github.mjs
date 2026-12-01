// Tiny GitHub client: GraphQL and REST over fetch, token from GH_TOKEN.
const API = process.env.GITHUB_API_URL ?? "https://api.github.com";

async function request(path, init) {
  const token = process.env.GH_TOKEN;
  if (!token) throw new Error("GH_TOKEN is not set");
  const res = await fetch(`${API}${path}`, {
    ...init,
    signal: AbortSignal.timeout(15000),
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "user-agent": "greenroom-staging",
      "content-type": "application/json",
    },
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `GitHub ${init?.method ?? "GET"} ${path} failed: ${res.status} ${text.slice(0, 200)}`,
    );
  }
  return text ? JSON.parse(text) : null;
}

export async function graphql(query, variables = {}) {
  const body = await request("/graphql", {
    method: "POST",
    body: JSON.stringify({ query, variables }),
  });
  if (body.errors?.length) {
    throw new Error(`GraphQL: ${body.errors.map((e) => e.message).join("; ")}`);
  }
  return body.data;
}

export const rest = (method, path, body) =>
  request(path, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

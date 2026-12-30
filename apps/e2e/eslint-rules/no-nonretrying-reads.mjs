const READ_METHODS = new Set([
  "count",
  "evaluateAll",
  "allTextContents",
  "boundingBox",
  "inputValue",
]);
const ALLOW_MARKER = /e2e-snapshot-read:\s*\S/;

function isExpectCallee(callee) {
  if (callee.type === "Identifier") return callee.name === "expect";
  return (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "expect" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "soft"
  );
}

function isExpectPoll(callee) {
  return (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "expect" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "poll"
  );
}

function isFunction(node) {
  return (
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression"
  );
}

// True when the function is the callback of `expect.poll(fn)` or `expect(fn).toPass()`.
function isRetryingCallback(fn) {
  const call = fn.parent;
  if (call?.type !== "CallExpression" || call.arguments[0] !== fn) return false;
  if (isExpectPoll(call.callee)) return true;
  const member = call.parent;
  return (
    isExpectCallee(call.callee) &&
    member?.type === "MemberExpression" &&
    member.object === call &&
    member.property.type === "Identifier" &&
    member.property.name === "toPass"
  );
}

function readName(awaited) {
  if (awaited.type !== "CallExpression") return null;
  const { callee } = awaited;
  if (callee.type === "Identifier") return `${callee.name}()`;
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    READ_METHODS.has(callee.property.name)
  ) {
    return `.${callee.property.name}()`;
  }
  return null;
}

/** @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow asserting a one-shot read that never retries (count, evaluateAll, allTextContents, boundingBox, inputValue, awaited helpers) outside expect.poll or toPass.",
    },
    schema: [],
    messages: {
      nonRetrying:
        "expect(await {{read}}) reads once and never retries. Use expect.poll(() => ...), or a web-first assertion (toHaveCount, toHaveText, toHaveValue). For a deliberate snapshot, add `// e2e-snapshot-read: <reason>` on the same or preceding line.",
    },
  },
  create(context) {
    const { sourceCode } = context;

    function hasAllowComment(...lines) {
      const comments = sourceCode.getAllComments();
      return comments.some(
        (comment) =>
          ALLOW_MARKER.test(comment.value) &&
          lines.some(
            (line) =>
              comment.loc.start.line === line ||
              comment.loc.end.line === line ||
              comment.loc.end.line === line - 1,
          ),
      );
    }

    return {
      CallExpression(node) {
        if (!isExpectCallee(node.callee)) return;
        const arg = node.arguments[0];
        if (arg?.type !== "AwaitExpression") return;
        const read = readName(arg.argument);
        if (!read) return;
        for (let up = node.parent; up; up = up.parent) {
          if (isFunction(up) && isRetryingCallback(up)) return;
        }
        if (hasAllowComment(node.loc.start.line, arg.loc.start.line)) return;
        context.report({ node: arg, messageId: "nonRetrying", data: { read } });
      },
    };
  },
};

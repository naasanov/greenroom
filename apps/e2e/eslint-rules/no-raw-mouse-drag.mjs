const ALLOW_MARKER = /e2e-raw-mouse:\s*\S/;

function isMouse(node) {
  if (node.type === "Identifier") return node.name === "mouse";
  return (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier" &&
    node.property.name === "mouse"
  );
}

/** @type {import("eslint").Rule.RuleModule} */
export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow hand-written mouse.down() / mouse.up() drags; use dragTo, which keeps the drop point out of auto-scroll bands.",
    },
    schema: [],
    messages: {
      rawMouse:
        "Hand-written mouse.{{method}}(). Drag onto a target with dragTo() from src/drag.js. For another gesture (swipe, resize, long press), add `// e2e-raw-mouse: <reason>` on the same or preceding line.",
    },
  },
  create(context) {
    const { sourceCode } = context;

    // A comment trailing other code excuses only its own line.
    function allows(comment, line) {
      if (!ALLOW_MARKER.test(comment.value)) return false;
      if (comment.loc.start.line === line) return true;
      if (comment.loc.end.line !== line - 1) return false;
      const before = sourceCode.getTokenBefore(comment);
      return before?.loc.end.line !== comment.loc.start.line;
    }

    return {
      CallExpression(node) {
        const { callee } = node;
        if (callee.type !== "MemberExpression" || callee.computed) return;
        const method = callee.property.name;
        if (method !== "down" && method !== "up") return;
        if (!isMouse(callee.object)) return;
        const { line } = node.loc.start;
        if (sourceCode.getAllComments().some((c) => allows(c, line))) return;
        context.report({ node, messageId: "rawMouse", data: { method } });
      },
    };
  },
};

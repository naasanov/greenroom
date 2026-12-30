import { describe, it } from "node:test";
import { RuleTester } from "eslint";
import rule from "./no-nonretrying-reads.mjs";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: "module" },
});

const wrap = (body) => `test("x", async () => {\n${body}\n});`;
const invalid = (body, read) => ({
  code: wrap(body),
  errors: [{ messageId: "nonRetrying", data: { read } }],
});

tester.run("no-nonretrying-reads", rule, {
  valid: [
    "expect(await page.title()).toBe('x')",
    "expect(locator).toHaveCount(2)",
    "expect(await response.json()).toEqual({})",
    "expect(count).toBe(2)",
    "expect(await a.b.helper()).toBe(1)",
    "expect(await locator.count)",
    "expect(await list.evaluate((el) => el.id)).toBe('a')",
    "await expect.poll(() => rows.count()).toBe(2)",
    "await expect.poll(async () => await rows.count()).toBe(2)",
    "await expect.poll(() => titles()).toEqual(['a'])",
    wrap(
      "await expect.poll(async () => {\n expect(await rows.count()).toBe(2);\n return 1;\n}).toBe(1);",
    ),
    wrap(
      "await expect(async () => {\n expect(await rows.count()).toBe(2);\n}).toPass();",
    ),
    wrap(
      "await expect(async () => {\n expect(await rows.count()).toBe(2);\n}).toPass({ timeout: 5000 });",
    ),
    wrap(
      "// e2e-snapshot-read: counted once after the wait\nexpect(await rows.count()).toBe(2);",
    ),
    wrap(
      "expect(await rows.count()).toBe(2); // e2e-snapshot-read: counted once after the wait",
    ),
    wrap(
      "// e2e-snapshot-read: helper settles first\nexpect(await settledBox(el)).toEqual(before);",
    ),
    wrap(
      "// e2e-snapshot-read: wrapped call\nexpect(\n await rows.count(),\n).toBe(2);",
    ),
  ],
  invalid: [
    invalid("expect(await rows.count()).toBe(2);", ".count()"),
    invalid(
      "expect(await rows.evaluateAll((e) => e.length)).toBe(2);",
      ".evaluateAll()",
    ),
    invalid(
      "expect(await rows.allTextContents()).toEqual(['a']);",
      ".allTextContents()",
    ),
    invalid(
      "expect(await box.boundingBox()).not.toBeNull();",
      ".boundingBox()",
    ),
    invalid("expect(await input.inputValue()).toBe('a');", ".inputValue()"),
    invalid("expect(await titles(page)).toEqual(['a']);", "titles()"),
    invalid("expect.soft(await rows.count()).toBe(2);", ".count()"),
    invalid(
      "// not the marker\nexpect(await rows.count()).toBe(2);",
      ".count()",
    ),
    invalid(
      "// e2e-snapshot-read:\nexpect(await rows.count()).toBe(2);",
      ".count()",
    ),
    invalid(
      "// e2e-snapshot-read: too far above\n\nexpect(await rows.count()).toBe(2);",
      ".count()",
    ),
    invalid(
      "await expect(async () => {\n await rows.count();\n}).toPass();\nexpect(await rows.count()).toBe(2);",
      ".count()",
    ),
    invalid(
      "await expect(rows).toHaveCount(1);\nawait expect(async () => {}).toPass();\nexpect(await rows.count()).toBe(2);",
      ".count()",
    ),
    invalid(
      "await expect.poll(() => rows.count()).toBe(1);\nexpect(await rows.count()).toBe(2);",
      ".count()",
    ),
    {
      code: wrap(
        "expect(await a.count()).toBe(1);\nexpect(await b.inputValue()).toBe('x');",
      ),
      errors: [{ messageId: "nonRetrying" }, { messageId: "nonRetrying" }],
    },
  ],
});

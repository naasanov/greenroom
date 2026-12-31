import { describe, it } from "node:test";
import { RuleTester } from "eslint";
import rule from "./no-raw-mouse-drag.mjs";

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: "module" },
});

const wrap = (body) => `test("x", async () => {\n${body}\n});`;
const invalid = (body, ...methods) => ({
  code: wrap(body),
  errors: methods.map((method) => ({
    messageId: "rawMouse",
    data: { method },
  })),
});

tester.run("no-raw-mouse-drag", rule, {
  valid: [
    "await page.mouse.move(1, 2)",
    "await page.mouse.click(1, 2)",
    "await page.keyboard.down('Shift')",
    "await page.keyboard.up('Shift')",
    "await dragTo(page, a, b)",
    wrap("// e2e-raw-mouse: swipe\nawait page.mouse.down();"),
    wrap("await page.mouse.up(); // e2e-raw-mouse: ends a resize"),
  ],
  invalid: [
    invalid("await page.mouse.down();\nawait page.mouse.up();", "down", "up"),
    invalid("await other.mouse.down();", "down"),
    invalid("await mouse.up();", "up"),
    invalid("// not the marker\nawait page.mouse.down();", "down"),
    invalid("// e2e-raw-mouse:\nawait page.mouse.down();", "down"),
    invalid("// e2e-raw-mouse: too far\n\nawait page.mouse.down();", "down"),
    invalid(
      "await page.mouse.down(); // e2e-raw-mouse: swipe\nawait page.mouse.up();",
      "up",
    ),
  ],
});

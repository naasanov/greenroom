import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  claimEscape,
  handlesEscape,
  ignoreInsideLayers,
  isInsideLayer,
} from "./overlay-layers";

// A node whose closest() answers true when the selector list names a marker.
class FakeElement extends EventTarget {
  constructor(private markers: string[] = []) {
    super();
  }
  closest(selector: string) {
    return this.markers.some((m) => selector.includes(m)) ? this : null;
  }
}
const g = globalThis as unknown as Record<string, unknown>;
g.Element = FakeElement;
const fake = (...markers: string[]) => new FakeElement(markers);
const key = (target: unknown, init: Partial<KeyboardEvent> = {}) =>
  ({ key: "Escape", isComposing: false, target, ...init }) as KeyboardEvent;
const withDoc = (present: string[]) => {
  g.document = {
    querySelector: (s: string) => (present.includes(s) ? {} : null),
    querySelectorAll: () => [],
  };
};
afterEach(() => delete g.document);

test("a drawer counts menus, dialogs and the feedback window as inside", () => {
  const kinds = ["menu", "dialog", "feedback"] as const;
  assert.ok(isInsideLayer(fake('[role="listbox"]'), kinds));
  assert.ok(isInsideLayer(fake("data-radix-popper-content-wrapper"), kinds));
  assert.ok(isInsideLayer(fake('[role="alertdialog"]'), kinds));
  assert.ok(isInsideLayer(fake("[data-feedback-window]"), kinds));
  assert.ok(!isInsideLayer(fake("nothing"), kinds));
  assert.ok(!isInsideLayer(null, kinds));
});

test("header opener buttons count as inside a sibling layer", () => {
  const kinds = ["menu", "dialog", "feedback", "opener"] as const;
  assert.ok(isInsideLayer(fake("[data-layer-opener]"), kinds));
});

test("a toast counts as inside only when its kind is listed", () => {
  assert.ok(isInsideLayer(fake("[data-toast]"), ["toast"]));
  assert.ok(!isInsideLayer(fake("[data-toast]"), ["menu", "dialog"]));
});

test("dialogs and menus treat only the feedback window as inside", () => {
  const calls: string[] = [];
  const wrapped = ignoreInsideLayers<Event>(() => calls.push("handler"));
  const hit = { target: fake('[role="menu"]'), preventDefault() {} };
  wrapped(hit as unknown as Event);
  assert.deepEqual(calls, ["handler"]);
  let prevented = false;
  wrapped({
    target: fake("[data-feedback-window]"),
    preventDefault: () => (prevented = true),
  } as unknown as Event);
  assert.ok(prevented);
  assert.deepEqual(calls, ["handler"]);
});

test("a right sheet yields Escape only while a viewer exists", () => {
  withDoc([]);
  assert.ok(handlesEscape("right-sheet", key(fake())));
  assert.ok(!handlesEscape("right-sheet", key(fake(), { key: "a" })));
  withDoc(["[data-viewer]"]);
  assert.ok(!handlesEscape("right-sheet", key(fake())));
});

test("the feedback window takes Escape only from inside, outside composition", () => {
  assert.ok(
    handlesEscape("feedback-window", key(fake("[data-feedback-window]"))),
  );
  assert.ok(!handlesEscape("feedback-window", key(fake())));
  assert.ok(
    !handlesEscape(
      "feedback-window",
      key(fake("[data-feedback-window]"), { isComposing: true }),
    ),
  );
});

test("a viewer yields to owning fields, listboxes and the feedback window", () => {
  withDoc([]);
  const root = fake() as unknown as Element;
  assert.ok(!handlesEscape("viewer", key(fake()), null));
  assert.ok(!handlesEscape("viewer", key(fake("data-owns-escape")), root));
  assert.ok(!handlesEscape("viewer", key(fake('[role="listbox"]')), root));
  assert.ok(
    !handlesEscape("viewer", key(fake("[data-feedback-window]")), root),
  );
});

test("claimEscape stops only Escape", () => {
  let stopped = 0;
  const stop = () => stopped++;
  assert.ok(!claimEscape({ key: "Enter", stopPropagation: stop }));
  assert.equal(stopped, 0);
  assert.ok(claimEscape({ key: "Escape", stopPropagation: stop }));
  assert.equal(stopped, 1);
});

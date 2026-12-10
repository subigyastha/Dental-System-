import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

test("duration stepper shows the length, has no text box, and disables at the limits", async () => {
  const previousReact = (globalThis as { React?: typeof import("react") }).React;
  (globalThis as { React?: typeof import("react") }).React = await import("react");
  try {
    const { DurationStepper } = await import("./duration-stepper");
    const at = (value: number) => renderToStaticMarkup(createElement(DurationStepper, { value, onChange: () => undefined }));
    const middle = at(45);
    assert.match(middle, /45 min/); assert.doesNotMatch(middle, /<input/);
    assert.doesNotMatch(middle, /disabled=""/);
    assert.match(at(15), /aria-label="15 minutes less" disabled=""/);
    assert.match(at(1440), /aria-label="15 minutes more" disabled=""/);
  } finally {
    (globalThis as { React?: typeof import("react") }).React = previousReact;
  }
});

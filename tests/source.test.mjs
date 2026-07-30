import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("ships the ShadowLine local-first application without bundled study media", async () => {
  const [page, layout] = await Promise.all([
    readFile(new URL("../app/page.tsx", import.meta.url), "utf8"),
    readFile(new URL("../app/layout.tsx", import.meta.url), "utf8"),
  ]);
  assert.match(page, /ShadowLine/);
  assert.match(page, /indexedDB/);
  assert.doesNotMatch(page, /teddy-bears|British Broadcasting Corporation|BBC/);
  assert.match(layout, /ShadowLine/);
});

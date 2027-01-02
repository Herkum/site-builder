import test from "node:test";
import assert from "node:assert/strict";
import { createAutosave, guardNavigation } from "../../team-manager/web-builder/frontend/builder/autosave.js";

function setup() {
  const latest = { current: { site: {}, pages: ["a", "b"].map((page_id) => ({ page_id, title: page_id, updated_at: 1 })) } };
  const api = {
    updatePage: async () => ({ updated_at: 2 }),
    getSite: async () => ({ pages: [{ page_id: "b", title: "remote" }] }),
  };
  const saves = [];
  const queue = createAutosave(api, "club", latest, (...args) => saves.push(args), () => {});
  return { api, queue, saves, latest };
}

const clash = { status: 409, data: { conflict: true } };
const deleted = { status: 404, data: { deleted: true } };

test("two conflicts survive repeated flushes and can be resolved independently", async () => {
  const { api, queue, saves } = setup();
  api.updatePage = (_, _id, fields) => ("base_updated_at" in fields ? Promise.reject(clash) : Promise.resolve({ updated_at: 3 }));
  for (const pageId of ["a", "b"]) queue.markDirty({ pageId });
  await queue.flush();
  assert.ok(await queue.flush());
  assert.equal(queue.status().conflict.id, "a");
  assert.ok(queue.pending());
  await queue.flush("mine", queue.status().conflict);
  assert.equal(queue.status().conflict.id, "b");
  assert.equal(await queue.flush("theirs", queue.status().conflict), "");
  assert.deepEqual(saves.map(([kind, id]) => [kind, id]), [["page", "a"], ["reloadPage", "b"]]);
  assert.equal(queue.pending(), false);
});

test("failed unrelated save blocks reload and remains retryable", async () => {
  const { api, queue, saves } = setup();
  const success = api.updatePage;
  api.updatePage = () => Promise.reject(clash);
  queue.markDirty({ pageId: "a" });
  await queue.flush();
  api.updatePage = () => Promise.reject(new Error("offline"));
  queue.markDirty({ pageId: "b" });
  assert.equal(await queue.flush("theirs", queue.status().conflict), "offline");
  assert.equal(saves.length, 0);
  assert.equal(queue.status().conflict.id, "a");
  api.updatePage = success;
  await queue.flush("theirs", queue.status().conflict);
  assert.deepEqual(saves.map(([kind]) => kind), ["page", "reloadPage"]);
});

for (const fields of [{ child: true, link: "https://example.com" }, { divider: true }]) {
  test(`recreation preserves ${JSON.stringify(fields)} and tracks new edits`, async () => {
    const { api, queue, latest, saves } = setup();
    Object.assign(latest.current.pages[0], fields);
    api.updatePage = () => Promise.reject(deleted);
    queue.markDirty({ pageId: "a" });
    await queue.flush();
    let payload;
    api.createPage = (_, body) => {
      payload = body;
      queue.markDirty({ pageId: "a" });
      queue.markDirty({ pageId: "b" });
      return Promise.resolve({ ...body, page_id: "new", updated_at: 3 });
    };
    await queue.flush("mine", queue.status().conflict);
    for (const [key, value] of Object.entries(fields)) assert.equal(payload[key], value);
    assert.equal(queue.status().state, "unsaved");
    assert.equal(saves[0][3], true);
    latest.current.pages[0] = { ...saves[0][2], title: "edited" };
    api.updatePage = async () => ({ updated_at: 4 });
    await queue.flush();
    assert.deepEqual(saves.slice(1).map(([, id]) => id), ["b", "new"]);
    assert.equal(queue.status().state, "saved");
  });
}

test("an edit during a remote fetch prevents replacement", async () => {
  const { api, queue, saves } = setup();
  api.updateSite = () => Promise.reject(clash);
  queue.markDirty({ site: true });
  await queue.flush();
  api.getSite = () => {
    queue.markDirty({ site: true });
    return Promise.resolve({ site: {} });
  };
  await queue.flush("theirs", queue.status().conflict);
  assert.equal(queue.status().state, "conflict");
  assert.equal(saves.length, 0);
});

test("navigation waits for saving and stays in the editor after failure", async () => {
  const { queue, api } = setup();
  const event = { oldURL: "https://example.test/#/edit", newURL: "https://example.test/#/", stopImmediatePropagation() {} };
  const location = { href: event.newURL, replace(url) { this.href = url; } };
  const browser = { location, history: { replaceState(_state, _title, url) { location.href = url; } } };
  queue.markDirty({ pageId: "a" });
  const success = api.updatePage;
  api.updatePage = () => Promise.reject(new Error("offline"));
  await guardNavigation(event, browser, queue);
  assert.equal(location.href, event.oldURL);
  assert.equal(queue.status().error, "offline");
  api.updatePage = success;
  const next = guardNavigation(event, browser, queue);
  assert.equal(location.href, event.oldURL);
  await next;
  assert.equal(location.href, event.newURL);
  assert.equal(queue.version("a"), 2);
});

test("unresolved conflicts block navigation even with no dirty pages", async () => {
  const { queue, api } = setup();
  api.updatePage = () => Promise.reject(clash);
  queue.markDirty({ pageId: "a" });
  await queue.flush();
  let stopped = false;
  const event = { oldURL: "#/edit", newURL: "#/", stopImmediatePropagation() { stopped = true; } };
  const browser = { history: { replaceState() {} }, location: { href: event.oldURL, replace: assert.fail } };
  await guardNavigation(event, browser, queue);
  assert.ok(stopped);
  assert.equal(queue.status().state, "conflict");
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = new URL("../frontend/boxing.html", import.meta.url);
const html = readFileSync(page, "utf8");

test("boxing entry and all its static dependencies use one cache revision", () => {
  const {imports} = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]);
  const seen = new Set();
  function visit(path) {
    if (seen.has(path)) return;
    seen.add(path);
    assert.ok(imports[path], "Missing import map entry for " + path);
    const file = new URL(path, page);
    assert.equal(new URL(imports[path], page).pathname, file.pathname);
    const source = readFileSync(file, "utf8");
    for (const [, specifier] of source.matchAll(/^(?:import|export).* from "(.+?)"/gm)) {
      const url = new URL(specifier, file);
      visit("./" + url.pathname.slice(new URL(".", page).pathname.length));
    }
  }
  visit("./boxing/main.js");
  const revisions = new Set([...seen].map(p => new URL(imports[p], page).searchParams.get("v")));
  assert.equal(revisions.size, 1);
  assert.ok(!revisions.has(null));
});

test("menu still starts with a failed optional head and a transient ring decode error", async t => {
  const noop = () => {};
  const draws = [], attempts = [], faces = [];
  const ctx = new Proxy({drawImage(image, x, y, width) {
    draws.push(image.src);
    if (width === 212) faces.push(image);
  }}, {
    get: (obj, key) => obj[key] ?? noop
  });
  const element = () => ({
    style: {}, classList: {add: noop, remove: noop, toggle: noop}, append: noop,
    getContext: () => ctx, showModal() { this.open = true; }
  });
  const nodes = new Map([...html.matchAll(/id="([^"]+)"/g)].map(([, id]) => [id, element()]));
  const document = {
    createElement: element, getElementById: id => nodes.get(id), addEventListener: noop,
    querySelector: element, querySelectorAll: selector => selector === "meter"
      ? Array.from(html.matchAll(/<meter /g), element) : []
  };
  class Image {
    async decode() {
      attempts.push(this.src.pathname);
      if (this.src.pathname.endsWith("NOVA.svg") ||
          (this.src.pathname.endsWith("ring.png") && !this.src.search)) {
        throw new Error("simulated decode failure");
      }
    }
  }
  t.mock.method(console, "warn", noop);
  let frame;
  Object.assign(globalThis, {
    Image, document, Path2D: class {}, window: {addEventListener: noop},
    requestAnimationFrame: fn => { frame = fn; }, Arcade: {player: () => ({name:"測試玩家"})},
    AudioContext: class { resume() {} }
  });
  const {startMatch} = await import("../frontend/boxing/main.js");
  const {myFace} = await import("../frontend/boxing/editor.js");
  assert.equal(attempts.filter(path => path.endsWith("NOVA.svg")).length, 2);
  assert.ok(draws.some(url => url?.pathname.endsWith("ring.png")));
  assert.equal(nodes.get("nickname").textContent, "測試玩家");
  for (const id of ["start", "host", "join", "edit", "motion", "sound"]) {
    assert.equal(typeof nodes.get(id).onclick, "function", id);
  }
  nodes.get("motion").onclick();
  assert.equal(nodes.get("setup").open, true);
  // The scene is painted after the HUD. Only the menu previews our own face.
  assert.equal(faces.at(-1), myFace);
  nodes.get("sound").onclick();
  startMatch();
  frame(performance.now());
  assert.notEqual(faces.at(-1), myFace);
  nodes.get("back").onclick();
  frame(performance.now());
  assert.equal(faces.at(-1), myFace);
});

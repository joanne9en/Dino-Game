import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../frontend/js/dino/js/game.js", import.meta.url), "utf8");
function race(n = 2) {
  const noop = () => {};
  const ctx = vm.createContext({
    Path2D: class { rect() {} },
    document: {
      getElementById: () => ({ getContext: () => ({save: noop, restore: noop, translate: noop, scale: noop, fill: noop, stroke: noop, fillRect: noop}) }),
      querySelectorAll: () => [0,1,2].map(() => ({add: noop, selectedIndex: 0})),
    },
    window: {}, Option: class {}, performance, addEventListener: noop,
    requestAnimationFrame: noop, matchMedia: () => ({ matches: true }),
    onkeydown: null, onkeyup: null, onblur: null,
  });
  vm.runInContext(source, ctx);
  const run = code => vm.runInContext(code, ctx);
  run("rand = seeded(112); start(" + n + "); const [a,b] = players; const advance = n => {for(let i=0;i<n;i++)step(.01)};");
  return run;
}

test("first flyer enters at 5 seconds, including a new round", () => {
  const run = race();
  for (let i = 0; i < 2; i++) {
    run("start(2); players[0].until.star=10; advance(499)");
    assert.equal(run("items.some(item => item.type === 2)"), false);
    run("step(.01)");
    assert.equal(run("items.some(item => item.type === 2 && item.x < 1200)"), true);
  }
});

test("a shield covers an entire obstacle, but not a second one", () => {
  const run = race();
  run("advance(140)");
  assert.equal(run("a.shield"), true);
  run("advance(110)");
  assert.equal(run("a.alive && !a.shield"), true);
  run("b.until.star=10; advance(240)");
  assert.equal(run("a.alive"), false);
  assert.equal(run("b.alive"), true);
});

test("magnet and double points stack without doubling physical coins", () => {
  const run = race();
  run('collect(a,0,"magnet"); collect(a,0,"double"); advance(175)');
  assert.equal(run("a.coins > 0 && a.coins === a.bonus && b.coins === 0"), true);
  assert.equal(run("score(a) - score(b) === a.coins * 20"), true);
  run("t=5");
  assert.equal(run('active(a,"double") || active(a,"magnet")'), false);
});

test("ice slows only the collector, fog affects the rival, solo excludes fog", () => {
  const run = race();
  run('collect(a,0,"ice"); collect(a,0,"fog"); advance(100)');
  assert.equal(run('active(b,"fog") && !active(a,"fog") && a.delay > 0 && !b.delay'), true);
  run("advance(210)");
  assert.equal(run('active(b,"fog") || active(a,"ice")'), false);
  assert.equal(race(1)('Array.from({length:100}, nextPower).includes("fog")'), false);
});

test("all pickup icons render on the track and status bar", () => {
  const run = race();
  run("for (const key of Object.keys(powers)) { badge(key, 0, 0, 1); badge(key, 0, 0, 0.55); }");
});

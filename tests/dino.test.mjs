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
      createElement: () => ({append: noop}),
      getElementById: () => ({replaceChildren: noop, append: noop, getContext: () => ({save: noop, restore: noop, translate: noop, scale: noop, fill: noop, stroke: noop, fillRect: noop}) }),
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
  run('collect(a,0,"shield"); b.until.star=10; advance(140)');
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

test("random lane drops start at 5s, repeat at 5-10s and do not change the course RNG", () => {
  const run = race();
  run("const expected = seeded(112); expected(); Math.random = seeded(789); a.until.star = b.until.star = 200; advance(499)");
  assert.equal(run("!a.drop && !b.drop"), true);
  run("advance(1)");
  assert.equal(run("rand() === expected()"), true);
  assert.equal(run("a.drop && b.drop && a.nextDrop !== b.nextDrop"), true);
  for (let i = 0; i < 8; i++) {
    run("globalThis.lastDrop = a.nextDrop; while(t + 1e-9 < lastDrop) step(.01)");
    assert.equal(run("a.drop !== null && a.nextDrop-lastDrop >= 5 && a.nextDrop-lastDrop <= 10"), true);
  }
});

test("revival costs 52, protects for 2s and cannot be bought twice", () => {
  const run = race();
  run("a.coins=104; b.until.star=20; advance(220)");
  assert.equal(run("!a.alive && a.offer > t"), true);
  run("const before = score(a); advance(50); revive(0)");
  assert.equal(run('a.alive && a.coins===52 && score(a)===before && active(a,"star")'), true);
  run("advance(210); a.drop=null; a.nextDrop=100; advance(250); revive(0)");
  assert.equal(run('!a.alive && !a.offer && !active(a,"star")'), true);
});

test("51 coins cannot revive, 52 can, and an unused offer expires", () => {
  const run = race();
  run("a.coins=51; b.coins=52; advance(220); revive(0)");
  assert.equal(run("!a.alive && !a.offer && b.offer>t && state==='play'"), true);
  run("t=b.offer; step(.01); revive(1)");
  assert.equal(run("!b.alive && b.coins===52 && !b.offer && state==='over'"), true);
});

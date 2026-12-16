const $ = id => document.getElementById(id);
const table = document.querySelector("table");
const modes = {boxing:"拳擊線上", solo:"恐龍單人", online:"恐龍線上"};
const outcome = {win:"勝", loss:"敗", draw:"平"};
const seconds = t => (t / 10).toFixed(1) + " 秒";
const rate = (a, b) => b ? +(100 * a / b).toFixed(1) + "%" : "—";
const date = new Intl.DateTimeFormat("zh-TW", {dateStyle:"short", timeStyle:"short", hour12:false});
let mode = "boxing", by = "time", offset = 0, request = 0;

// Keep standings usable while the shared boxing sprites load, or if an asset fails.
const portraits = import("../boxing/portrait.js").catch(() => null);
function playerLabel(name, avatar) {
  const label = document.createElement("span");
  label.className = "player-label";
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  label.append(canvas, name);
  portraits.then(art => {
    if (!art || !canvas.isConnected) return;
    const face = art.createFace();
    if (avatar) art.restoreFace(face, avatar.rgba);
    else art.expression(face);
    art.portrait(canvas, face, avatar?.character ?? "KAI");
  });
  return label;
}

function renderTable(columns, rows, personal) {
  const header = table.createTHead().insertRow();
  for (const [label] of columns) {
    const th = document.createElement("th");
    th.scope = "col";
    th.textContent = label;
    header.append(th);
  }
  const body = table.createTBody();
  rows.forEach((row, i) => {
    const tr = body.insertRow();
    if (row.mine) tr.className = "mine";
    for (const [, value] of columns) tr.insertCell().append(value(row, i));
    if (!personal) tr.cells[0].className = "rank";
  });
}

function leaderboard(rows) {
  const columns = [["名次", (_, i) => i+1], ["玩家", r => playerLabel(r.name + (r.mine ? "（我）" : ""), r.avatar)]];
  if (mode === "boxing") {
    columns.push(["勝／敗／平", r => [r.wins,r.losses,r.draws].join(" / ")],
      ["勝率", r => rate(r.wins, r.games)], ["命中率", r => rate(r.landed, r.thrown)],
      ["積分", r => r.points]);
  } else {
    const survival = ["存活", r => seconds(r.ticks)], score = ["分數", r => r.score];
    columns.push(["累計金幣", r => r.coins], ["加倍獎勵", r => "+" + r.bonus],
      ...(by === "time" ? [score, survival] : [survival, score]));
  }
  renderTable(columns, rows, false);
}

function historyView({rows, summary: s}) {
  const stats = [["總場次", s.games]];
  if (mode !== "solo") stats.push(["勝／敗／平", [s.wins,s.losses,s.draws].join(" / ")], ["勝率", rate(s.wins,s.games)]);
  if (mode === "boxing") stats.push(["累計積分", s.points], ["命中率", rate(s.landed,s.thrown)], ["格擋", s.blocks]);
  else stats.push(["最長生存", seconds(s.best_ticks)], ["最高分", s.best_score]);
  for (const [label, value] of stats) {
    const item = document.createElement("div");
    const number = document.createElement("strong");
    number.textContent = value;
    item.append(number, label);
    $("summary").append(item);
  }
  const columns = [["日期", r => date.format(r.played)]];
  if (mode !== "solo") columns.push(["對手", r => playerLabel(r.rival, r.avatar)], ["結果", r => outcome[r.outcome]]);
  if (mode === "boxing") {
    columns.push(["時間", r => seconds(r.ticks)], ["HP（我／對手）", r => r.hp + " / " + r.rival_hp],
      ["命中／出拳", r => r.landed + " / " + r.thrown], ["格擋", r => r.blocks],
      ["積分", r => ({win:"+3",draw:"+1",loss:"+0"})[r.outcome]]);
  } else {
    columns.push(["存活", r => seconds(r.ticks)], ["金幣＋獎勵", r => r.coins + " + " + r.bonus],
      ["復活", r => r.revived ? "是" : "否"]);
    if (mode === "online") columns.push(["對手存活／金幣", r => seconds(r.rival_ticks) + " / " + r.rival_coins]);
    columns.push(["分數", r => r.score]);
  }
  renderTable(columns, rows, true);
  $("pages").hidden = offset === 0 && rows.length >= s.games;
  $("range").textContent = (offset+1) + "–" + (offset+rows.length) + " / " + s.games;
  $("prev").disabled = offset === 0;
  $("next").disabled = offset + rows.length >= s.games;
}

async function load(start = 0) {
  const id = ++request;
  const personal = location.hash === "#me", boxing = mode === "boxing";
  const {name} = Arcade.player();
  offset = start;
  if (!name) $("player").textContent = "設定暱稱";
  else if (!$("player").querySelector("canvas")) $("player").textContent = name;
  $("me").setAttribute("aria-current", personal ? "page" : "false");
  $("board").setAttribute("aria-current", personal ? "false" : "page");
  document.querySelector("main").classList.toggle("runner", !boxing);
  $("play").href = boxing ? "/boxing.html" : "/js/dino/index.html";
  $("play").textContent = boxing ? "前往像素拳擊 →" : "前往恐龍跑酷 →";
  const title = modes[mode] + " · " + (personal ? "我的戰績" : boxing ? "積分榜" : by === "time" ? "最長生存榜" : "最高分榜");
  document.querySelector("h1").textContent = title;
  document.title = title + " · Pi-Motion Arcade";
  $("sort").hidden = personal || boxing;
  for (const b of document.querySelectorAll("[data-mode], [data-by]")) {
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode || b.dataset.by === by));
  }
  $("rule").textContent = (personal ? "依結束時間排列。" : "前 50 名。") + (boxing
    ? "勝 3 分、平 1 分、敗 0 分。中途斷線不計分。"
    : (personal ? "" : "每人取最佳一局。") + (mode === "online" ? "對戰先比存活時間，再比金幣。" : "") +
      "每 0.1 秒得 1 分，每枚金幣與加倍獎勵各得 10 分。");
  table.replaceChildren();
  $("summary").replaceChildren();
  $("pages").hidden = true;
  if (personal && !name) {
    $("notice").textContent = "點選右上角「設定暱稱」，開始累積戰績。";
    return;
  }
  $("notice").textContent = "讀取中…";
  try {
    const data = await Arcade.api(personal ? "me?mode=" + mode + "&offset=" + start
      : "leaderboard?mode=" + mode + "&by=" + by);
    if (id !== request) return;
    const self = personal ? data : data.find(row => row.mine);
    if (self) $("player").replaceChildren(playerLabel(self.name, self.avatar));
    else if (name) {
      Arcade.api("me/boxer").then(avatar => {
        if (id === request) $("player").replaceChildren(playerLabel(name, avatar));
      }).catch(() => {
        if (id === request) $("player").textContent = name;
      });
    }
    if (!(personal ? data.rows : data).length) {
      $("notice").textContent = personal ? "你還沒有完成這個模式的比賽。" : "尚無紀錄，來挑戰第一名！";
      return;
    }
    $("notice").textContent = "";
    if (personal) historyView(data);
    else leaderboard(data);
  } catch (e) {
    if (id === request) $("notice").textContent = e.message;
  }
}
for (const b of document.querySelectorAll("[data-mode]")) b.onclick = () => { mode = b.dataset.mode; load(); };
for (const b of document.querySelectorAll("[data-by]")) b.onclick = () => { by = b.dataset.by; load(); };
$("prev").onclick = () => load(Math.max(0, offset-20));
$("next").onclick = () => load(offset+20);
window.addEventListener("hashchange", () => load());
window.addEventListener("pageshow", () => load());

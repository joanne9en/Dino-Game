const edit = document.querySelector("#edit");
const dialog = document.querySelector("dialog");
const form = dialog.querySelector("form");
const input = form.querySelector("input");
const error = form.querySelector("[role=status]");
const guest = document.querySelector("#guest");
let destination;

function refresh() {
  const {name} = Arcade.player();
  edit.textContent = name ? name + "　✎" : "＋ 設定暱稱";
}

function show(next) {
  destination = next;
  input.value = Arcade.player().name || "";
  error.textContent = "";
  guest.textContent = next ? "訪客遊玩，不記錄" : "取消";
  dialog.showModal();
  input.select();
}

edit.onclick = () => show();
for (const link of document.querySelectorAll(".game")) {
  link.onclick = event => {
    if (Arcade.player().token || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    show(link.href);
  };
}

guest.onclick = () => {
  dialog.close();
  if (destination) location.assign(destination);
};
form.onsubmit = async event => {
  event.preventDefault();
  const name = input.value.trim();
  if (!name) return error.textContent = "請輸入暱稱";
  const submit = form.querySelector("[type=submit]");
  submit.disabled = guest.disabled = true;
  dialog.oncancel = e => e.preventDefault();
  try {
    await Arcade.register(name);
    refresh();
    dialog.close();
    if (destination) location.assign(destination);
  } catch (e) {
    error.textContent = e.message;
  } finally {
    submit.disabled = guest.disabled = false;
    dialog.oncancel = null;
  }
};
window.addEventListener("pageshow", refresh);
refresh();
if (location.hash === "#profile") show();

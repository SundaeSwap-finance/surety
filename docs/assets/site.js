const menu = document.querySelector(".menu");
const navigation = document.getElementById(menu.getAttribute("aria-controls"));
const contracts = document.querySelector("#contracts");

function setMenu(open) {
  if (menu.getAttribute("aria-expanded") === String(open)) return;
  menu.setAttribute("aria-expanded", String(open));
  menu.querySelector("path").setAttribute("d", open ? "M5 5l14 14M5 19 19 5" : "M3 8h18M3 16h18");
}

menu.hidden = false;
menu.addEventListener("click", () => {
  const open = menu.getAttribute("aria-expanded") === "false";
  setMenu(open);
  if (open) navigation.querySelector("a").focus({ preventScroll: true });
});

document.addEventListener("click", (event) => {
  if (!menu.contains(event.target)) setMenu(false);
});
document.addEventListener("focusin", (event) => {
  if (!navigation.contains(event.target) && !menu.contains(event.target)) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    setMenu(false);
    menu.focus();
  }
});

if (!("commandForElement" in HTMLButtonElement.prototype)) {
  for (const trigger of document.querySelectorAll(".view-contracts")) {
    trigger.addEventListener("click", () => contracts.showModal());
  }
}
contracts.addEventListener("close", () => { contracts.scrollTop = 0; });

function addCopyButton(code) {
  const snippet = code.closest(".snippet");
  const guide = code.closest("details");
  let label = "Copy install command";
  if (snippet) label = "Copy " + snippet.querySelector("h4").textContent;
  if (guide) label = "Copy commands for “" + guide.querySelector("summary").textContent + "”";
  const button = document.createElement("button");
  button.className = "copy";
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#copy"/></svg>';
  const icon = button.querySelector("use");
  const status = document.createElement("span");
  status.className = "copy-status";
  status.setAttribute("role", "status");
  let timeout;

  button.addEventListener("click", async () => {
    clearTimeout(timeout);
    try {
      await navigator.clipboard.writeText(code.textContent);
      status.textContent = "Copied";
      icon.setAttribute("href", "#tick");
    } catch {
      window.getSelection().selectAllChildren(code);
      status.textContent = "Selected for copying";
    }
    timeout = setTimeout(() => {
      status.textContent = "";
      icon.setAttribute("href", "#copy");
    }, 2200);
  });
  (snippet || code.parentElement).append(button, status);
}

document.querySelectorAll(".install code, .guide pre code, .snippet pre code").forEach(addCopyButton);

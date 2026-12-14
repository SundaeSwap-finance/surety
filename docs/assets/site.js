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

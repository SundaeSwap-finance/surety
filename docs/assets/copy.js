function addCopyButton(code) {
  const snippet = code.closest(".snippet");
  const guide = code.closest(".guide details");
  let label = "Copy install command";
  if (snippet) label = "Copy " + snippet.querySelector("h3, h4").textContent.trim();
  if (guide) label = "Copy commands for “" + guide.querySelector("summary").textContent + "”";
  const button = document.createElement("button");
  button.className = "copy";
  button.type = "button";
  button.setAttribute("aria-label", label);
  button.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
    <g><rect x="8" y="8" width="13" height="13" rx="2.5"/>
      <path d="M4.5 15A2.5 2.5 0 0 1 3 12.7V5.5A2.5 2.5 0 0 1 5.5 3h7.2A2.5 2.5 0 0 1 15 4.5"/></g>
    <path d="m5 12 4.5 4.5L19 7"/>
  </svg>`;
  const status = document.createElement("span");
  status.className = "copy-status";
  status.setAttribute("role", "status");
  let timeout;

  button.addEventListener("click", async () => {
    clearTimeout(timeout);
    try {
      await navigator.clipboard.writeText(code.textContent);
      status.textContent = "Copied";
      button.classList.add("copied");
    } catch {
      window.getSelection().selectAllChildren(code);
      status.textContent = "Selected for copying";
    }
    timeout = setTimeout(() => {
      status.textContent = "";
      button.classList.remove("copied");
    }, 2200);
  });
  (snippet || code.parentElement).append(button, status);
}

document.querySelectorAll(".install code, .guide pre code, .snippet pre code").forEach(addCopyButton);

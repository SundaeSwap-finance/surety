const output = document.querySelector("output")!;

export function display(count: bigint) {
  const digits = count.toString();
  const places = Math.max(5, digits.length);
  if (output.childElementCount !== places) {
    output.textContent = "";
    output.style.setProperty("--places", String(places));
    for (let place = 0; place < places; place++) {
      const wheel = document.createElement("span");
      wheel.className = "wheel";
      wheel.appendChild(document.createElement("span"));
      output.appendChild(wheel);
    }
  }

  const padding = places - digits.length;
  for (let index = 0; index < places; index++) {
    const wheel = output.children[index];
    const digit = digits[index - padding] ?? "";
    if (wheel.textContent === digit) continue;
    const face = document.createElement("span");
    face.textContent = digit;
    wheel.replaceChild(face, wheel.firstChild!);
  }
}

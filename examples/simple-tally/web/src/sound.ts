const toggle = document.querySelector<HTMLButtonElement>("#sound")!;
let context: AudioContext | undefined;

export function clickSound(frequency: number) {
  if (toggle.getAttribute("aria-pressed") !== "true" || !window.AudioContext) return;
  context ??= new AudioContext();
  if (context.state === "suspended") void context.resume();
  const time = context.currentTime;
  const oscillator = context.createOscillator();
  oscillator.type = "triangle";
  oscillator.frequency.setValueAtTime(frequency, time);
  oscillator.frequency.exponentialRampToValueAtTime(frequency / 4, time + 0.035);
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.16, time);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.06);
  oscillator.connect(gain).connect(context.destination);
  oscillator.start(time);
  oscillator.stop(time + 0.06);
}

toggle.addEventListener("click", () => {
  const enabled = toggle.getAttribute("aria-pressed") !== "true";
  toggle.setAttribute("aria-pressed", String(enabled));
  toggle.title = enabled ? "Mute sound" : "Enable sound";
  if (enabled) clickSound(960);
});

(() => {
  const section = document.getElementById("walkthrough");
  const playback = section.querySelector(".playback");
  const play = playback.querySelector(".play");
  const seek = playback.querySelector(".seek");
  const time = playback.querySelector(".time");
  const duration = Number(seek.max);

  function demo(tabId, clip, poster) {
    const tab = document.getElementById(tabId);
    const panel = document.getElementById(tab.getAttribute("aria-controls"));
    return { tab, panel, poster, type: typeRule(panel, clip), tracks: [], position: null };
  }

  // Both tabs use the same controls. Each keeps its own clock and animation tracks.
  function timeline({ panel, tracks }) {
    return (selector, frames) => {
      const start = frames[0][0];
      const length = frames.at(-1)[0] - start;
      const keyframes = frames.map(([at, frame, easing = "ease-in-out"]) => ({
        ...frame, offset: (at - start) / length, easing,
      }));
      for (const node of panel.querySelectorAll(selector)) {
        const animation = node.animate(keyframes, { duration: length * 1000, fill: "both" });
        animation.pause();
        tracks.push({ animation, start, length });
      }
    };
  }

  const visible = { opacity: 1, transform: "none" };
  const enter = { opacity: 0, transform: "translateY(12px)" };
  const exit = { opacity: 0, transform: "translateY(-10px)" };
  const hidden = { opacity: 0 };
  const solid = { opacity: 1 };
  const small = { opacity: 0, transform: "scale(.85)" };
  const lift = { opacity: 0, transform: "translateY(55px) scale(.96)" };
  const progress = (t, from, to) => Math.min(1, Math.max(0, (t - from) / (to - from)));

  function introduceRule(cue, pinAt, leaveAt) {
    const heading = { transform: "translate(0, -213px)", opacity: 1 };
    const pinned = { transform: "translate(23px, -213px)", opacity: 1 };
    cue(".caret", [[1, solid], [1.2, hidden]]);
    cue(".rule .sheet, .rule .label", [[1.36, solid], [1.66, hidden]]);
    cue(".rule-text", [[1.36, { fontSize: "40px" }], [1.92, { fontSize: "33px" }]]);
    cue(".rule", [
      [1.36, visible], [1.92, heading], [pinAt, heading], [pinAt + .34, pinned],
      [leaveAt, pinned], [leaveAt + .3, { ...pinned, opacity: 0 }],
    ]);
    cue(".locked", [[pinAt + .1, small], [pinAt + .39, visible]]);
  }

  function showCode(cue, selector, at) {
    for (let i = 1; i <= 4; i++) {
      const line = at + (i - 1) * .13;
      cue(`${selector} text:nth-child(${i})`, [[line, enter], [line + .26, visible]]);
    }
  }

  const logicDemo = demo("logic-tab", "#type-rule", 4.3);
  const screenDemo = demo("screen-tab", "#type-cart", 7.9);
  const logic = timeline(logicDemo);
  introduceRule(logic, 3.78, 12);
  logic(".work", [
    [1.6, lift], [2.06, visible], [12.22, visible], [12.74, { transform: "translateY(-97px)" }],
  ]);
  logic(".intent", [[4.5, visible], [4.8, exit]]);
  showCode(logic, ".lean", 1.82);

  const changeStart = 5;
  const changeEnd = 6.34;
  logic(".agent", [[4.72, enter], [5, visible], [7.14, visible], [7.51, exit]]);
  logic(".diff", [[changeStart, visible], [changeEnd, { transform: "translateY(-600px)" }]]);
  logic(".scan", [
    [7, { opacity: 0, transform: "translateY(152px)" }],
    [7.21, { opacity: 1, transform: "translateY(195px)" }],
    [7.64, { opacity: 1, transform: "translateY(420px)" }],
    [7.88, { opacity: 0, transform: "translateY(479px)" }],
  ]);
  logic(".checks", [[7.39, enter], [7.73, visible]]);
  logic(".spec-row", [[7.55, enter], [7.92, visible]]);
  logic(".wrong", [[7.95, enter], [8.27, visible], [10.54, visible], [10.81, exit]]);
  logic(".failed-proof", [[8.45, enter], [8.77, visible], [10.48, visible], [10.76, exit]]);
  logic(".corrected", [[10.76, enter], [11.05, visible]]);
  logic(".passed-proof", [[11.22, enter], [11.57, visible]]);
  logic(".payoff", [[12.6, enter], [13.08, visible]]);

  const screens = timeline(screenDemo);
  introduceRule(screens, 5.24, 8.27);
  screens(".work", [[1.6, lift], [2.06, visible], [5.93, visible], [6.27, exit]]);
  showCode(screens, ".elements", 1.79);
  screens(".elements", [[3.28, visible], [3.55, exit]]);
  showCode(screens, ".contract", 3.49);
  screens(".screen-check", [[8.53, enter], [8.87, visible], [12.31, visible], [12.62, exit]]);
  screens(".variants", [[12.47, visible], [13, { transform: "translateY(-82px)" }]]);

  function buildCart(selector, at, clickAt) {
    screens(selector, [[at, lift], [at + .44, visible]]);
    screens(selector + " .cart-top", [[at + .25, enter], [at + .53, visible]]);
    const item = [[at + .45, small], [at + .74, visible]];
    if (clickAt) {
      item.push([clickAt + .1, visible], [clickAt + .29, small]);
      clearCart(selector, at + .8, clickAt);
    } else {
      item.push([10.41, visible], [10.77, { transform: "translateY(-32px) scale(.82)" }]);
    }
    screens(selector + " .item", item);
  }

  function clearCart(selector, showButton, at) {
    screens(selector + " .cart-action", [
      [showButton, enter], [showButton + .27, visible], [at, visible],
      [at + .1, { transform: "scale(.93)" }], [at + .26, visible],
    ]);
    screens(selector + " .pointer", [
      [at - .4, { opacity: 0, transform: "translate(28px, 45px)" }],
      [at - .05, visible], [at + .22, visible], [at + .42, exit],
    ]);
    screens(selector + " .full", [[at + .1, solid], [at + .29, hidden]]);
    screens(selector + " .empty", [[at + .22, small], [at + .47, visible]]);
    screens(selector + " .result", [[at + .49, small], [at + .74, visible]]);
  }

  buildCart(".cart-a", 6.18, 9.12);
  buildCart(".cart-b", 6.38, 9.81);
  buildCart(".cart-c", 6.58);
  screens(".missing", [[10.71, enter], [11.03, visible]]);
  screens(".cart-c .result", [[11.06, small], [11.35, visible]]);
  screens(".payoff", [[12.92, enter], [13.34, visible]]);

  function typeRule(panel, clip) {
    const rule = panel.querySelector(".rule-text");
    const caret = panel.querySelector(".caret");
    const reveal = section.querySelector(clip + " rect");
    let typed;
    return (seconds) => {
      const count = Math.floor(progress(seconds, .06, 1) * rule.textContent.length);
      if (count === typed) return;
      const edge = count ? rule.getEndPositionOfChar(count - 1).x : rule.getStartPositionOfChar(0).x;
      reveal.setAttribute("width", count === rule.textContent.length ? 960 : edge);
      caret.setAttribute("transform", `translate(${edge + 2} 0)`);
      typed = count;
    };
  }

  const lines = section.querySelector(".lines");
  const demos = [logicDemo, screenDemo];
  let active;
  let frame;
  let previous;

  function render() {
    const position = active.position ?? 0;
    const sceneTime = active.position ?? active.poster;
    for (const track of active.tracks) {
      const local = Math.max(0, Math.min(track.length, sceneTime - track.start));
      if (local !== track.last) {
        track.animation.currentTime = local * 1000;
        track.last = local;
      }
    }
    active.type(sceneTime);
    if (active === logicDemo) {
      const step = progress(sceneTime, changeStart, changeEnd);
      const value = Math.round((1 - Math.cos(step * Math.PI)) * 500).toLocaleString("en-US");
      if (lines.textContent !== value) lines.textContent = value;
    }
    seek.value = position;
    seek.style.setProperty("--progress", `${position / duration * 100}%`);
    const seconds = Math.floor(position);
    const label = `0:${String(seconds).padStart(2, "0")} / 0:${duration}`;
    if (time.textContent !== label) {
      time.textContent = label;
      seek.setAttribute("aria-valuetext", `${seconds} of ${duration} seconds`);
    }
  }

  function pause() {
    cancelAnimationFrame(frame);
    frame = null;
    play.classList.remove("playing");
    play.setAttribute("aria-label", "Play animation");
  }

  function tick(now) {
    active.position = Math.min(duration, active.position + Math.max(0, now - previous) / 1000);
    previous = now;
    render();
    if (active.position === duration) pause();
    else frame = requestAnimationFrame(tick);
  }

  function start(from) {
    cancelAnimationFrame(frame);
    active.position = from;
    active.panel.scrollIntoView({ block: "nearest" });
    play.classList.add("playing");
    play.setAttribute("aria-label", "Pause animation");
    render();
    previous = performance.now();
    frame = requestAnimationFrame(tick);
  }

  function select(next) {
    if (next === active) return;
    pause();
    active = next;
    for (const { tab, panel } of demos) {
      const selected = tab === next.tab;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      panel.hidden = !selected;
    }
    active.panel.append(playback);
    render();
  }

  for (const item of demos) {
    item.tab.addEventListener("click", () => select(item));
    item.tab.addEventListener("keydown", (event) => {
      const index = demos.indexOf(item);
      const target = {
        ArrowLeft: (index + demos.length - 1) % demos.length,
        ArrowRight: (index + 1) % demos.length,
        Home: 0,
        End: demos.length - 1,
      }[event.key];
      if (target === undefined) return;
      event.preventDefault();
      select(demos[target]);
      active.tab.focus();
    });
  }

  play.addEventListener("click", () => {
    if (frame != null) pause();
    else start(active.position === duration ? 0 : active.position ?? 0);
  });
  playback.querySelector(".replay").addEventListener("click", () => start(0));
  seek.addEventListener("input", () => {
    pause();
    active.position = Number(seek.value);
    render();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) pause();
  });
  new IntersectionObserver(([entry]) => {
    if (!entry.isIntersecting) pause();
  }).observe(section);

  section.hidden = false;
  select(logicDemo);
})();

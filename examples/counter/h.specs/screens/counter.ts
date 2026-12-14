import { button, defineScreen, text } from "../../generated/screen-protocol";

export const contract = defineScreen({
  elements: { count: text(), increase: button() },
  onOpen: { count: "0" },
  always: { "Increase stays enabled": { increase: { enabled: true } } },
  intents: {
    "Clicking Increase shows the next count": {
      when: { click: "increase" },
      expect: ({ before, engine }) => {
        const next = engine.counter_next({ count: BigInt(before.count) });
        return { screen: { count: String(next) }, logs: [] };
      },
    },
  },
});

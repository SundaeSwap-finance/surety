import { button, defineScreen, input, text } from "../../generated/screen-protocol";

export const contract = defineScreen({
  elements: {
    count: text(),
    message: input({ generate: ({ oneof, constant, string }) => oneof(constant(" x "), string()) }),
    submit: button(),
  },

  onOpen: { count: "0", message: "", submit: { enabled: false } },

  always: {
    "Printing requires a message": ({ screen }) => ({
      submit: { enabled: screen.message !== "" },
    }),
  },

  intents: {
    "Typing preserves the message": {
      when: { type: "message" },
      expect: ({ before, value }) => ({
        screen: { message: value, count: before.count },
        calls: [],
        logs: [],
      }),
    },
    "Printing advances the count and clears the message": {
      given: ({ before }) => before.message !== "",
      when: { click: "submit" },
      expect: ({ before, engine }) => {
        const next = engine.counter_next({ count: BigInt(before.count) });
        return {
          screen: { count: String(next), message: "" },
          logs: [`${next}: ${before.message}`],
        };
      },
    },
  },
});

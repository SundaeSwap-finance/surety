import { button, defineScreen, input, text } from "../../generated/screen-protocol";

export const contract = defineScreen({
  elements: { count: text(), message: input(), submit: button() },
  always: {
    "submit is enabled exactly when there is a message": ({ screen }) => ({
      submit: { enabled: screen.message !== "" },
    }),
  },
  intents: {
    "An invalid count leaves the console log empty": {
      given: ({ before }) => before.count === "not a number",
      when: { click: "submit" },
      expect: { logs: [] },
    },
  },
});

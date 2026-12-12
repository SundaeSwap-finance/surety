import { button, defineScreen, input } from "../../generated/screen-protocol";

export const contract = defineScreen({
  elements: { message: input(), submit: button() },
  intents: {
    "clicking reset empties the message": {
      // @ts-expect-error there is no element named reset
      when: { click: "reset" },
      expect: { screen: { message: "" } },
    },
  },
});

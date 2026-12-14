import {
  defineScreen,
  text,
  button,
  input,
} from "../../../generated/screen-protocol";

export const contract = defineScreen({
  elements: {
    count: text(),
    increase: button(),
    decrease: button(),
    email: input({
      generate: ({ stringMatching }) =>
        stringMatching(/^[a-z]{1,8}@[a-z]{1,8}\.com$/),
    }),
    emailSubmit: button({ testId: "email-submit" }),
  },
  onOpen: {
    count: "0",
  },
  always: {
    "Email submission requires a nonempty address": ({ screen }) => ({
      emailSubmit: { enabled: screen.email !== "" },
    }),
    "Decreasing requires a positive count": ({ screen }) => ({
      decrease: { enabled: BigInt(screen.count) > 0n },
    }),
  },
  intents: {
    "increasing advances the count": {
      when: { click: "increase" },
      expect: ({ before, engine }) => ({
        screen: {
          count: engine
            .counter_next({
              count: BigInt(before.count),
            })
            .toString(),
        },
      }),
    },
    "decreasing decrements the count": {
      when: { click: "decrease" },
      expect: ({ before, engine }) => ({
        screen: {
          count: engine
            .counter_previous({
              count: BigInt(before.count),
            })
            .toString(),
        },
      }),
    },
    "the console logs the email when submitted": {
      given: ({ before }) => before.email !== "",
      when: { click: "emailSubmit" },
      expect: ({ before, logs }) =>
        logs.length === 1 && logs[0] === `Your email: ${before.email}`,
    },
  },
});

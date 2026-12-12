import { defineScreen, text } from "../../generated/screen-protocol";

export const contract = defineScreen({
  page: "/status.html",
  elements: { state: text({ testId: "form-status" }) },
  onOpen: { state: "Ready" },
});

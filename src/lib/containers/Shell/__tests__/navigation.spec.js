import { expect, it } from "vitest";

import { tabTitle } from "../navigation.js";

it("keeps the web wallet's name in tab titles and distinguishes payment requests", () => {
  expect(tabTitle("/", null)).toBe("Dusk Web Wallet");
  expect(tabTitle("/setup", null)).toBe("Dusk Web Wallet");
  expect(tabTitle("/dashboard/send", null)).toBe("Send · Dusk Web Wallet");
  expect(tabTitle("/unlock", "/dashboard/send?amount=1")).toBe(
    "Payment request",
  );
});

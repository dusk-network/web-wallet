import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { formatFee } from "#lib/dusk/currency/index.js";
import { CONFIRM_DELAY } from "#lib/dusk/motion/index.js";
import { settingsStore, walletStore } from "#lib/stores/index.js";
import { outcomeUnknown } from "#lib/transactions/index.js";

import { Allocate } from "..";

/** The language's decimal separator, as the browser gives it. */
const separator = vi.hoisted(() => ({ value: "." }));

vi.mock("#lib/dusk/number/index.js", async (importOriginal) => ({
  .../** @type {object} */ (await importOriginal()),
  getDecimalSeparator: () => separator.value,
}));

/**
 * The Review step's amounts, as their values.
 *
 * @param {HTMLElement} container
 */
const getReviewValues = (container) =>
  Array.from(container.querySelectorAll(".review-amount dd"), (value) =>
    value.textContent?.trim(),
  );

/** What a send that failed came to, as its heading says it. */
const failureOf = () => document.querySelector(".dusk-error-alert__summary");

describe("Allocate", () => {
  const baseProps = {
    gasLimits: {
      gasLimitLower: 10000000n,
      gasLimitUpper: 2900000000n,
      gasPriceLower: 1n,
    },
    gasSettings: {
      gasLimit: 20000000n,
      gasPrice: 1n,
    },
    shieldedAddress:
      "47jNTgAhzn9KCKF3msCfvKg3k1P1QpPCLZ3HG3AoNp87sQ5WNS3QyjckYHWeuXqW7uvLmbKgejpP8Xkcip89vnMM",
    shieldedBalance: {
      spendable: 2_000_000_000_000n,
      value: 2_000_000_000_000n,
    },
    unshieldedAddress:
      "zTsZq814KfWUAQujzjBchbMEvqA1FiKBUakMCtAc2zCa74h9YVz4a2roYwS7LHDHeBwS1aap4f3GYhQBrxroYgsBcE4FJdkUbvpSD5LVXY6JRXNgMXgk6ckTPJUFKoHybff",
    unshieldedBalance: 1_000_000_000_000n,
  };

  afterEach(() => {
    cleanup();
    settingsStore.reset();
    separator.value = ".";
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("should take no click on Send for half a second once the review shows, so a double click on Next can't shield", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });

    const shield = vi
      .spyOn(walletStore, "shield")
      .mockReturnValue(new Promise(() => {}));
    const { getByRole } = render(Allocate, baseProps);

    await fireEvent.input(getByRole("textbox", { name: "Shielded amount" }), {
      target: { value: "2500" },
    });

    // Next's second click lands where Send now is, and so does Enter.
    await fireEvent.click(getByRole("button", { name: "Review" }));
    await fireEvent.click(getByRole("button", { name: "Shield 500 DUSK" }));
    await fireEvent.click(getByRole("button", { name: "Shield 500 DUSK" }), {
      detail: 0,
    });
    await vi.advanceTimersByTimeAsync(CONFIRM_DELAY - 1);
    await fireEvent.click(getByRole("button", { name: "Shield 500 DUSK" }));

    expect(shield).not.toHaveBeenCalled();
    expect(getByRole("button", { name: "Shield 500 DUSK" })).toBeEnabled();

    await vi.advanceTimersByTimeAsync(1);
    await fireEvent.click(getByRole("button", { name: "Shield 500 DUSK" }));

    expect(shield).toHaveBeenCalledOnce();
  });

  it("should go back to the review with Try again when nothing went out, the amounts kept", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });

    const shield = vi
      .spyOn(walletStore, "shield")
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockReturnValue(new Promise(() => {}));
    const { container, findByRole, getByRole } = render(Allocate, baseProps);

    await fireEvent.input(getByRole("textbox", { name: "Shielded amount" }), {
      target: { value: "2500" },
    });
    await fireEvent.click(getByRole("button", { name: "Review" }));
    await vi.advanceTimersByTimeAsync(CONFIRM_DELAY);
    await fireEvent.click(getByRole("button", { name: "Shield 500 DUSK" }));
    const tryAgain = await findByRole("button", { name: "Try again" });

    // Nothing went out.
    expect(failureOf()).toHaveTextContent(/not sent/i);

    await fireEvent.click(tryAgain);

    expect(getReviewValues(container)[0]).toBe("500 DUSK");
    expect(shield).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(CONFIRM_DELAY);
    await fireEvent.click(getByRole("button", { name: "Shield 500 DUSK" }));

    expect(shield).toHaveBeenCalledTimes(2);
    expect(shield.mock.calls[1][0]).toBe(500_000_000_000n);
  });

  it("should offer no Try again when it may have gone out", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    vi.spyOn(walletStore, "shield").mockRejectedValueOnce(
      outcomeUnknown(new TypeError("Failed to fetch")),
    );

    const { findByRole, getByRole, queryByRole } = render(Allocate, baseProps);

    await fireEvent.input(getByRole("textbox", { name: "Shielded amount" }), {
      target: { value: "2500" },
    });
    await fireEvent.click(getByRole("button", { name: "Review" }));
    await vi.advanceTimersByTimeAsync(CONFIRM_DELAY);
    await fireEvent.click(getByRole("button", { name: "Shield 500 DUSK" }));

    expect(await findByRole("link", { name: "Open Activity" })).toBeVisible();
    expect(failureOf()).toHaveTextContent(/not confirmed/i);
    expect(queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("should write the amounts with the language's decimal separator, and take a comma or a point", async () => {
    separator.value = ",";

    const { container, getByRole } = render(Allocate, {
      ...baseProps,
      unshieldedBalance: 1_000_500_000_000n,
    });
    const publicInput = getByRole("textbox", { name: "Public amount" });
    const shieldedInput = getByRole("textbox", { name: "Shielded amount" });

    // Not "1000.5" in a field of a language that writes 1000,5.
    expect(publicInput).toHaveValue("1000,5");
    expect(shieldedInput).toHaveValue("2000");

    await fireEvent.input(shieldedInput, { target: { value: "2500,25" } });

    expect(shieldedInput).toHaveValue("2500,25");
    expect(publicInput).toHaveValue("500,25");

    await fireEvent.input(publicInput, { target: { value: "0.5" } });

    expect(publicInput).toHaveValue("0.5");
    expect(shieldedInput).toHaveValue("3000");

    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(getReviewValues(container)[0]).toBe("1,000 DUSK");
  });

  it("should show the amount, the network fee and the total on the review step", async () => {
    const { container, getByRole } = render(Allocate, baseProps);
    const shieldedInput = getByRole("textbox", { name: "Shielded amount" });

    await fireEvent.input(shieldedInput, { target: { value: "2500" } });
    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(getReviewValues(container)).toStrictEqual([
      "500 DUSK",
      "0.02 DUSK",
      "500.02 DUSK",
    ]);
  });

  it("should take new default gas, as the node's price, until the review, and again once back", async () => {
    const { container, getByRole, rerender } = render(Allocate, baseProps);
    const { gasLimit } = baseProps.gasSettings;

    /** @param {bigint} price */
    const feeAt = (price) =>
      `${formatFee(gasLimit * price, "en", { max: true })} DUSK`;

    await rerender({ gasSettings: { gasLimit, gasPrice: 3n } });
    await fireEvent.input(getByRole("textbox", { name: "Shielded amount" }), {
      target: { value: "2500" },
    });
    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(getReviewValues(container)[1]).toBe(feeAt(3n));

    // Not while reviewing: the fee reviewed is the fee sent.
    await rerender({ gasSettings: { gasLimit, gasPrice: 5n } });

    expect(getReviewValues(container)[1]).toBe(feeAt(3n));

    await fireEvent.click(getByRole("button", { name: "Back" }));
    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(getReviewValues(container)[1]).toBe(feeAt(5n));
  });

  it("should show both balances, what's left of them and every figure of its review while balances are hidden: it's a flow the person started", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    settingsStore.update((store) => ({ ...store, hideBalances: true }));

    const shield = vi
      .spyOn(walletStore, "shield")
      .mockReturnValue(new Promise(() => {}));
    const { container, getByRole } = render(Allocate, baseProps);
    const publicInput = getByRole("textbox", { name: "Public amount" });
    const shieldedInput = getByRole("textbox", { name: "Shielded amount" });

    // 1,000 DUSK public, 2,000 DUSK shielded, as they are.
    expect(
      container.querySelector(".operation__label small"),
    ).toHaveTextContent("2,000 of 2,000 spendable");
    expect(publicInput).toHaveValue("1000");
    expect(shieldedInput).toHaveValue("2000");

    await fireEvent.input(shieldedInput, { target: { value: "2500" } });

    // What's left of the public balance.
    expect(publicInput).toHaveValue("500");

    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(getReviewValues(container)).toStrictEqual([
      "500 DUSK",
      "0.02 DUSK",
      "500.02 DUSK",
    ]);

    await vi.advanceTimersByTimeAsync(CONFIRM_DELAY);
    await fireEvent.click(getByRole("button", { name: "Shield 500 DUSK" }));

    expect(shield).toHaveBeenCalledOnce();
    expect(shield.mock.calls[0][0]).toBe(500_000_000_000n);
  });

  it("should show what moves when it's typed in Public too, while balances are hidden", async () => {
    settingsStore.update((store) => ({ ...store, hideBalances: true }));

    const { container, getByRole } = render(Allocate, {
      ...baseProps,
      shieldedBalance: {
        spendable: 2_000_250_000_000n,
        value: 2_000_250_000_000n,
      },
      unshieldedBalance: 1_000_500_000_000n,
    });

    // What stays public, typed: what moves is the 1,000.5 less it.
    await fireEvent.input(getByRole("textbox", { name: "Public amount" }), {
      target: { value: "250.25" },
    });
    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(getReviewValues(container)).toStrictEqual([
      "750.25 DUSK",
      "0.02 DUSK",
      "750.27 DUSK",
    ]);
    expect(
      getByRole("button", { name: "Shield 750.25 DUSK" }),
    ).toBeInTheDocument();
  });

  it("should show what's typed on the review where it's all that moves, into a side that held nothing", async () => {
    settingsStore.update((store) => ({ ...store, hideBalances: true }));

    const shield = render(Allocate, {
      ...baseProps,
      shieldedBalance: { spendable: 0n, value: 0n },
      unshieldedBalance: 1_000_500_000_000n,
    });

    await fireEvent.input(
      shield.getByRole("textbox", { name: "Shielded amount" }),
      { target: { value: "250.75" } },
    );
    await fireEvent.click(shield.getByRole("button", { name: "Review" }));

    expect(getReviewValues(shield.container)).toStrictEqual([
      "250.75 DUSK",
      "0.02 DUSK",
      "250.77 DUSK",
    ]);
    expect(
      shield.getByRole("button", { name: "Shield 250.75 DUSK" }),
    ).toBeInTheDocument();

    cleanup();

    const unshield = render(Allocate, {
      ...baseProps,
      shieldedBalance: {
        spendable: 2_000_250_000_000n,
        value: 2_000_250_000_000n,
      },
      unshieldedBalance: 0n,
    });

    await fireEvent.input(
      unshield.getByRole("textbox", { name: "Public amount" }),
      { target: { value: "100.5" } },
    );
    await fireEvent.click(unshield.getByRole("button", { name: "Review" }));

    expect(getReviewValues(unshield.container)[0]).toBe("100.5 DUSK");
    expect(
      unshield.getByRole("button", { name: "Unshield 100.5 DUSK" }),
    ).toBeInTheDocument();
  });

  it("should never show a negative balance in the other field, however much more than the balance is typed", async () => {
    const { container, getByRole } = render(Allocate, {
      ...baseProps,
      shieldedBalance: {
        spendable: 2_000_250_000_000n,
        value: 2_000_250_000_000n,
      },
      unshieldedBalance: 1_000_500_000_000n,
    });
    const publicInput = getByRole("textbox", { name: "Public amount" });
    const shieldedInput = getByRole("textbox", { name: "Shielded amount" });

    await fireEvent.input(shieldedInput, {
      target: { value: "99999999.123456789" },
    });

    expect(shieldedInput).toHaveValue("99999999.123456789");
    expect(publicInput).toHaveValue("0");
    expect(container.querySelector(".banner--error")).toHaveTextContent(
      /more than/i,
    );
    expect(getByRole("button", { name: "Review" })).toBeDisabled();

    await fireEvent.input(publicInput, { target: { value: "3000.75" } });

    expect(publicInput).toHaveValue("3000.75");
    expect(shieldedInput).toHaveValue("0");
    expect(getByRole("button", { name: "Review" })).toBeDisabled();

    // Within the balance, what's left again.
    await fireEvent.input(publicInput, { target: { value: "1000.75" } });

    expect(shieldedInput).toHaveValue("2000");
    expect(getByRole("button", { name: "Review" })).toBeEnabled();
  });

  describe("on another profile, or with its balances read again", () => {
    /** Another profile's: 3,210.987654321 public, 777.777777777 shielded. */
    const other = {
      shieldedAddress:
        "3emRUt2v3fGoBZncWncAYoxP1sDu2iKEqTfFe1FuiN6EFd6YoGDbDuzFdaihVhTLne68CHWydJD6QhiDZAiiERXy",
      shieldedBalance: {
        spendable: 777_777_777_777n,
        value: 777_777_777_777n,
      },
      unshieldedAddress:
        "u1PkM8xGkbjkgxQ4Dfy6nrkxheCwJtR5rkBTv2iZbThUyvRg3McBfJQeehP1RKNjnqTibwJHAGoZS2xyZ3YyyWbrByhQPFo11jzQPMhpNNNRiqM4YjK6jBHHe8B6zgz7NRA",
      unshieldedBalance: 3_210_987_654_321n,
    };

    it("should show the balances the wallet has now, not those it opened with", async () => {
      const { getByRole, rerender } = render(Allocate, baseProps);
      const publicInput = getByRole("textbox", { name: "Public amount" });
      const shieldedInput = getByRole("textbox", { name: "Shielded amount" });

      expect(publicInput).toHaveValue("1000");
      expect(shieldedInput).toHaveValue("2000");

      await rerender(other);

      expect(publicInput).toHaveValue("3210.987654321");
      expect(shieldedInput).toHaveValue("777.777777777");

      // Read again: what's shielded went up by 0.5.
      await rerender({
        shieldedBalance: {
          spendable: 778_277_777_777n,
          value: 778_277_777_777n,
        },
      });

      expect(shieldedInput).toHaveValue("778.277777777");
    });

    it("should read what's typed against the balances it has now, and shield that", async () => {
      vi.useFakeTimers({ toFake: ["performance"] });

      const shield = vi
        .spyOn(walletStore, "shield")
        .mockReturnValue(new Promise(() => {}));
      const { container, getByRole, rerender } = render(Allocate, baseProps);
      const publicInput = getByRole("textbox", { name: "Public amount" });

      await fireEvent.input(getByRole("textbox", { name: "Shielded amount" }), {
        target: { value: "2500" },
      });

      expect(publicInput).toHaveValue("500");

      await rerender(other);

      // 2,500 of the other's 3,988.765432098: what's left public, and what
      // moves, 2,500 less its 777.777777777 shielded.
      expect(publicInput).toHaveValue("1488.765432098");

      await fireEvent.click(getByRole("button", { name: "Review" }));

      expect(getReviewValues(container)[0]).toBe("1,722.222222223 DUSK");

      await vi.advanceTimersByTimeAsync(CONFIRM_DELAY);
      await fireEvent.click(
        getByRole("button", { name: "Shield 1,722.222222223 DUSK" }),
      );

      expect(shield).toHaveBeenCalledOnce();
      expect(shield.mock.calls[0][0]).toBe(1_722_222_222_223n);
    });

    it("should close an open review on a switch of profile, and offer no amount to move, nor its review, until that profile's balances are read", async () => {
      vi.useFakeTimers({ toFake: ["performance"] });

      const shield = vi
        .spyOn(walletStore, "shield")
        .mockReturnValue(new Promise(() => {}));
      const { getByRole, getByText, queryByRole, rerender } = render(
        Allocate,
        baseProps,
      );
      // The form's fields, as it shows again once a review closes.
      const publicInput = () => getByRole("textbox", { name: "Public amount" });
      const shieldedInput = () =>
        getByRole("textbox", { name: "Shielded amount" });

      await fireEvent.input(shieldedInput(), { target: { value: "2500" } });
      await fireEvent.click(getByRole("button", { name: "Review" }));

      expect(
        getByRole("button", { name: "Shield 500 DUSK" }),
      ).toBeInTheDocument();

      // Another profile: its addresses at once, its balances once they're
      // read; what the wallet has of balances meanwhile is the other's.
      await rerender({
        balanceKnown: false,
        shieldedAddress: other.shieldedAddress,
        unshieldedAddress: other.unshieldedAddress,
      });

      expect(queryByRole("button", { name: /^Shield\b/ })).toBeNull();
      expect(publicInput()).toHaveValue("");
      expect(publicInput()).toBeDisabled();
      expect(shieldedInput()).toHaveValue("");
      expect(shieldedInput()).toBeDisabled();
      expect(getByText("Reading your balances…")).toBeInTheDocument();
      expect(getByRole("button", { name: "Review" })).toBeDisabled();

      // Read: 3,000 public and 1,000 shielded. 2,500 shielded moves 1,500.
      await rerender({
        balanceKnown: true,
        shieldedBalance: {
          spendable: 1_000_000_000_000n,
          value: 1_000_000_000_000n,
        },
        unshieldedBalance: 3_000_000_000_000n,
      });

      expect(shieldedInput()).toHaveValue("2500");
      expect(publicInput()).toHaveValue("1500");

      await fireEvent.click(getByRole("button", { name: "Review" }));
      await vi.advanceTimersByTimeAsync(CONFIRM_DELAY);
      await fireEvent.click(getByRole("button", { name: "Shield 1,500 DUSK" }));

      expect(shield).toHaveBeenCalledOnce();
      expect(shield.mock.calls[0][0]).toBe(1_500_000_000_000n);
    });

    it("should show another profile's balances in both fields where what was typed was erased", async () => {
      const { getByRole, rerender } = render(Allocate, baseProps);
      const publicInput = getByRole("textbox", { name: "Public amount" });
      const shieldedInput = getByRole("textbox", { name: "Shielded amount" });

      await fireEvent.input(shieldedInput, { target: { value: "2500" } });

      expect(publicInput).toHaveValue("500");

      await fireEvent.input(shieldedInput, { target: { value: "" } });
      await rerender(other);

      // Nothing typed: the 500 left of 2,500 was the other profile's.
      expect(publicInput).toHaveValue("3210.987654321");
      expect(shieldedInput).toHaveValue("777.777777777");
    });

    it("should close an open review once what it would move changes, never moving what wasn't reviewed", async () => {
      const shield = vi.spyOn(walletStore, "shield");
      const { getByRole, queryByRole, rerender } = render(Allocate, baseProps);

      await fireEvent.input(getByRole("textbox", { name: "Shielded amount" }), {
        target: { value: "2500" },
      });
      await fireEvent.click(getByRole("button", { name: "Review" }));

      expect(
        getByRole("button", { name: "Shield 500 DUSK" }),
      ).toBeInTheDocument();

      await rerender(other);

      // The form again, with what's typed, read against the other's.
      expect(queryByRole("button", { name: /^Shield\b/ })).toBeNull();
      expect(getByRole("textbox", { name: "Shielded amount" })).toHaveValue(
        "2500",
      );
      expect(getByRole("button", { name: "Review" })).toBeEnabled();
      expect(shield).not.toHaveBeenCalled();
    });
  });
});

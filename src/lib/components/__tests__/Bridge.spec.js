import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/svelte";
import { tick } from "svelte";

import { ProfileGenerator } from "@dusk/w3sper";

import bridgeTimes from "#lib/bridge/bridgeTimes.js";
import { afterConfirmDelay } from "#lib/dusk/test-helpers/index.js";
import { settingsStore, walletStore } from "#lib/stores/index.js";
import { routesStopped, stubWalletNetwork } from "#lib/test-helpers/index.js";
import { outcomeUnknown } from "#lib/transactions/index.js";
import { account } from "#lib/web3/walletConnection.js";

import { Bridge } from "..";
import { networks } from "@dusk-network/networks";
import { setNodeNetwork } from "#lib/stores/nodeNetwork.js";
import { PAID } from "#lib/bridge/__tests__/fixtures/withdrawal-recipient.js";
import { decodeFunctionData, encodeAbiParameters, parseAbi } from "viem";

/** DuskEVM's GasPriceOracle, as the quote asks it. */
const ORACLE = parseAbi([
  "function getL1FeeUpperBound(uint256 unsignedTxSize) view returns (uint256)",
  "function getOperatorFee(uint256 gasUsed) view returns (uint256)",
]);

const {
  CONNECTED,
  call,
  estimateGas,
  estimateMaxPriorityFeePerGas,
  getBlock,
  getGasPrice,
  pendingDepositAmountLux,
} = vi.hoisted(() => ({
  CONNECTED: {
    address: "0x2222222222222222222222222222222222222222",
    chainId: 745,
    isConnected: true,
  },
  call: vi.fn(),
  estimateGas: vi.fn(),
  estimateMaxPriorityFeePerGas: vi.fn(),
  getBlock: vi.fn(),
  getGasPrice: vi.fn(),
  pendingDepositAmountLux: vi.fn(() => 0n),
}));

vi.mock("@wagmi/core", async (importOriginal) => ({
  .../** @type {object} */ (await importOriginal()),
  call,
  estimateGas,
  estimateMaxPriorityFeePerGas,
  getBlock,
  getGasPrice,
}));

vi.mock("#lib/bridge/depositActivity.js", async (importOriginal) => ({
  .../** @type {typeof import("#lib/bridge/depositActivity.js")} */ (
    await importOriginal()
  ),
  pendingDepositAmountLux,
}));

/** What DuskEVM testnet's chains said on 27 Oct 2026. */
const TESTNET_TIMES = {
  chain: {
    deposit: { at: 1, lagSeconds: 35 },
    withdrawal: {
      at: 1,
      finalitySeconds: 302_400,
      maturitySeconds: 604_800,
      outputSeconds: 1_700,
    },
  },
  network: "testnet",
};

vi.mock("#lib/bridge/bridgeTimes.js", async () => {
  const { writable } = await import("svelte/store");
  const times = writable({});

  return {
    default: { load: vi.fn(), set: times.set, subscribe: times.subscribe },
  };
});

/** The network and what its chains said, as the Bridge reads them. */
const setTimes = (/** @type {any} */ times) =>
  /** @type {any} */ (bridgeTimes).set(times);

vi.mock("#lib/web3/walletConnection.js", async () => {
  const { writable } = await import("svelte/store");

  return {
    account: writable(CONNECTED),
    duskEvm: {
      blockExplorers: { default: { url: "https://explorer.example.test" } },
      id: 745,
      nativeCurrency: { decimals: 18 },
    },
    modal: { open: vi.fn() },
    wagmiConfig: {},
  };
});

/**
 * A review row's figure, found by its label: its value, as shown.
 *
 * @param {ParentNode} container
 * @param {RegExp} label
 */
const amountOf = (container, label) =>
  Array.from(container.querySelectorAll(".route-review__rows > div"))
    .find((row) =>
      label.test(row.querySelector("dt")?.textContent?.trim() ?? ""),
    )
    ?.querySelector("dd")
    ?.textContent?.replace(/\s+/g, " ")
    .trim();

/**
 * A review row's value, by its label's key word.
 *
 * @param {ParentNode} container
 * @param {RegExp} label
 */
const fieldOf = (container, label) =>
  /** @type {HTMLElement | null} */ (
    Array.from(container.querySelectorAll("dt")).find((term) =>
      label.test(term.textContent?.trim() ?? ""),
    )?.nextElementSibling ?? null
  );

/**
 * What a review amount's label says of it, found by its key word: a bound
 * ("at most") or an estimate ("about").
 *
 * @param {ParentNode} container
 * @param {RegExp} label
 */
const termOf = (container, label) =>
  Array.from(
    container.querySelectorAll(".route-review__rows dt"),
    (term) => term.textContent?.trim() ?? "",
  ).find((term) => label.test(term)) ?? "";

/**
 * The full address a review row gives, as shown.
 *
 * @param {ParentNode} container
 * @param {RegExp} label
 */
const addressOf = (container, label) =>
  fieldOf(container, label)?.querySelector(".full-address")?.textContent;

/**
 * What the card says where a screen reader hears it: its warnings and
 * refusals.
 *
 * @param {HTMLElement} container
 */
const said = (container) =>
  Array.from(
    container.querySelectorAll("[role=alert], [role=status]"),
    (region) => region.textContent?.trim(),
  ).filter(Boolean);

describe("Bridge", () => {
  const baseProps = {
    evmDuskBalance: {
      decimals: 18,
      formatted: "3",
      symbol: "DUSK",
      value: 3_000_000_000_000_000_000n,
    },
    gasLimits: {
      gasLimitLower: 10000000n,
      gasLimitUpper: 2900000000n,
      gasPriceLower: 1n,
    },
    gasSettings: {
      gasLimit: 20000000n,
      gasPrice: 1n,
    },
    unshieldedAccount: {},
    // A testnet account: the withdrawal pays it.
    unshieldedAddress: PAID,
    unshieldedBalance: 1_000_000_000_000n,
  };

  // A withdrawal's gas and the DuskEVM gas price, as on testnet.
  const withdrawalGas = 138_463n;
  const evmGasPrice = 10_001_000_000n;

  /**
   * What DuskEVM testnet's GasPriceOracle answers: an L1 data fee of 379 wei
   * at most, and Jovian's operator fee, gas × 1,328,571,429 × 100 + 0.002
   * DUSK.
   *
   * @param {unknown} _config
   * @param {{ data: `0x${string}` }} asked
   */
  const oracle = async (_config, { data }) => {
    const { args, functionName } = decodeFunctionData({ abi: ORACLE, data });
    const answer =
      functionName === "getL1FeeUpperBound"
        ? 379n
        : BigInt(args[0]) * 1_328_571_429n * 100n + 2_000_000_000_000_000n;

    return { data: encodeAbiParameters([{ type: "uint256" }], [answer]) };
  };

  /** @param {HTMLElement} container */
  const getDirection = (container) =>
    ["from", "to"].map((side) =>
      container
        .querySelector(`button[data-side='${side}']`)
        ?.getAttribute("data-value"),
    );

  /** @param {HTMLElement} container */
  const withdraw = (container) =>
    fireEvent.click(
      /** @type {HTMLButtonElement} */ (
        container.querySelector("button[aria-label='Swap From and To']")
      ),
    );

  beforeEach(() => {
    // A testnet node: Dusk and DuskEVM, both ways.
    setNodeNetwork(networks.testnet);
    estimateGas.mockResolvedValue(withdrawalGas);
    getGasPrice.mockResolvedValue(evmGasPrice);
    getBlock.mockResolvedValue({ baseFeePerGas: 10_000_000_000n });
    estimateMaxPriorityFeePerGas.mockResolvedValue(1_000_000n);
    call.mockImplementation(oracle);
    setTimes(TESTNET_TIMES);
  });

  afterEach(() => {
    cleanup();
    estimateGas.mockReset();
    getGasPrice.mockReset();
    pendingDepositAmountLux.mockReset();
    settingsStore.reset();
    /** @type {import("svelte/store").Writable<any>} */ (account).set(
      CONNECTED,
    );
  });

  describe("a deposit's own form", () => {
    const seed = new Uint8Array(64).fill(5);
    const generator = new ProfileGenerator(async () => seed);

    /** A lock or a reload: the wallet goes before what shows it. */
    async function lockAndUnlock() {
      walletStore.reset();
      cleanup();
      await walletStore.init(generator);
    }

    /**
     * Its 12 DUSK, reviewed and bridged.
     *
     * @param {import("@testing-library/svelte").RenderResult<any>} view
     */
    async function sendDeposit({ getByRole }) {
      await fireEvent.click(getByRole("button", { name: "Review" }));
      await afterConfirmDelay();
      await fireEvent.click(getByRole("button", { name: "Bridge 12 DUSK" }));
    }

    beforeEach(async () => {
      vi.useFakeTimers({ toFake: ["performance"] });
      stubWalletNetwork();
      await walletStore.init(generator);
    });

    afterEach(() => {
      cleanup();
      walletStore.reset();
      vi.useRealTimers();
    });

    it("should bring the amount and the direction back after a lock, and let them go as it's sent", async () => {
      const typed = render(Bridge, baseProps);

      await fireEvent.input(typed.getByLabelText("Amount"), {
        target: { value: "12" },
      });
      await lockAndUnlock();

      const back = render(Bridge, baseProps);

      expect(back.getByLabelText("Amount")).toHaveValue("12");
      expect(getDirection(back.container)).toStrictEqual(["duskDs", "duskEvm"]);

      const deposit = vi
        .spyOn(walletStore, "depositEvmFunctionCall")
        .mockReturnValue(new Promise(() => {}));

      await sendDeposit(back);

      expect(deposit).toHaveBeenCalledOnce();

      await lockAndUnlock();

      expect(render(Bridge, baseProps).getByLabelText("Amount")).toHaveValue(
        "",
      );

      deposit.mockRestore();
    });

    it("should show what Max fills in while balances are hidden, in the field, what arrives, the route's details and the review, and bridge it", async () => {
      settingsStore.update((store) => ({ ...store, hideBalances: true }));

      const deposit = vi
        .spyOn(walletStore, "depositEvmFunctionCall")
        .mockReturnValue(new Promise(() => {}));
      const { container, getByLabelText, getByRole } = render(
        Bridge,
        baseProps,
      );

      await fireEvent.click(getByRole("button", { name: "Max" }));

      // The public balance past the fee: a flow the person started shows it.
      expect(getByLabelText("Amount")).toHaveValue("999.98");
      expect(container.querySelector(".swap-amount output")).toHaveTextContent(
        "999.98",
      );
      expect(
        fieldOf(container, /^leaves your public balance$/i),
      ).toHaveTextContent("up to 1,000 DUSK");

      await fireEvent.click(getByRole("button", { name: "Review" }));

      expect(amountOf(container, /^amount$/i)).toBe("999.98 DUSK");
      expect(amountOf(container, /^total\b/i)).toBe("1,000 DUSK");

      const bridge = getByRole("button", { name: "Bridge 999.98 DUSK" });

      await afterConfirmDelay();
      await fireEvent.click(bridge);

      expect(deposit).toHaveBeenCalledOnce();
      expect(deposit.mock.calls[0][1]).toBe(999_980_000_000n);
      deposit.mockRestore();
    });

    it("should carry no Max amount over a swap of From and To, nor keep one for after a lock", async () => {
      const view = render(Bridge, baseProps);
      const amount = () => view.getByLabelText("Amount");

      // The most of the DuskEVM balance, on the way back.
      await withdraw(view.container);
      await fireEvent.click(view.getByRole("button", { name: "Max" }));
      await vi.waitFor(() => expect(amount()).toHaveValue("2.972601701"));

      await fireEvent.click(
        view.getByRole("button", { name: "Swap From and To" }),
      );

      // A deposit of it: the public balance's to work out, not the other's.
      expect(getDirection(view.container)).toStrictEqual(["duskDs", "duskEvm"]);
      expect(amount()).toHaveValue("");

      await lockAndUnlock();

      expect(render(Bridge, baseProps).getByLabelText("Amount")).toHaveValue(
        "",
      );
    });

    it("should carry no Max amount over a swap after a lock or a reload either", async () => {
      const view = render(Bridge, baseProps);

      await withdraw(view.container);
      await fireEvent.click(view.getByRole("button", { name: "Max" }));
      await vi.waitFor(() =>
        expect(view.getByLabelText("Amount")).toHaveValue("2.972601701"),
      );
      await lockAndUnlock();

      // Kept for after the lock as it was, on the way back.
      const back = render(Bridge, baseProps);
      const amount = back.getByLabelText("Amount");

      expect(getDirection(back.container)).toStrictEqual(["duskEvm", "duskDs"]);
      expect(amount).toHaveValue("2.972601701");

      await fireEvent.click(
        back.getByRole("button", { name: "Swap From and To" }),
      );

      // The DuskEVM balance's maximum doesn't come over to the deposit.
      expect(getDirection(back.container)).toStrictEqual(["duskDs", "duskEvm"]);
      expect(amount).toHaveValue("");
    });

    it("should go back to its review with Try again when nothing went out, and keep what's typed", async () => {
      const deposit = vi
        .spyOn(walletStore, "depositEvmFunctionCall")
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
        .mockReturnValue(new Promise(() => {}));
      const typed = render(Bridge, baseProps);

      await fireEvent.input(typed.getByLabelText("Amount"), {
        target: { value: "12" },
      });
      await sendDeposit(typed);
      await fireEvent.click(
        await typed.findByRole("button", { name: "Try again" }),
      );

      expect(typed.getByRole("heading", { name: "Review" })).toBeVisible();

      await lockAndUnlock();

      expect(render(Bridge, baseProps).getByLabelText("Amount")).toHaveValue(
        "12",
      );

      deposit.mockRestore();
    });

    it("should offer no Try again when it may have gone out, and keep nothing", async () => {
      const deposit = vi
        .spyOn(walletStore, "depositEvmFunctionCall")
        .mockRejectedValueOnce(
          outcomeUnknown(new TypeError("Failed to fetch")),
        );
      const typed = render(Bridge, baseProps);

      await fireEvent.input(typed.getByLabelText("Amount"), {
        target: { value: "12" },
      });
      await sendDeposit(typed);
      await vi.waitFor(() =>
        expect(
          typed.container.querySelector(".dusk-error-alert"),
        ).not.toBeNull(),
      );

      // Not confirmed, as it may have gone out.
      expect(
        typed.container.querySelector(".dusk-error-alert__summary"),
      ).toHaveTextContent(/not confirmed/i);
      expect(
        typed.container.querySelector(".dusk-error-alert__description"),
      ).toHaveTextContent(/may have gone out/i);
      expect(
        typed.container.querySelector(".dusk-error-alert__description"),
      ).not.toHaveTextContent(/nothing was sent|not sent/i);
      expect(typed.queryByRole("button", { name: "Try again" })).toBeNull();

      await lockAndUnlock();

      expect(render(Bridge, baseProps).getByLabelText("Amount")).toHaveValue(
        "",
      );

      deposit.mockRestore();
    });
  });

  it("should say what is available, and use it all but the deposit's fee on Max", async () => {
    const { getByLabelText, getByRole } = render(Bridge, baseProps);
    const amount = getByLabelText("Amount");

    expect(amount).toHaveAccessibleDescription(/(^|\s)1,000 DUSK$/);

    await fireEvent.click(getByRole("button", { name: "Max" }));

    // The public balance, past the deposit's fee.
    expect(amount).toHaveValue("999.98");
  });

  it("should keep what's needed to get at what's elsewhere on a deposit's Max, say so, and warn of an amount over that", async () => {
    const { container, getByLabelText, getByRole } = render(Bridge, {
      ...baseProps,
      keepForLater: { lux: 60_000_000n, why: "to claim your withdrawal" },
    });
    const amount = getByLabelText("Amount");

    await fireEvent.click(getByRole("button", { name: "Max" }));

    // The public balance, past the deposit's fee and what's kept, which its
    // note says, with no warning.
    expect(amount).toHaveValue("999.92");
    expect(container.querySelector(".swap-note")).toHaveTextContent(
      /(^|\s)0\.06 DUSK\b/,
    );
    expect(said(container)).toStrictEqual([]);

    await fireEvent.input(amount, { target: { value: "999.95" } });

    // Over it: a warning that it leaves too little, and no note.
    expect(said(container)).toStrictEqual([
      expect.stringMatching(/too little/i),
    ]);
    expect(container.querySelector(".swap-note")).toBeNull();

    await fireEvent.input(amount, { target: { value: "999.9" } });

    expect(said(container)).toStrictEqual([]);
    expect(container.querySelector(".swap-note")).toBeNull();
  });

  it("should leave room for a withdrawal's fee when using it all", async () => {
    const { container, getByLabelText, getByRole } = render(Bridge, baseProps);

    await withdraw(container);

    expect(getByLabelText("Amount")).toHaveAccessibleDescription(/\s3 DUSK$/);

    await fireEvent.click(getByRole("button", { name: "Max" }));
    await vi.waitFor(() =>
      // 3 DUSK, less the most the withdrawal's fee can be: 0.027398298591692779.
      expect(getByLabelText("Amount")).toHaveValue("2.972601701"),
    );
  });

  it("should drop a withdrawal's maximum that comes back after the amount, the profile or the direction changed", async () => {
    const { container, getByLabelText, getByRole, rerender } = render(
      Bridge,
      baseProps,
    );
    const amount = getByLabelText("Amount");

    /**
     * Asks for the maximum, does something else while its fee is
     * estimated, and gives the estimate after.
     *
     * @param {() => Promise<unknown>} meanwhile
     */
    const askMaxThen = async (meanwhile) => {
      /** @type {PromiseWithResolvers<bigint>} */
      const estimate = Promise.withResolvers();

      estimateGas.mockReturnValueOnce(estimate.promise);
      await fireEvent.click(getByRole("button", { name: "Max" }));
      await meanwhile();
      estimate.resolve(withdrawalGas);
      await new Promise((resolve) => setTimeout(resolve, 0));
      await tick();
    };

    await withdraw(container);
    await askMaxThen(() =>
      fireEvent.input(amount, { target: { value: "1.5" } }),
    );

    expect(amount).toHaveValue("1.5");

    await askMaxThen(() => rerender({ unshieldedAccount: {} }));

    expect(amount).toHaveValue("1.5");

    await askMaxThen(() =>
      fireEvent.click(getByRole("button", { name: "Swap From and To" })),
    );

    expect(getDirection(container)).toStrictEqual(["duskDs", "duskEvm"]);
    expect(amount).toHaveValue("1.5");
  });

  it("should show the most a withdrawal's fee can be, and when it can be proved and claimed on Dusk, before it is sent", async () => {
    const { container, getByRole } = render(Bridge, baseProps);

    await withdraw(container);
    await fireEvent.input(getByRole("textbox"), { target: { value: "2.5" } });
    await fireEvent.click(getByRole("button", { name: "Review" }));

    // Its gas limit, a fifth over the 138,463 estimated, at twice the base
    // fee and the tip; the L1 fee and a Lux; and the operator fee at that limit:
    // 0.027398298591692779 DUSK, rounded up. Not the gas at its price alone,
    // "0.0014".
    await vi.waitFor(() =>
      expect(amountOf(container, /fee/i)).toBe("0.0274 DUSK"),
    );
    expect(amountOf(container, /^amount$/i)).toBe("2.5 DUSK");
    expect(termOf(container, /fee/i)).toMatch(/\bup to\b/i);
    expect(termOf(container, /fee/i)).not.toMatch(/\babout\b/i);

    // Prove about 30 minutes after sending, then claim 7 days after
    // proving: never before.
    const next = container.querySelector(".banner__title");

    expect(next).toHaveTextContent(
      /\bclaim (?:about )?7 days after (?:you )?prov(?:e|ing)\b/i,
    );
    expect(next).toHaveTextContent(
      /\bprove (?:about )?30 minutes after sending\b/i,
    );
  });

  it("should show the amount, the network fee and the total when reviewing a deposit", async () => {
    const { container, getByRole } = render(Bridge, baseProps);

    await fireEvent.input(getByRole("textbox"), { target: { value: "2.5" } });
    await fireEvent.click(getByRole("button", { name: "Review" }));

    // The amount, and the fee and the total, each at most, each under its
    // own label.
    expect(amountOf(container, /^amount$/i)).toBe("2.5 DUSK");
    expect(amountOf(container, /^fee up to$/i)).toBe("0.02 DUSK");
    expect(amountOf(container, /^total\b/i)).toBe("2.52 DUSK");
    expect(termOf(container, /fee/i)).toBe("Fee up to");
    expect(termOf(container, /total/i)).toMatch(/\bup to\b/i);
    // From this public account to the connected DuskEVM account, through the
    // contract the network's file names, shown shortened.
    expect(addressOf(container, /^from$/i)).toBe(PAID);
    expect(addressOf(container, /^to$/i)).toBe(CONNECTED.address);
    // The named contract under Details, closed: reference, not a step.
    const details = /** @type {HTMLDetailsElement} */ (
      container.querySelector("details.route-review__details")
    );

    expect(details.open).toBe(false);
    expect(fieldOf(details, /^contract$/i)).toHaveTextContent(
      /(^|\s)2257e5…a1b31d$/,
    );
    // One button sends it, and under it, that it can't be undone.
    const bridge = getByRole("button", { name: "Bridge 2.5 DUSK" });

    expect(bridge.nextElementSibling).toHaveTextContent(/^Can't be undone\.$/);
  });

  it("should take new default gas, as the node's price, until the review", async () => {
    const { container, getByRole, rerender } = render(Bridge, baseProps);
    const { gasLimit } = baseProps.gasSettings;

    await rerender({ gasSettings: { gasLimit, gasPrice: 3n } });
    await fireEvent.input(getByRole("textbox"), { target: { value: "2.5" } });
    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(amountOf(container, /fee/i)).toBe("0.06 DUSK");

    // Not while reviewing: the fee reviewed is the fee sent.
    await rerender({ gasSettings: { gasLimit, gasPrice: 5n } });

    expect(amountOf(container, /fee/i)).toBe("0.06 DUSK");
  });

  it("should show the fee of the withdrawal reviewed last, whichever estimate comes back last", async () => {
    const { container, getByRole, queryByRole, rerender } = render(
      Bridge,
      baseProps,
    );

    /** @type {PromiseWithResolvers<bigint>[]} */
    const estimates = [];

    estimateGas.mockImplementation(() => {
      /** @type {PromiseWithResolvers<bigint>} */
      const estimate = Promise.withResolvers();

      estimates.push(estimate);

      return estimate.promise;
    });

    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await tick();
    };

    await withdraw(container);
    await fireEvent.input(getByRole("textbox"), { target: { value: "2.5" } });

    // The same amount reviewed twice: the first estimate comes back last.
    await fireEvent.click(getByRole("button", { name: "Review" }));
    await fireEvent.click(getByRole("button", { name: "Back" }));
    await fireEvent.click(getByRole("button", { name: "Review" }));
    estimates[1].resolve(200_000n);
    await settle();
    estimates[0].resolve(100_000n);
    await settle();

    // 200,000 gas: the most at a limit of 240,000.
    expect(amountOf(container, /fee/i)).toBe("0.0387 DUSK");

    // The profile's balances read again while the estimate runs: the same
    // withdrawal, and its fee.
    await fireEvent.click(getByRole("button", { name: "Back" }));
    await fireEvent.click(getByRole("button", { name: "Review" }));
    await rerender({ unshieldedAccount: {} });
    estimates[2].resolve(300_000n);
    await settle();

    expect(amountOf(container, /fee/i)).toBe("0.0571 DUSK");

    // Another profile while the estimate runs: the review closes, for one to
    // that profile's account, and the fee that comes back for it is for none.
    await fireEvent.click(getByRole("button", { name: "Back" }));
    await fireEvent.click(getByRole("button", { name: "Review" }));
    await rerender({
      unshieldedAccount: {},
      unshieldedAddress:
        "u1PkM8xGkbjkgxQ4Dfy6nrkxheCwJtR5rkBTv2iZbThUyvRg3McBfJQeehP1RKNjnqTibwJHAGoZS2xyZ3YyyWbrByhQPFo11jzQPMhpNNNRiqM4YjK6jBHHe8B6zgz7NRA",
    });
    estimates[3].resolve(400_000n);
    await settle();

    expect(queryByRole("heading", { name: "Review" })).toBeNull();
    expect(getByRole("button", { name: "Review" })).toBeEnabled();
  });

  it("should show only the amount when reviewing a withdrawal whose fee can't be estimated", async () => {
    estimateGas.mockRejectedValue(new Error("RPC unavailable"));
    getGasPrice.mockImplementation(() => {
      throw new Error("Chain not configured");
    });

    const { container, getByRole } = render(Bridge, baseProps);

    await withdraw(container);
    await fireEvent.input(getByRole("textbox"), { target: { value: "2.5" } });
    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(amountOf(container, /^amount$/i)).toBe("2.5 DUSK");
    expect(amountOf(container, /fee/i)).toBeUndefined();
    // With no fee, no total.
    expect(amountOf(container, /total/i)).toBeUndefined();
  });

  it("should close an open review whose amount a maximum asked for before it changes, never sending what wasn't reviewed", async () => {
    settingsStore.update((store) => ({ ...store, hideBalances: true }));

    const { container, getByLabelText, getByRole, queryByRole } = render(
      Bridge,
      baseProps,
    );
    /** @type {PromiseWithResolvers<bigint>} */
    const estimate = Promise.withResolvers();

    await withdraw(container);
    await fireEvent.input(getByLabelText("Amount"), { target: { value: "1" } });

    // Max, then Review before its fee is estimated.
    estimateGas.mockReturnValueOnce(estimate.promise);
    await fireEvent.click(getByRole("button", { name: "Max" }));
    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(getByRole("button", { name: "Bridge 1 DUSK" })).toBeInTheDocument();

    estimate.resolve(withdrawalGas);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await tick();

    // The review of 1 DUSK closed: nothing on it sends another amount.
    expect(queryByRole("button", { name: /^Bridge\b/ })).toBeNull();
    expect(queryByRole("heading", { name: "Review" })).toBeNull();
  });

  it("should show the public balance, the deposit on its way and the review's amounts while balances are hidden: the Bridge is a flow the person started", async () => {
    pendingDepositAmountLux.mockReturnValue(1_500_000_000n);
    settingsStore.update((store) => ({ ...store, hideBalances: true }));

    const { container, getByRole } = render(Bridge, baseProps);

    // The public balance's 1,000 DUSK, and the 1.5 on its way.
    expect(container).toHaveTextContent(/(^|\s)1,000 DUSK/);
    expect(container).toHaveTextContent(/\+ 1\.5 DUSK on its way/);

    await fireEvent.input(getByRole("textbox"), { target: { value: "2.5" } });
    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(amountOf(container, /^amount$/i)).toBe("2.5 DUSK");
    expect(amountOf(container, /fee/i)).toBe("0.02 DUSK");
    expect(amountOf(container, /total/i)).toBe("2.52 DUSK");
  });

  it("should say what stops a review on the card's one button", async () => {
    const { getByRole } = render(Bridge, baseProps);
    const amount = getByRole("textbox");

    expect(getByRole("button", { name: "Enter an amount" })).toBeDisabled();

    await fireEvent.input(amount, { target: { value: "5000" } });

    expect(getByRole("button", { name: "Not enough DUSK" })).toBeDisabled();
    expect(getByRole("alert")).toBeInTheDocument();

    await fireEvent.input(amount, { target: { value: "2.5" } });

    expect(getByRole("button", { name: "Review" })).toBeEnabled();
  });

  it("should pick the networks from lists, as the network's routes go", async () => {
    // Testnet's routes to its BSC test chain stopped.
    setNodeNetwork(routesStopped(networks.testnet));

    const { container, getByRole } = render(Bridge, baseProps);

    await fireEvent.click(
      getByRole("button", { name: "From: Dusk. Choose the network" }),
    );

    // A route that isn't running: listed, and not picked.
    expect(getByRole("option", { name: /BSC test chain/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );

    await fireEvent.click(getByRole("option", { name: /DuskEVM/ }));

    expect(getDirection(container)).toStrictEqual(["duskEvm", "duskDs"]);
  });

  it("should leave the review for the form when the EVM wallet disconnects", async () => {
    const { getByRole, queryByRole } = render(Bridge, baseProps);

    await fireEvent.input(getByRole("textbox"), { target: { value: "2.5" } });
    await fireEvent.click(getByRole("button", { name: "Review" }));

    expect(getByRole("button", { name: "Bridge 2.5 DUSK" })).toBeEnabled();

    /** @type {import("svelte/store").Writable<any>} */ (account).set({
      isConnected: false,
    });
    await tick();

    expect(queryByRole("button", { name: "Bridge 2.5 DUSK" })).toBeNull();
    expect(
      getByRole("button", { name: "Connect a DuskEVM wallet" }),
    ).toBeEnabled();
  });
});

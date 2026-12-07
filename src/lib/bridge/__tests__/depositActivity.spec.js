import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ chainId: 5678 }));

vi.mock("#lib/web3/walletConnection.js", () => ({
  duskEvm: { id: mocks.chainId },
}));

import {
  getRememberedDepositActivity,
  hydrateDepositActivity,
  pendingDepositAmountLux,
  rememberDepositTransaction,
  updateDepositTransaction,
} from "#lib/bridge/depositActivityStorage.js";
import {
  depositStageBadge,
  depositStageLabel,
  depositStageMessage,
  depositStageProgress,
  isDepositDelayed,
  isDepositStalled,
} from "#lib/bridge/depositLifecycle.js";

const account = "0x2222222222222222222222222222222222222222";
const otherAccount = "0x3333333333333333333333333333333333333333";
const depositHash = "44".repeat(32);
const otherHash = "55".repeat(32);
/** @type {`0x${string}`} */
const l1TransactionHash = `0x${"77".repeat(32)}`;

describe("DuskEVM deposit activity", () => {
  beforeEach(() => {
    localStorage.clear();
    hydrateDepositActivity();
  });

  it("persists deposits by destination account and preserves their amounts", () => {
    rememberDepositTransaction(`0x${depositHash}`, {
      account,
      amountLux: 2_500_000_000n,
      amountWei: 2_500_000_000_000_000_000n,
      createdAt: 1_000,
    });
    rememberDepositTransaction(otherHash, {
      account: otherAccount,
      amountLux: 1_000_000_000n,
      amountWei: 1_000_000_000_000_000_000n,
      createdAt: 2_000,
    });

    expect(getRememberedDepositActivity(account)).toEqual([
      expect.objectContaining({
        account,
        amountLux: "2500000000",
        amountWei: "2500000000000000000",
        createdAt: 1_000,
        stage: "l1_pending",
        transactionHash: depositHash,
      }),
    ]);
    expect(getRememberedDepositActivity(otherAccount)).toHaveLength(1);
  });

  it("keeps native Dusk and canonical adapter transaction hashes separate", () => {
    rememberDepositTransaction(depositHash, { account });
    updateDepositTransaction(depositHash, { l1TransactionHash });

    expect(getRememberedDepositActivity(account)[0]).toEqual(
      expect.objectContaining({
        l1TransactionHash,
        transactionHash: depositHash,
      }),
    );
  });

  it("counts only nonterminal deposits as incoming DuskEVM balance", () => {
    rememberDepositTransaction(depositHash, {
      account,
      amountLux: 2_500_000_000n,
    });
    rememberDepositTransaction(otherHash, {
      account,
      amountLux: 1_000_000_000n,
    });

    expect(pendingDepositAmountLux(account)).toBe(3_500_000_000n);

    updateDepositTransaction(depositHash, { stage: "completed" });
    expect(pendingDepositAmountLux(account)).toBe(1_000_000_000n);

    updateDepositTransaction(otherHash, {
      failureLayer: "l1",
      stage: "failed",
    });
    expect(pendingDepositAmountLux(account)).toBe(0n);
  });

  it("retains the last canonical state when tracking is temporarily unavailable", () => {
    rememberDepositTransaction(depositHash, { account });
    updateDepositTransaction(depositHash, {
      l1BlockHeight: "42",
      l2TransactionHash: `0x${"66".repeat(32)}`,
      stage: "l2_pending",
    });
    updateDepositTransaction(depositHash, {
      trackingError: "RPC unavailable",
    });

    expect(getRememberedDepositActivity(account)[0]).toEqual(
      expect.objectContaining({
        l1BlockHeight: "42",
        stage: "l2_pending",
        trackingError: "RPC unavailable",
      }),
    );
  });

  it("moves the progress timestamp only when the bridge state advances", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    rememberDepositTransaction(depositHash, { account });

    vi.setSystemTime(2_000);
    updateDepositTransaction(depositHash, { trackingError: "RPC unavailable" });
    expect(getRememberedDepositActivity(account)[0].progressedAt).toBe(1_000);

    vi.setSystemTime(3_000);
    updateDepositTransaction(depositHash, {
      l1TransactionHash,
      stage: "l2_pending",
    });
    expect(getRememberedDepositActivity(account)[0].progressedAt).toBe(3_000);

    vi.useRealTimers();
  });

  it("presents pending, delayed, and layer-specific failure states", () => {
    const pending = {
      createdAt: Date.now(),
      l1ConfirmedAt: Date.now(),
      stage: "l2_pending",
    };
    const pendingForDelay = {
      createdAt: 1_000,
      l1ConfirmedAt: 300_000,
      stage: "l2_pending",
    };

    // On its way, at the second step.
    expect(depositStageBadge(pending)).toBe("warning");
    expect(depositStageProgress(pending)).toBe(2);
    expect(isDepositDelayed(pendingForDelay, 599_999)).toBe(false);
    expect(isDepositDelayed(pendingForDelay, 600_000)).toBe(true);
    expect(
      isDepositStalled(
        { createdAt: 1_000, progressedAt: 1_000, stage: "l1_pending" },
        1_801_000,
      ),
    ).toBe(true);
    // A stalled deposit is said to be delayed, at the step it stalled at.
    const stalled = {
      createdAt: Date.now() - 1_800_000,
      progressedAt: Date.now() - 1_800_000,
      stage: "l1_pending",
    };

    expect(depositStageLabel(stalled)).toMatch(/delayed/i);
    expect(depositStageBadge(stalled)).toBe("warning");
    expect(depositStageProgress(stalled)).toBe(1);
    expect(
      isDepositDelayed({ createdAt: 1_000, stage: "l2_pending" }, 301_000),
    ).toBe(true);
    // Failed on Dusk, it never entered the bridge. Failed on DuskEVM, it
    // did: it's never to be sent again, and recovery is asked for.
    const failedOn = (/** @type {string} */ failureLayer) => ({
      failureLayer,
      stage: "failed",
      statusMessage: "Low-level SDK failure",
    });

    expect(depositStageBadge(failedOn("l1"))).toBe("error");
    expect(depositStageProgress(failedOn("l1"))).toBe(1);
    expect(depositStageMessage(failedOn("l1"))).toMatch(
      /did not enter the bridge/i,
    );
    expect(depositStageMessage(failedOn("l1"))).not.toMatch(/recovery/i);
    expect(depositStageBadge(failedOn("l2"))).toBe("error");
    expect(depositStageProgress(failedOn("l2"))).toBe(2);
    expect(depositStageMessage(failedOn("l2"))).toMatch(/don't send it again/i);
    expect(depositStageMessage(failedOn("l2"))).toMatch(/recovery/i);
  });
});

import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { get } from "svelte/store";
import {
  AccountSyncer,
  Bookkeeper,
  Bookmark,
  Gas,
  Network,
  ProfileGenerator,
  Transfer,
} from "@dusk/w3sper";

import { stakeInfo } from "#lib/mock-data/index.js";
import {
  activityFor,
  clearActivityStore,
  noteSentOutcome,
  stopActivity,
} from "#lib/activity/index.js";
import { encodeDepositArgs } from "@dusk-network/networks/duskevm";
import {
  getVerifiedName,
  keepVerifiedName,
} from "#lib/dusk-domains/verifiedNames.js";

import {
  deleteLocalTransactions,
  listLocalTransactions,
  putLocalTransaction,
} from "#lib/activity/activityStore.js";
import { unconfirmedHash } from "#lib/transactions/index.js";
import WalletTreasury from "#lib/wallet-treasury/index.js";
import {
  keptMigrations,
  rememberMigration,
} from "#lib/bridge/migrationActivity.js";
import { listContacts, saveContact } from "#lib/contacts/index.js";
import { generateMnemonic, getSeedFromMnemonic } from "#lib/wallet/index.js";
import { WalletChangedError } from "#lib/errors/index.js";

import { networkStore, settingsStore, walletStore } from "..";
import { setNetworkReach } from "../networkReach";

const VITE_SYNC_INTERVAL = import.meta.env.VITE_SYNC_INTERVAL;

const history = vi.hoisted(() => ({
  session: {
    forgetSent: vi.fn(async () => {}),
    notesSynced: vi.fn(),
    recordSent: vi.fn(async () => {}),

    /** @type {ActivityRow[]} */
    rows: [],
    start: vi.fn(async () => {}),
  },
}));

const emptyActivity = {
  complete: false,
  error: null,
  hasMore: false,
  loaded: false,
  rows: [],
  syncing: false,
};

/** The history the wallet shows, as the test sets it. */
const shown = vi.hoisted(() => ({
  /** @type {import("svelte/store").Writable<any>} */
  state: /** @type {any} */ (null),
}));

vi.mock("#lib/activity/index.js", async (importOriginal) => {
  const { writable } = await import("svelte/store");

  shown.state = writable({ loaded: false, rows: [] });

  return {
    .../** @type {typeof import("#lib/activity/index.js")} */ (
      await importOriginal()
    ),
    activityFor: vi.fn(() => history.session),
    activityState: { subscribe: shown.state.subscribe },
    clearActivityStore: vi.fn(async () => {}),
    currentActivity: vi.fn(() => history.session),
    getShieldedHistory: vi.fn(async () => ({ entries: [] })),
    noteSentOutcome: vi.fn(async () => {}),
    stopActivity: vi.fn(),
  };
});

describe("Wallet store", async () => {
  const AUTO_SYNC_INTERVAL = !isNaN(Number(VITE_SYNC_INTERVAL))
    ? Number(VITE_SYNC_INTERVAL)
    : 5 * 60 * 1000;

  const cachedBalance = {
    shielded: {
      spendable: 10n,
      value: 5n,
    },
    unshielded: {
      nonce: 3n,
      value: 4n,
    },
  };
  const cachedStakeInfo = {
    amount: {
      eligibility: 123n,
      locked: 456n,
      get total() {
        return this.value + this.locked;
      },
      value: 100n,
    },
    faults: 10,
    hardFaults: 2,
    nonce: 5n,
    reward: 56789n,
  };
  const shielded = {
    spendable: 400000000000000n,
    value: 1026179647718621n,
  };
  const unshielded = {
    nonce: 1234n,
    value: shielded.value / 2n,
  };
  const minimumStake = 1_000_000_000_000n;

  vi.spyOn(Bookkeeper.prototype, "minimumStake", "get").mockResolvedValue(
    minimumStake,
  );

  /** @type {import("vitest").Mock<typeof setTimeout>} */
  let setTimeoutSpy;

  /** @type {import("vitest").Mock<typeof clearTimeout>} */
  let clearTimeoutSpy;

  const abortControllerSpy = vi.spyOn(AbortController.prototype, "abort");
  const balanceSpy = vi
    .spyOn(Bookkeeper.prototype, "balance")
    .mockImplementation(async (identifier) => {
      return ProfileGenerator.typeOf(identifier.toString()) === "address"
        ? shielded
        : unshielded;
    });

  const stakeInfoSpy = vi
    .spyOn(Bookkeeper.prototype, "stakeInfo")
    .mockImplementation(async () => stakeInfo);

  const getCachedBalanceSpy = vi
    .spyOn(WalletTreasury.prototype, "getCachedBalance")
    .mockResolvedValue(cachedBalance);
  const setCachedBalanceSpy = vi
    .spyOn(WalletTreasury.prototype, "setCachedBalance")
    .mockResolvedValue(undefined);
  const getCachedStakeInfoSpy = vi
    .spyOn(WalletTreasury.prototype, "getCachedStakeInfo")
    .mockResolvedValue(cachedStakeInfo);
  const setCachedStakeInfoSpy = vi
    .spyOn(WalletTreasury.prototype, "setCachedStakeInfo")
    .mockResolvedValue(undefined);
  const setProfilesSpy = vi.spyOn(WalletTreasury.prototype, "setProfiles");
  const treasuryResetSpy = vi.spyOn(WalletTreasury.prototype, "reset");
  const treasuryUpdateSpy = vi.spyOn(WalletTreasury.prototype, "update");
  const cacheClearSpy = vi.spyOn(WalletTreasury.prototype, "clearCache");

  vi.spyOn(networkStore, "checkBlock").mockResolvedValue(true);
  vi.spyOn(networkStore, "getBlockHashByHeight").mockResolvedValue(
    "some-block-hash",
  );
  vi.spyOn(networkStore, "getLastFinalizedBlockHeight").mockResolvedValue(121n);

  const seed = getSeedFromMnemonic(generateMnemonic());
  const profileGenerator = new ProfileGenerator(async () => seed);
  const defaultProfile = await profileGenerator.default;

  const initialState = {
    balance: {
      shielded: {
        spendable: 0n,
        value: 0n,
      },
      unshielded: {
        nonce: 0n,
        value: 0n,
      },
    },
    balanceRead: false,
    balanceReadAt: null,
    balanceReadFailed: false,
    currentProfile: null,
    initialized: false,
    minimumStake: 0n,
    pendingStakes: [],
    profiles: [],
    stakeInfo: {
      amount: null,
      faults: 0,
      hardFaults: 0,
      reward: 0n,
    },
    stakeReadAt: null,
    stakeReadFailed: false,
    syncStatus: {
      error: null,
      from: 0n,
      isInProgress: false,
      last: 0n,
      progress: 0,
    },
    walletKey: "",
    wallets: [],
  };

  beforeEach(async () => {
    vi.useFakeTimers();

    setTimeoutSpy = vi.spyOn(window, "setTimeout");
    clearTimeoutSpy = vi.spyOn(window, "clearTimeout");

    await vi.runOnlyPendingTimersAsync();

    vi.clearAllTimers();
    vi.clearAllMocks();
  });

  afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllTimers();
  });

  describe("Initialization and sync", () => {
    it("should expose a method to initialize the store with a `ProfileGenerator` instance", async () => {
      history.session.notesSynced.mockClear();

      await walletStore.init(profileGenerator);

      const state = get(walletStore);

      expect(state.balance).toStrictEqual(cachedBalance);
      expect(state.currentProfile).toBe(defaultProfile);
      expect(state.initialized).toBe(true);
      expect(state.minimumStake).toBe(minimumStake);
      expect(state.stakeInfo).toStrictEqual(cachedStakeInfo);
      expect(state.syncStatus).toStrictEqual({
        error: null,
        from: 0n,
        isInProgress: true,
        last: 0n,
        progress: 0,
      });

      // Check that we have exactly 2 profiles
      expect(state.profiles).toHaveLength(2);
      expect(state.profiles[0]).toBe(defaultProfile);
      expect(state.profiles[1]).toBeDefined();

      expect(getCachedBalanceSpy).toHaveBeenCalledTimes(1);
      expect(getCachedBalanceSpy).toHaveBeenCalledWith(defaultProfile);
      expect(getCachedStakeInfoSpy).toHaveBeenCalledTimes(1);
      expect(getCachedStakeInfoSpy).toHaveBeenCalledWith(defaultProfile);

      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);

      const finalState = get(walletStore);
      expect(finalState.balance).toStrictEqual({ shielded, unshielded });
      expect(finalState.currentProfile).toBe(defaultProfile);
      expect(finalState.initialized).toBe(true);
      expect(finalState.minimumStake).toBe(minimumStake);
      expect(finalState.stakeInfo).toStrictEqual(stakeInfo);
      expect(finalState.syncStatus).toStrictEqual({
        error: null,
        from: 0n,
        isInProgress: false,
        last: 0n,
        progress: 0,
      });

      // Check that we still have exactly 2 profiles
      expect(finalState.profiles).toHaveLength(2);

      // The notes are synced: the history is told, for its shielded side.
      expect(history.session.notesSynced).toHaveBeenCalledTimes(1);
      expect(finalState.profiles[0]).toBe(defaultProfile);
      expect(finalState.profiles[1]).toBeDefined();

      expect(setProfilesSpy).toHaveBeenCalledTimes(1);
      expect(setProfilesSpy.mock.calls[0][0]).toHaveLength(2);
      expect(setProfilesSpy.mock.calls[0][0][0]).toBe(defaultProfile);
      expect(setProfilesSpy.mock.invocationCallOrder[0]).toBeLessThan(
        treasuryUpdateSpy.mock.invocationCallOrder[0],
      );
      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(1);
      expect(balanceSpy).toHaveBeenCalledTimes(2);
      expect(balanceSpy).toHaveBeenNthCalledWith(1, defaultProfile.address);
      expect(balanceSpy).toHaveBeenNthCalledWith(2, defaultProfile.account);
      expect(stakeInfoSpy).toHaveBeenCalledTimes(1);
      expect(stakeInfoSpy).toHaveBeenCalledWith(defaultProfile.account);
      expect(balanceSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
        treasuryUpdateSpy.mock.invocationCallOrder[0],
      );
      expect(stakeInfoSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
        treasuryUpdateSpy.mock.invocationCallOrder[0],
      );
      expect(setCachedBalanceSpy).toHaveBeenCalledTimes(1);
      expect(setCachedBalanceSpy).toHaveBeenCalledWith(defaultProfile, {
        readAt: expect.any(Number),
        shielded: await balanceSpy.mock.results[0].value,
        unshielded: await balanceSpy.mock.results[1].value,
      });
      expect(setCachedStakeInfoSpy).toHaveBeenCalledTimes(1);
      expect(setCachedStakeInfoSpy).toHaveBeenCalledWith(defaultProfile, {
        ...(await stakeInfoSpy.mock.results[0].value),
        readAt: expect.any(Number),
      });
      expect(setCachedBalanceSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
        balanceSpy.mock.invocationCallOrder[1],
      );
      expect(setCachedStakeInfoSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
        stakeInfoSpy.mock.invocationCallOrder[0],
      );

      // Connecting's own timeout, as it connected, and the wallet store's two.
      expect(clearTimeoutSpy).toHaveBeenCalledTimes(3);

      /**
       * The first call is caused by the timeout in the network
       * connect, so we check the last call, that is the one
       * made in the wallet store.
       */
      expect(setTimeoutSpy).toHaveBeenCalledTimes(2);
      expect(clearTimeoutSpy.mock.invocationCallOrder.at(-1)).toBeLessThan(
        setTimeoutSpy.mock.invocationCallOrder[1],
      );

      await vi.advanceTimersByTimeAsync(1);
      await vi.runOnlyPendingTimersAsync();

      // auto sync started - check that we have 2 profiles and sync is in progress
      const autoSyncState = get(walletStore);
      expect(autoSyncState.profiles).toHaveLength(2);
      expect(autoSyncState.profiles[0]).toBe(defaultProfile);
      expect(autoSyncState.profiles[1]).toBeDefined();
      expect(autoSyncState.syncStatus.isInProgress).toBe(true);

      walletStore.reset();
      expect(get(walletStore)).toStrictEqual(initialState);

      await vi.runOnlyPendingTimersAsync();
    });

    it("should retain the initialized identity when background sync fails", async () => {
      const error = new Error("Preflight failed");
      settingsStore.update((settings) => ({ ...settings, userId: "" }));
      const cachedSyncInfo = vi
        .spyOn(WalletTreasury.prototype, "getCachedSyncInfo")
        .mockRejectedValueOnce(error);
      try {
        await walletStore.init(profileGenerator);
        await vi.waitFor(() => {
          expect(get(walletStore).syncStatus).toMatchObject({
            error,
            isInProgress: false,
          });
          expect(get(settingsStore).userId).toBe(
            defaultProfile.address.toString(),
          );
        });
      } finally {
        cachedSyncInfo.mockRestore();
        walletStore.reset();
      }
    });

    it("should open the wallet's contacts as it unlocks, and close them as it locks", async () => {
      const account =
        "zTsZq814KfWUAQujzjBchbMEvqA1FiKBUakMCtAc2zCa74h9YVz4a2roYwS7LHDHeBwS1aap4f3GYhQBrxroYgsBcE4FJdkUbvpSD5LVXY6JRXNgMXgk6ckTPJUFKoHybff";

      /** Unlocks the wallet, and lets its sync end. */
      const unlock = async (/** @type {any} */ generator) => {
        await walletStore.init(generator);
        await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);
        vi.clearAllTimers();
      };

      await unlock(profileGenerator);

      const shop = saveContact({ address: account, name: "Shop" });

      walletStore.reset();

      expect(listContacts()).toStrictEqual([]);
      expect(() => saveContact({ address: account, name: "Bob" })).toThrow();

      await unlock(profileGenerator);

      expect(listContacts()).toStrictEqual([shop]);

      // One that doesn't give its seed opens none, and unlocks all the same.
      const noSeed = {
        default: Promise.resolve(defaultProfile),
        next: vi.fn().mockResolvedValue(defaultProfile),
      };

      await unlock(noSeed);

      expect(get(walletStore).initialized).toBe(true);
      expect(listContacts()).toStrictEqual([]);

      walletStore.reset();
      await vi.runOnlyPendingTimersAsync();
    });

    it("should keep the contacts closed when an unlock is cancelled while its seed is read", async () => {
      const seedRead = Promise.withResolvers();
      const seedFrom = vi
        .spyOn(ProfileGenerator, "seedFrom")
        .mockReturnValueOnce(seedRead.promise);

      try {
        const unlocking = walletStore.init(profileGenerator);

        await vi.waitFor(() => expect(seedFrom).toHaveBeenCalled());
        walletStore.reset();
        seedRead.resolve(seed);
        await unlocking;

        expect(get(walletStore).initialized).toBe(false);
        expect(() =>
          saveContact({
            address: defaultProfile.account.toString(),
            name: "A",
          }),
        ).toThrow();
      } finally {
        seedFrom.mockRestore();
        walletStore.reset();
      }
    });

    it("should not publish profiles from an initialization reset before it completes", async () => {
      const pendingProfile = Promise.withResolvers();
      const delayedGenerator = {
        default: pendingProfile.promise,
        next: vi.fn().mockResolvedValue(defaultProfile),
      };

      // @ts-expect-error The delayed generator models the required interface.
      const initPromise = walletStore.init(delayedGenerator);

      walletStore.reset();
      pendingProfile.resolve(defaultProfile);
      await initPromise;

      expect(get(walletStore)).toStrictEqual(initialState);
      expect(setProfilesSpy).not.toHaveBeenCalled();
    });
  });

  describe("Automatic sync", () => {
    /**
     * Hides the page, or shows it again, as a browser does with a tab.
     *
     * @param {boolean} hidden
     */
    const setHidden = (hidden) => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => (hidden ? "hidden" : "visible"),
      });
      document.dispatchEvent(new Event("visibilitychange"));
    };

    afterEach(async () => {
      // @ts-ignore The own property set above, over jsdom's own.
      delete document.visibilityState;
      walletStore.reset();
      await vi.runOnlyPendingTimersAsync();
    });

    it("should pause while the page is hidden, and sync once when it shows again", async () => {
      await walletStore.init(profileGenerator);
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);

      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(1);
      expect(get(walletStore).syncStatus.isInProgress).toBe(false);

      treasuryUpdateSpy.mockClear();
      balanceSpy.mockClear();

      // Hidden for three intervals: nothing is read.
      setHidden(true);
      await vi.advanceTimersByTimeAsync(3 * AUTO_SYNC_INTERVAL);

      expect(treasuryUpdateSpy).not.toHaveBeenCalled();
      expect(balanceSpy).not.toHaveBeenCalled();

      // Shown again: one sync, at once, and the balances read after it.
      setHidden(false);
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);

      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(1);
      expect(balanceSpy).toHaveBeenCalledTimes(2);
      expect(get(walletStore).syncStatus.isInProgress).toBe(false);

      // Then every interval again while it shows.
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL);

      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(2);
    });

    it("should try again by itself ten seconds after a sync failed, while the page shows, until one gets through", async () => {
      const offline = new TypeError("Failed to fetch");

      treasuryUpdateSpy
        .mockRejectedValueOnce(offline)
        .mockRejectedValueOnce(offline)
        .mockResolvedValueOnce(undefined);

      await walletStore.init(profileGenerator);
      await vi.waitFor(() =>
        expect(get(walletStore).syncStatus.error).toBe(offline),
      );

      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(1);

      // The second try, ten seconds on, fails too: it says so still.
      await vi.advanceTimersByTimeAsync(9_000);

      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1_000);

      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(2);
      expect(get(walletStore).syncStatus.error).toBe(offline);

      // Hidden, it waits for the page to show.
      setHidden(true);
      await vi.advanceTimersByTimeAsync(60_000);

      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(2);

      balanceSpy.mockClear();
      setHidden(false);

      // The third, as it shows, gets through: no error, the balances read
      // again, and the automatic sync's interval from then on.
      await vi.waitFor(() => expect(balanceSpy).toHaveBeenCalled());

      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(3);
      expect(get(walletStore).syncStatus.error).toBeNull();

      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL / 2);

      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(3);
    });

    it("should not sync once shown after the wallet was locked while hidden", async () => {
      await walletStore.init(profileGenerator);
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);
      setHidden(true);
      await vi.advanceTimersByTimeAsync(2 * AUTO_SYNC_INTERVAL);

      walletStore.reset();
      treasuryUpdateSpy.mockClear();
      setHidden(false);
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL);

      expect(treasuryUpdateSpy).not.toHaveBeenCalled();
      expect(get(walletStore)).toStrictEqual(initialState);
    });
  });

  describe("Abort sync", () => {
    beforeEach(async () => {
      walletStore.reset();

      await vi.runOnlyPendingTimersAsync();

      expect(get(walletStore)).toStrictEqual(initialState);

      await walletStore.init(profileGenerator);
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);

      vi.clearAllTimers();

      const currentState = get(walletStore);
      expect(currentState.profiles).toHaveLength(2);
      expect(currentState.profiles[0]).toBe(defaultProfile);
      expect(currentState.profiles[1]).toBeDefined();
      expect(currentState.initialized).toBe(true);
      expect(currentState.syncStatus.isInProgress).toBe(false);

      clearTimeoutSpy.mockClear();

      // somewhere else (dexie?) the abort is called already six times
      abortControllerSpy.mockClear();
      treasuryUpdateSpy.mockClear();
    });

    it("should expose a method to abort a sync that is in progress and set the current sync promise to `null` so that a new sync can be started", async () => {
      const syncResult = walletStore.sync().catch((error) => error);

      await vi.waitUntil(() => treasuryUpdateSpy.mock.calls.length === 1);

      walletStore.abortSync();

      expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);
      expect(abortControllerSpy).toHaveBeenCalledTimes(1);

      await vi.runAllTimersAsync();
      expect(await syncResult).toBeInstanceOf(Error);

      const { syncStatus } = get(walletStore);

      expect(syncStatus.isInProgress).toBe(false);
      expect(syncStatus.error).toBeInstanceOf(Error);

      walletStore.sync();

      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);

      const finalState = get(walletStore);
      expect(finalState.profiles).toHaveLength(2);
      expect(finalState.profiles[0]).toBe(defaultProfile);
      expect(finalState.profiles[1]).toBeDefined();
      expect(finalState.initialized).toBe(true);
      expect(finalState.syncStatus.isInProgress).toBe(false);

      walletStore.abortSync();

      await vi.runAllTimersAsync();
    });

    it("should abort during sync preflight without leaving the store busy", async () => {
      const pendingSyncInfo = Promise.withResolvers();
      cacheClearSpy.mockClear();
      const getCachedSyncInfoSpy = vi
        .spyOn(WalletTreasury.prototype, "getCachedSyncInfo")
        .mockReturnValueOnce(pendingSyncInfo.promise);

      try {
        const firstSync = walletStore.sync();

        await vi.waitUntil(() => getCachedSyncInfoSpy.mock.calls.length === 1);

        const secondSync = walletStore.sync();

        expect(getCachedSyncInfoSpy).toHaveBeenCalledTimes(1);
        expect(get(walletStore).syncStatus.isInProgress).toBe(true);

        walletStore.abortSync();
        vi.mocked(networkStore.checkBlock).mockResolvedValueOnce(false);
        pendingSyncInfo.resolve({
          block: { hash: "", height: 0n },
          bookmark: 0n,
          lastFinalizedBlockHeight: 0n,
        });

        const results = await Promise.allSettled([firstSync, secondSync]);
        expect(results).toEqual([
          { reason: new Error("Synchronization aborted"), status: "rejected" },
          { reason: new Error("Synchronization aborted"), status: "rejected" },
        ]);

        expect(treasuryUpdateSpy).not.toHaveBeenCalled();
        expect(cacheClearSpy).not.toHaveBeenCalled();
        expect(get(walletStore).syncStatus).toStrictEqual({
          error: expect.any(Error),
          from: 0n,
          isInProgress: false,
          last: 0n,
          progress: 0,
        });

        walletStore.sync();
        await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);

        expect(treasuryUpdateSpy).toHaveBeenCalledTimes(1);
        expect(get(walletStore).syncStatus).toStrictEqual(
          initialState.syncStatus,
        );

        walletStore.abortSync();
      } finally {
        getCachedSyncInfoSpy.mockRestore();
        cacheClearSpy.mockClear();
      }
    });

    it("should do nothing but stopping the auto-sync if there is no sync in progress", async () => {
      walletStore.abortSync();

      expect(abortControllerSpy).not.toHaveBeenCalled();
      expect(clearTimeoutSpy).toHaveBeenCalledTimes(1);

      await vi.runAllTimersAsync();
    });

    it("should remain reset when an aborted sync settles", async () => {
      const pendingUpdate = Promise.withResolvers();

      treasuryUpdateSpy.mockImplementationOnce(() => pendingUpdate.promise);

      const syncPromise = walletStore.sync();

      await vi.waitUntil(() => treasuryUpdateSpy.mock.calls.length === 1);

      treasuryResetSpy.mockClear();
      walletStore.reset();
      expect(get(walletStore)).toStrictEqual(initialState);
      expect(treasuryResetSpy).toHaveBeenCalledTimes(1);

      pendingUpdate.resolve(undefined);
      await expect(syncPromise).rejects.toThrow("Synchronization aborted");

      expect(get(walletStore)).toStrictEqual(initialState);
    });
  });

  describe("Balance refresh", () => {
    beforeEach(async () => {
      walletStore.reset();
      await vi.runOnlyPendingTimersAsync();
      await walletStore.init(profileGenerator);
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);
      vi.clearAllTimers();
      treasuryUpdateSpy.mockClear();
      balanceSpy.mockClear();
      setCachedBalanceSpy.mockClear();
    });

    it("should read the balances again after a sync, as after a send", async () => {
      const refreshed = walletStore.refreshBalance();

      await vi.waitUntil(() => balanceSpy.mock.calls.length === 2);
      await refreshed;

      expect(treasuryUpdateSpy).toHaveBeenCalledOnce();
      expect(balanceSpy).toHaveBeenNthCalledWith(2, defaultProfile.account);
      expect(balanceSpy.mock.invocationCallOrder[1]).toBeGreaterThan(
        treasuryUpdateSpy.mock.invocationCallOrder[0],
      );
      expect(setCachedBalanceSpy).toHaveBeenCalledOnce();
    });

    // Astra's: a profile switch, or a sync that failed, stamped what the
    // treasury already held as read just then; and a failed sync dropped,
    // from what's kept for after an unlock, when they were read last.
    it("should say the balances and the stake were read as the last sync that got through read them, not as a profile switch or a failed sync reads them again", async () => {
      const other = {
        account: { toString: () => "some-other-account" },
        address: { toString: () => "some-other-address" },
      };
      /**
       * Waits for `promise`, the timers running meanwhile.
       *
       * @param {Promise<unknown>} promise
       */
      const settled = async (promise) => {
        let isDone = false;

        promise.finally(() => {
          isDone = true;
        });
        await vi.waitUntil(() => isDone);

        return promise;
      };

      // @ts-expect-error we don't care for it to be a real profile
      get(walletStore).profiles.push(other);

      try {
        // A sync that gets through, begun at 10:00.
        const at1000 = new Date(2026, 10, 17, 10, 0).getTime();

        vi.setSystemTime(at1000);
        treasuryUpdateSpy.mockResolvedValueOnce(undefined);
        await settled(walletStore.refreshBalance());

        const readAt = /** @type {number} */ (get(walletStore).balanceReadAt);

        expect(readAt).toBeGreaterThanOrEqual(at1000);
        expect(readAt).toBeLessThan(at1000 + 60_000);
        expect(get(walletStore).stakeReadAt).toBe(readAt);

        // Another profile at 10:05: read from what that sync read.
        vi.setSystemTime(new Date(2026, 10, 17, 10, 5));
        setCachedBalanceSpy.mockClear();
        setCachedStakeInfoSpy.mockClear();
        // @ts-expect-error we don't care for it to be a real profile
        await settled(walletStore.setCurrentProfile(other));

        expect(get(walletStore)).toMatchObject({
          balanceReadAt: readAt,
          stakeReadAt: readAt,
        });
        expect(setCachedBalanceSpy).toHaveBeenCalledWith(
          other,
          expect.objectContaining({ readAt }),
        );
        expect(setCachedStakeInfoSpy).toHaveBeenCalledWith(
          other,
          expect.objectContaining({ readAt }),
        );

        // A sync that fails at 10:10: what that sync read still, kept so for
        // after an unlock.
        vi.setSystemTime(new Date(2026, 10, 17, 10, 10));
        setCachedBalanceSpy.mockClear();
        setCachedStakeInfoSpy.mockClear();
        treasuryUpdateSpy.mockRejectedValueOnce(new Error("Node unreachable"));
        await settled(walletStore.refreshBalance());

        expect(get(walletStore).syncStatus.error).not.toBeNull();
        expect(get(walletStore)).toMatchObject({
          balanceReadAt: readAt,
          stakeReadAt: readAt,
        });
        expect(setCachedBalanceSpy).toHaveBeenCalledWith(
          other,
          expect.objectContaining({ readAt }),
        );
        expect(setCachedStakeInfoSpy).toHaveBeenCalledWith(
          other,
          expect.objectContaining({ readAt }),
        );
      } finally {
        get(walletStore).profiles.pop();
      }
    });

    it("should show the balances and the stake read together, never one read with the other from before", async () => {
      const stakeRead = Promise.withResolvers();
      const freshStake = { ...stakeInfo, reward: 1n };
      const freshPublic = { ...unshielded, value: unshielded.value + 7n };

      stakeInfoSpy.mockReturnValueOnce(stakeRead.promise);
      balanceSpy
        .mockResolvedValueOnce(shielded)
        .mockResolvedValueOnce(freshPublic);

      const refreshed = walletStore.refreshBalance();

      await vi.waitUntil(() => balanceSpy.mock.calls.length === 2);
      await vi.advanceTimersByTimeAsync(0);

      // The public balance read waits for the stake.
      expect(get(walletStore).balance.unshielded).toStrictEqual(unshielded);

      stakeRead.resolve(freshStake);
      await refreshed;

      expect(get(walletStore).balance.unshielded).toStrictEqual(freshPublic);
      expect(get(walletStore).stakeInfo).toBe(freshStake);
    });

    it("should show what's read along with the balances in the same moment, as Sozu's position, holding them for it", async () => {
      const freshPublic = { ...unshielded, value: unshielded.value + 7n };
      const positionRead = Promise.withResolvers();
      /** @type {string[]} */
      const position = ["before"];
      /** @type {Array<[bigint, string]>} */
      const seen = [];
      const stopReading = walletStore.readWithBalances(async (profile) => {
        expect(profile).toBe(get(walletStore).currentProfile);
        await positionRead.promise;

        return () => {
          position[0] = "after";
        };
      });
      const stopSeeing = walletStore.subscribe(({ balance }) => {
        seen.push([balance.unshielded.value, position[0]]);
      });

      balanceSpy
        .mockResolvedValueOnce(shielded)
        .mockResolvedValueOnce(freshPublic);

      try {
        const refreshed = walletStore.refreshBalance();

        await vi.waitUntil(() => balanceSpy.mock.calls.length === 2);
        await vi.advanceTimersByTimeAsync(0);

        // The balances read wait for the position.
        expect(get(walletStore).balance.unshielded).toStrictEqual(unshielded);

        positionRead.resolve(undefined);
        await refreshed;

        expect(position[0]).toBe("after");
        expect(get(walletStore).balance.unshielded).toStrictEqual(freshPublic);
        // Never the new balance with the position from before.
        expect(seen).not.toContainEqual([freshPublic.value, "before"]);
      } finally {
        stopSeeing();
        stopReading();
      }
    });

    it("should show the newest read of the balances with what's read along it, never an older one's that comes back last, either half", async () => {
      const olderPublic = Promise.withResolvers();
      const olderPosition = Promise.withResolvers();
      const newerPublic = { ...unshielded, value: unshielded.value - 20n };
      /** @type {string[]} */
      const position = ["before"];
      // Each read's public balance and position, the older's answered last.
      const publicReads = [
        () => olderPublic.promise,
        async () => /** @type {any} */ (newerPublic),
      ];
      const alongReads = [
        () =>
          olderPosition.promise.then(() => () => {
            position[0] = "older";
          }),
        async () => () => {
          position[0] = "newer";
        },
      ];
      const balanceOf = balanceSpy.getMockImplementation();
      const stopReading = walletStore.readWithBalances(() =>
        /** @type {() => Promise<any>} */ (alongReads.shift())(),
      );

      balanceSpy.mockImplementation(async (identifier) =>
        ProfileGenerator.typeOf(identifier.toString()) === "address"
          ? shielded
          : /** @type {() => Promise<any>} */ (publicReads.shift())(),
      );

      try {
        /** Which of the two reads are done. */
        const done = { newer: false, older: false };

        walletStore.refreshBalance().then(() => {
          done.older = true;
        });
        await vi.waitUntil(() => publicReads.length === 1);
        walletStore.refreshBalance().then(() => {
          done.newer = true;
        });
        await vi.waitUntil(() => done.newer);

        expect(get(walletStore).balance.unshielded).toStrictEqual(newerPublic);
        expect(position[0]).toBe("newer");

        // The older read comes back now: neither half of it shows.
        olderPublic.resolve({ ...unshielded, value: unshielded.value + 100n });
        olderPosition.resolve(undefined);
        await vi.waitUntil(() => done.older);

        expect(get(walletStore).balance.unshielded).toStrictEqual(newerPublic);
        expect(position[0]).toBe("newer");
      } finally {
        stopReading();
        balanceSpy.mockImplementation(/** @type {any} */ (balanceOf));
      }
    });

    it("should say the balances couldn't be read, keeping what was read before, until a refresh reads them", async () => {
      vi.useRealTimers();

      const before = get(walletStore).balance;

      expect(get(walletStore).balanceReadFailed).toBe(false);

      // Before the wallet's first sync gets through, as with a silent node.
      balanceSpy.mockRejectedValueOnce(
        new Error("No balance found for the account with the given identifier"),
      );

      const failed = walletStore.refreshBalance();

      await vi.waitUntil(() => get(walletStore).balanceReadFailed);
      await failed;

      expect(get(walletStore).balance).toBe(before);

      // Tried again: read, it's said no more.
      const read = walletStore.refreshBalance();

      await vi.waitUntil(() => !get(walletStore).balanceReadFailed);
      await read;

      expect(get(walletStore).balance).toStrictEqual({ shielded, unshielded });
    });

    it("should say the balances may be out of date once a sync fails after one got through, with what it read then", async () => {
      vi.useRealTimers();

      // The treasury the wallet reads its public balance from, as it does.
      const treasury = /** @type {any} */ (setProfilesSpy.mock.contexts.at(-1));
      const balanceOf = balanceSpy.getMockImplementation();

      balanceSpy.mockImplementation(async (identifier) =>
        ProfileGenerator.typeOf(identifier.toString()) === "address"
          ? shielded
          : treasury.account(identifier),
      );

      try {
        // The sync as the wallet opened read the balances on the network.
        const read = await treasury.account(defaultProfile.account);

        expect(get(walletStore).syncStatus.error).toBeNull();
        expect(get(walletStore).balanceReadFailed).toBe(false);

        // Offline now: the sync can't reach the node for the balances.
        const offline = vi
          .spyOn(AccountSyncer.prototype, "balances")
          .mockRejectedValue(new TypeError("Failed to fetch"));

        try {
          await walletStore.refreshBalance();

          // What shows is what was read before, said to be so.
          expect(get(walletStore).syncStatus.error).toBeInstanceOf(TypeError);
          expect(get(walletStore).balance.unshielded).toStrictEqual(read);
          expect(get(walletStore).balanceReadFailed).toBe(true);
        } finally {
          offline.mockRestore();
        }

        // Back: read again, it's said no more.
        await walletStore.refreshBalance();

        expect(get(walletStore).balanceReadFailed).toBe(false);
      } finally {
        balanceSpy.mockImplementation(/** @type {any} */ (balanceOf));
      }
    });

    it("should say the stake couldn't be read, keeping what was read before, until a refresh reads it", async () => {
      const before = get(walletStore).stakeInfo;
      const freshStake = { ...stakeInfo, reward: 2n };

      expect(get(walletStore).stakeReadFailed).toBe(false);

      stakeInfoSpy.mockRejectedValueOnce(new Error("The node didn't answer"));

      const failed = walletStore.refreshBalance();

      await vi.waitUntil(() => get(walletStore).stakeReadFailed);
      await failed;

      expect(get(walletStore).stakeInfo).toBe(before);

      // Tried again, as the network's Try again does.
      stakeInfoSpy.mockResolvedValueOnce(freshStake);

      const read = walletStore.refreshBalance();

      await vi.waitUntil(() => !get(walletStore).stakeReadFailed);
      await read;

      expect(get(walletStore).stakeInfo).toBe(freshStake);
    });

    it("should say the balances and the stake may be out of date while the network doesn't answer, offline or silent, and read them as soon as it answers again", async () => {
      vi.useRealTimers();

      const { profiles } = get(walletStore);
      const balanceOf = balanceSpy.getMockImplementation();
      const stakeOf = stakeInfoSpy.getMockImplementation();

      try {
        for (const reach of /** @type {const} */ (["offline", "silent"])) {
          expect(get(walletStore).balanceReadFailed).toBe(false);
          expect(get(walletStore).stakeReadFailed).toBe(false);

          // Nothing is read meanwhile, failed or not: what shows is from
          // before, said to be so.
          const before = get(walletStore).balance;

          balanceSpy.mockClear();
          setNetworkReach(reach);

          expect(get(walletStore).balanceReadFailed).toBe(true);
          expect(get(walletStore).stakeReadFailed).toBe(true);
          expect(get(walletStore).balance).toBe(before);
          expect(balanceSpy).not.toHaveBeenCalled();

          // Another profile shows the same way, as nothing gets through.
          balanceSpy.mockRejectedValue(new TypeError("Failed to fetch"));
          stakeInfoSpy.mockRejectedValue(new TypeError("Failed to fetch"));

          const switched = walletStore.setCurrentProfile(profiles[1]);

          expect(get(walletStore).balanceReadFailed).toBe(true);
          expect(get(walletStore).stakeReadFailed).toBe(true);

          await switched;

          expect(get(walletStore).balanceReadFailed).toBe(true);
          expect(get(walletStore).stakeReadFailed).toBe(true);

          // Back: read at once, and said no more once read.
          balanceSpy.mockImplementation(/** @type {any} */ (balanceOf));
          stakeInfoSpy.mockImplementation(/** @type {any} */ (stakeOf));
          balanceSpy.mockClear();
          setNetworkReach("answering");

          await vi.waitUntil(
            () =>
              !get(walletStore).balanceReadFailed &&
              !get(walletStore).stakeReadFailed,
          );

          expect(balanceSpy).toHaveBeenCalled();

          await walletStore.setCurrentProfile(profiles[0]);
        }
      } finally {
        balanceSpy.mockImplementation(/** @type {any} */ (balanceOf));
        stakeInfoSpy.mockImplementation(/** @type {any} */ (stakeOf));
        setNetworkReach("answering");
      }
    });

    it("should say the balances were read for the profile shown, and not while another's show", async () => {
      expect(get(walletStore).balanceRead).toBe(true);

      const balanceRead = Promise.withResolvers();

      balanceSpy.mockReturnValueOnce(balanceRead.promise);

      const switched = walletStore.setCurrentProfile(
        get(walletStore).profiles[1],
      );

      expect(get(walletStore).balanceRead).toBe(false);

      balanceRead.resolve(shielded);
      await switched;

      expect(get(walletStore).balanceRead).toBe(true);

      walletStore.reset();

      expect(get(walletStore).balanceRead).toBe(false);
    });
  });

  describe("Wallet store transfers", () => {
    const toPhoenix =
      "4ZH3oyfTuMHyWD1Rp4e7QKp5yK6wLrWvxHneufAiYBAjvereFvfjtDvTbBcZN5ZCsaoMo49s1LKPTwGpowik6QJG";
    const toMoonlight =
      "zTsZq814KfWUAQujzjBchbMEvqA1FiKBUakMCtAc2zCa74h9YVz4a2roYwS7LHDHeBwS1aap4f3GYhQBrxroYgsBcE4FJdkUbvpSD5LVXY6JRXNgMXgk6ckTPJUFKoHybff";
    const amount = 150_000_000_000n;
    const gas = new Gas({ limit: 500n, price: 1n });
    const memo = "";

    const phoenixTxResult = {
      buffer: new Uint8Array(),
      hash: "some-tx-id",
      nullifiers: [],
    };

    const executeSpy = vi
      .spyOn(Network.prototype, "execute")
      .mockResolvedValue(phoenixTxResult);

    const updateNonceSpy = vi.spyOn(
      WalletTreasury.prototype,
      "updateCachedNonce",
    );

    const updateCachedPendingNotesSpy = vi.spyOn(
      WalletTreasury.prototype,
      "updateCachedPendingNotes",
    );

    const forgetSentNonceSpy = vi.spyOn(
      WalletTreasury.prototype,
      "forgetSentNonce",
    );

    /**
     * @typedef { "claimRewards" | "shield" | "stake" | "topUpStake" | "transfer" | "unshield" | "unstake" } TransferMethod
     */

    /** @type {Record<TransferMethod, ActivityDirection>} */
    const SENT_DIRECTIONS = {
      claimRewards: "in",
      shield: "out",
      stake: "out",
      topUpStake: "out",
      transfer: "out",
      unshield: "in",
      unstake: "in",
    };

    /** @type {Record<TransferMethod, ActivityKind>} */
    const SENT_KINDS = {
      claimRewards: "withdraw_reward",
      shield: "shield",
      stake: "stake",
      topUpStake: "stake",
      transfer: "transfer",
      unshield: "unshield",
      unstake: "unstake",
    };

    /**
     * @template {TransferMethod} M
     * @param {M} method
     * @param {Parameters<WalletStoreServices[M]>} args
     */
    async function walletStoreTransferCheck(method, args) {
      vi.useRealTimers();

      const currentlyCachedBalance =
        await new WalletTreasury().getCachedBalance(defaultProfile);
      const newNonce = currentlyCachedBalance.unshielded.nonce + 1n;

      let expectedTx;

      const isPhoenixTransfer = method === "transfer" && args[0] === toPhoenix;
      const isMoonlightTransfer =
        method === "transfer" && args[0] === toMoonlight;

      if (isPhoenixTransfer) {
        expectedTx = {
          amount,
          gas,
          obfuscated: true,
          payload: { memo },
          to: toPhoenix,
        };
      } else {
        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: phoenixTxResult.hash,
          nonce: newNonce,
        });

        if (isMoonlightTransfer) {
          expectedTx = { amount, gas, payload: { memo }, to: toMoonlight };
        } else {
          switch (method) {
            case "stake":
              expectedTx = { amount, gas, topup: false };
              break;

            case "topUpStake":
              expectedTx = { amount, gas, topup: true };
              break;

            case "unstake":
              expectedTx = { amount, gas };
              break;

            default:
              expectedTx = { amount, gas };
              break;
          }
        }
      }

      // @ts-ignore here args can't be inferred apparently
      await walletStore[method](...args);

      // The history shows what was sent until the archive has it.
      expect(history.session.recordSent).toHaveBeenCalledTimes(1);
      expect(history.session.recordSent).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: String(amount),
          direction: SENT_DIRECTIONS[method],
          hash: phoenixTxResult.hash,
          kind: SENT_KINDS[method],
          privacy:
            isPhoenixTransfer || method === "unshield" ? "shielded" : "public",
          ...(method === "transfer" ? { to: args[0] } : {}),
        }),
      );

      expect(executeSpy).toHaveBeenCalledTimes(1);
      expect(executeSpy.mock.calls[0][0].attributes).toStrictEqual(expectedTx);
      expect(executeSpy.mock.calls[0][0].bookentry.profile).toStrictEqual(
        defaultProfile,
      );

      if (isPhoenixTransfer) {
        expect(updateNonceSpy).not.toHaveBeenCalled();
        expect(updateCachedPendingNotesSpy).toHaveBeenCalledTimes(1);
        expect(updateCachedPendingNotesSpy).toHaveBeenCalledWith(
          phoenixTxResult.nullifiers,
          phoenixTxResult.hash,
        );
        updateCachedPendingNotesSpy.mockClear();
      } else {
        expect(updateNonceSpy).toHaveBeenCalledTimes(1);
        expect(updateNonceSpy).toHaveBeenCalledWith(defaultProfile, newNonce);
        expect(updateCachedPendingNotesSpy).not.toHaveBeenCalled();
        setCachedBalanceSpy.mockClear();
      }

      // check that we made a sync before the transfer
      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(1);

      // but the balance is not updated yet
      expect(balanceSpy).not.toHaveBeenCalled();

      // and neither the stake info
      expect(stakeInfoSpy).not.toHaveBeenCalled();

      expect(treasuryUpdateSpy.mock.invocationCallOrder[0]).toBeLessThan(
        executeSpy.mock.invocationCallOrder[0],
      );

      // hacky check that we used the correct API through our Transactions mock
      const expectedScope = {
        id: phoenixTxResult.hash,
        name: "transactions",
        once: true,
      };

      // this will trigger the resolve in the `removed` promise
      dispatchEvent(
        new CustomEvent("transaction::removed", { detail: expectedScope }),
      );

      // check that a sync starts after the transaction is removed from the mempool
      await vi.waitUntil(() => treasuryUpdateSpy.mock.calls.length === 2);

      // A send after it takes the nonce the node's balance has again.
      if (isPhoenixTransfer) {
        expect(forgetSentNonceSpy).not.toHaveBeenCalled();
      } else {
        expect(forgetSentNonceSpy).toHaveBeenCalledExactlyOnceWith(
          defaultProfile,
          newNonce,
        );
      }

      forgetSentNonceSpy.mockClear();

      // wait for the post-removal sync to finish updating the derived state
      await vi.waitUntil(() => balanceSpy.mock.calls.length === 2);
      await vi.waitUntil(() => stakeInfoSpy.mock.calls.length === 1);

      // check that the balance is updated afterwards
      expect(balanceSpy).toHaveBeenCalledTimes(2);
      expect(balanceSpy).toHaveBeenNthCalledWith(1, defaultProfile.address);
      expect(balanceSpy).toHaveBeenNthCalledWith(2, defaultProfile.account);
      expect(stakeInfoSpy).toHaveBeenCalledTimes(1);
      expect(stakeInfoSpy).toHaveBeenCalledWith(defaultProfile.account);
      expect(balanceSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
        treasuryUpdateSpy.mock.invocationCallOrder[1],
      );
      expect(balanceSpy.mock.invocationCallOrder[1]).toBeGreaterThan(
        treasuryUpdateSpy.mock.invocationCallOrder[1],
      );
      expect(setCachedBalanceSpy).toHaveBeenCalledTimes(1);
      expect(setCachedBalanceSpy).toHaveBeenCalledWith(defaultProfile, {
        readAt: expect.any(Number),
        shielded: await balanceSpy.mock.results[0].value,
        unshielded: await balanceSpy.mock.results[1].value,
      });
      expect(setCachedStakeInfoSpy).toHaveBeenCalledTimes(1);
      expect(setCachedStakeInfoSpy).toHaveBeenCalledWith(defaultProfile, {
        ...(await stakeInfoSpy.mock.results[0].value),
        readAt: expect.any(Number),
      });
      expect(setCachedBalanceSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
        balanceSpy.mock.invocationCallOrder[1],
      );
      expect(setCachedStakeInfoSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
        stakeInfoSpy.mock.invocationCallOrder[0],
      );

      vi.useFakeTimers();
    }

    beforeEach(async () => {
      walletStore.reset();

      await vi.runOnlyPendingTimersAsync();

      expect(get(walletStore)).toStrictEqual(initialState);

      await walletStore.init(profileGenerator);
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);

      await vi.waitUntil(
        () => get(walletStore).syncStatus.isInProgress === false,
      );

      vi.clearAllTimers();

      const currentStore = get(walletStore);

      expect(currentStore.profiles).toHaveLength(2);
      expect(currentStore.profiles[0]).toBe(defaultProfile);
      expect(currentStore.profiles[1]).toBeDefined();
      expect(currentStore.initialized).toBe(true);
      expect(currentStore.syncStatus.isInProgress).toBe(false);

      const { currentProfile } = currentStore;

      expect(currentProfile).toBeDefined();

      treasuryUpdateSpy.mockClear();
      balanceSpy.mockClear();
      stakeInfoSpy.mockClear();
      setCachedBalanceSpy.mockClear();
      setCachedStakeInfoSpy.mockClear();
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      executeSpy.mockClear();
      updateNonceSpy.mockClear();
      updateCachedPendingNotesSpy.mockClear();
    });

    afterAll(() => {
      executeSpy.mockRestore();
      updateNonceSpy.mockRestore();
      updateCachedPendingNotesSpy.mockRestore();
    });

    /**
     * Has the history keep what the wallet records of its sends, as the
     * wallet's own does, under `owner`: unseen while the node hasn't taken
     * one ("removed"), else sent.
     *
     * @param {string} owner
     */
    const keepRecords = (owner) =>
      history.session.recordSent.mockImplementation(
        /** @type {any} */ (
          async (/** @type {any} */ record, { handing = false } = {}) =>
            putLocalTransaction(owner, {
              ...record,
              status: handing ? "removed" : "submitted",
              submittedAt: Date.now(),
            })
        ),
      );

    // Chen's, on hospital Wi-Fi: the node never got it, and Activity said
    // "Sent · Pending" while the hand-over hung.
    it("should keep a send for the history as the node is asked to broadcast it, unseen while its answer doesn't come, and sent once the node took it", async () => {
      vi.useRealTimers();

      const owner = "localnet::handing";
      const hash = "ef".repeat(32);
      const answered = Promise.withResolvers();

      // Its transaction, as w3sper builds it.
      const toBuild = vi.spyOn(Transfer.prototype, "to").mockImplementation(
        () =>
          /** @type {any} */ ({
            build: async () => ({
              buffer: new Uint8Array([9]),
              hash,
              nonce: 4n,
            }),
            gas() {
              return this;
            },
            memo() {
              return this;
            },
          }),
      );

      history.session.recordSent.mockClear();
      keepRecords(owner);

      try {
        // The node is asked to broadcast it, and its answer takes its time.
        executeSpy.mockImplementationOnce(
          /** @this {any} */
          async function (/** @type {any} */ tx) {
            const transaction = await tx.build(this);

            await this.transactions.preverify(transaction.buffer);
            void this.transactions.propagate(transaction.buffer);
            await answered.promise;

            return transaction;
          },
        );

        let isSettled = false;

        const sending = walletStore
          .transfer(toMoonlight, amount, memo, gas)
          .finally(() => {
            isSettled = true;
          });

        await vi.waitUntil(
          () => history.session.recordSent.mock.calls.length === 1,
        );
        expect(history.session.recordSent).toHaveBeenCalledWith(
          expect.objectContaining({
            amount: String(amount),
            direction: "out",
            hash,
            to: toMoonlight,
          }),
          { handing: true },
        );
        await vi.waitFor(async () =>
          expect(await listLocalTransactions(owner)).toStrictEqual([
            expect.objectContaining({ hash, status: "removed" }),
          ]),
        );
        expect(isSettled).toBe(false);

        // The node takes it: sent, on its way.
        answered.resolve(undefined);
        await sending;

        await vi.waitFor(async () =>
          expect(await listLocalTransactions(owner)).toStrictEqual([
            expect.objectContaining({ hash, status: "submitted" }),
          ]),
        );
        expect(history.session.recordSent).toHaveBeenCalledOnce();
      } finally {
        toBuild.mockRestore();
        history.session.recordSent.mockReset();
        history.session.recordSent.mockImplementation(async () => {});
        await deleteLocalTransactions(owner, [hash]);
        vi.useFakeTimers();
      }
    });

    // Chen's: a send the node never got, its nonce still free, is sent
    // again as it is, so it can never pay twice.
    it("should send a transaction handed over before again as it is: its very bytes checked and broadcast, its nonce kept for the next send, nothing broadcast where the node refuses it, and a lost answer said as such", async () => {
      vi.useRealTimers();

      const network = await networkStore.connect();
      const preverify = vi.spyOn(network.transactions, "preverify");
      const propagate = vi.spyOn(network.transactions, "propagate");
      const { currentProfile } = get(walletStore);
      const sent = {
        account: String(currentProfile?.account),
        hash: "ab".repeat(32),
        nonce: "41",
        tx: "0a0b0c",
      };
      const bytes = new Uint8Array([10, 11, 12]);

      updateNonceSpy.mockClear();

      try {
        await walletStore.sendAgain(sent);

        expect(preverify).toHaveBeenCalledExactlyOnceWith(bytes);
        expect(propagate).toHaveBeenCalledExactlyOnceWith(bytes);
        expect(updateNonceSpy).toHaveBeenCalledExactlyOnceWith(
          currentProfile,
          41n,
        );

        // Refused as the node checks it: nothing is broadcast.
        preverify.mockRejectedValueOnce(
          new Error("Tx not accepted: value spent larger than account holds"),
        );
        propagate.mockClear();

        await expect(walletStore.sendAgain(sent)).rejects.toThrow(
          "value spent larger",
        );
        expect(propagate).not.toHaveBeenCalled();

        // Its broadcast's answer lost: it may have gone out.
        propagate.mockRejectedValueOnce(new TypeError("Failed to fetch"));

        const lost = await walletStore
          .sendAgain(sent)
          .catch((/** @type {Error} */ error) => error);

        expect(unconfirmedHash(lost)).toBe(sent.hash);

        // A profile the wallet open doesn't have: nothing is sent.
        preverify.mockClear();

        await expect(
          walletStore.sendAgain({ ...sent, account: "nobody" }),
        ).rejects.toThrow();
        expect(preverify).not.toHaveBeenCalled();
      } finally {
        preverify.mockRestore();
        propagate.mockRestore();
        vi.useFakeTimers();
      }
    });

    it("should record a send in the history of the profile that sent it, though another one shows when it goes through", async () => {
      vi.useRealTimers();

      const { currentProfile: payer, profiles } = get(walletStore);
      const sent = Promise.withResolvers();

      executeSpy.mockReturnValueOnce(sent.promise);
      vi.mocked(activityFor).mockClear();
      history.session.recordSent.mockClear();

      const sending = walletStore.transfer(toMoonlight, amount, memo, gas);

      await vi.waitUntil(() => executeSpy.mock.calls.length === 1);
      await walletStore.setCurrentProfile(profiles[1]);
      sent.resolve({
        buffer: new Uint8Array(),
        hash: phoenixTxResult.hash,
        nonce: 1n,
      });
      await sending;

      // The history asked for is the paying profile's, as the send began.
      expect(history.session.recordSent).toHaveBeenCalledOnce();
      expect(
        vi
          .mocked(activityFor)
          .mock.calls.map(([options]) => [
            options.account,
            options.profileIndex,
          ]),
      ).toStrictEqual([[String(payer?.account), 0]]);

      // The nonce it used is the paying profile's too.
      expect(updateNonceSpy).toHaveBeenCalledExactlyOnceWith(payer, 1n);

      // The other tabs hear of it, for their history to show it.
      await vi.waitFor(() =>
        expect(
          JSON.parse(
            localStorage.getItem(
              `${CONFIG.LOCAL_STORAGE_APP_KEY}-wallet-event`,
            ) ?? "null",
          ),
        ).toMatchObject({ type: "sent" }),
      );

      vi.useFakeTimers();
    });

    it("should build, cache and record a send as the profile it began with, though another one is chosen while the wallet syncs", async () => {
      vi.useRealTimers();

      const { currentProfile: payer, profiles } = get(walletStore);
      const held = Promise.withResolvers();

      // The sync before the send waits, and another profile is chosen.
      treasuryUpdateSpy.mockImplementationOnce(() => held.promise);
      vi.mocked(activityFor).mockClear();
      history.session.recordSent.mockClear();
      executeSpy.mockResolvedValueOnce({
        buffer: new Uint8Array(),
        hash: phoenixTxResult.hash,
        nonce: 7n,
      });

      const sending = walletStore.transfer(toMoonlight, amount, memo, gas);

      await vi.waitUntil(() => treasuryUpdateSpy.mock.calls.length === 1);
      await walletStore.setCurrentProfile(profiles[1]);
      held.resolve(undefined);
      await sending;

      expect(executeSpy.mock.calls[0][0].bookentry.profile).toBe(payer);
      expect(updateNonceSpy).toHaveBeenCalledExactlyOnceWith(payer, 7n);
      expect(
        vi.mocked(activityFor).mock.calls.map(([options]) => options.account),
      ).toStrictEqual([String(payer?.account)]);
      expect(history.session.recordSent).toHaveBeenCalledOnce();

      vi.useFakeTimers();
    });

    it("should leave the cache alone when the wallet is reset while a send goes out", async () => {
      vi.useRealTimers();

      const sent = Promise.withResolvers();

      executeSpy.mockReturnValueOnce(sent.promise);
      updateNonceSpy.mockClear();
      updateCachedPendingNotesSpy.mockClear();

      const sending = walletStore.transfer(toMoonlight, amount, memo, gas);

      await vi.waitUntil(() => executeSpy.mock.calls.length === 1);
      walletStore.reset();
      sent.resolve({
        buffer: new Uint8Array(),
        hash: phoenixTxResult.hash,
        nonce: 1n,
      });
      await sending.catch(() => {});

      expect(updateNonceSpy).not.toHaveBeenCalled();
      expect(updateCachedPendingNotesSpy).not.toHaveBeenCalled();

      vi.useFakeTimers();
    });

    it("should keep the nonce a send from the wallet open took, when one from the wallet open before with the same nonce leaves the node's queue", async () => {
      vi.useRealTimers();

      const network = await networkStore.connect();
      const scope = Object.getPrototypeOf(network.transactions.withId(""));
      const leftBefore = Promise.withResolvers();
      const removed = vi
        .spyOn(scope, "removed")
        .mockReturnValueOnce(leftBefore.promise)
        .mockReturnValueOnce(new Promise(() => {}));
      const other = new ProfileGenerator(async () =>
        getSeedFromMnemonic(generateMnemonic()),
      );

      try {
        // Both send from their first profile with the one after the
        // node's balance has.
        const nonce = 9877n;

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "sent-before",
          nonce,
        });
        await walletStore.transfer(toMoonlight, amount, memo, gas);
        await vi.waitUntil(() => removed.mock.calls.length === 1);

        await walletStore.init(other, undefined, { key: "other" });
        await vi.waitUntil(() => !get(walletStore).syncStatus.isInProgress);
        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "sent-now",
          nonce,
        });
        await walletStore.transfer(toMoonlight, amount, memo, gas);
        await vi.waitUntil(() => removed.mock.calls.length === 2);

        const profile = /** @type {Profile} */ (
          get(walletStore).currentProfile
        );
        const treasury = /** @type {WalletTreasury} */ (
          updateNonceSpy.mock.contexts.at(-1)
        );
        const nextTakes = async () =>
          (await treasury.account(profile.account)).nonce;

        expect(await nextTakes()).toBe(nonce);

        // The one sent before leaves the queue: the one sent now is in it.
        const syncsBefore = treasuryUpdateSpy.mock.calls.length;

        leftBefore.resolve(undefined);
        await vi.waitUntil(
          () => treasuryUpdateSpy.mock.calls.length > syncsBefore,
        );

        expect(await nextTakes()).toBe(nonce);
      } finally {
        removed.mockRestore();
        vi.useFakeTimers();
      }
    });

    describe("History, as the balances", () => {
      /** What the node says of the block that took "in-block-tx". */
      const inBlock = {
        blockHeight: "4850914",
        blockTimestamp: "1763080677",
        err: null,
        gasSpent: "1820914",
        tx: { gasPrice: "1000" },
      };

      /**
       * Sends one, its leaving the node's queue held until `left` resolves,
       * and the node's blocks as `blocks` gives them, by each time it's
       * asked.
       *
       * @param {Array<typeof inBlock | null>} blocks
       */
      async function sendInBlock(blocks) {
        const network = await networkStore.connect();
        const scope = Object.getPrototypeOf(network.transactions.withId(""));
        const left = Promise.withResolvers();
        const removed = vi
          .spyOn(scope, "removed")
          .mockReturnValueOnce(left.promise);
        const query = network.query.bind(network);
        /** @type {string[]} */
        const asked = [];
        const querySpy = vi
          .spyOn(network, "query")
          .mockImplementation(async (gql, options) => {
            if (gql?.startsWith('tx(hash: "in-block-tx")')) {
              asked.push(gql);

              return { tx: blocks[asked.length - 1] ?? null };
            }

            return query(gql, options);
          });

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "in-block-tx",
          nonce: 9n,
        });
        await walletStore.transfer(toMoonlight, amount, memo, gas);
        await vi.waitUntil(() => removed.mock.calls.length === 1);

        return {
          asked,
          restore: () => {
            removed.mockRestore();
            querySpy.mockRestore();
          },
          leave: () => left.resolve(undefined),
        };
      }

      it("says what the block that took a send says as soon as the node takes it out of its queue, as the balances read then do, not once that block is final", async () => {
        vi.useRealTimers();
        vi.mocked(noteSentOutcome).mockClear();

        const { asked, leave, restore } = await sendInBlock([inBlock]);

        try {
          // In the node's queue: nothing asked, nothing said.
          await new Promise((resolve) => setTimeout(resolve, 50));

          expect(asked).toStrictEqual([]);
          expect(noteSentOutcome).not.toHaveBeenCalled();

          leave();
          await vi.waitUntil(
            () => vi.mocked(noteSentOutcome).mock.calls.length,
          );

          expect(noteSentOutcome).toHaveBeenCalledExactlyOnceWith(
            "in-block-tx",
            {
              blockHeight: 4850914n,
              error: null,
              fee: 1820914000n,
              timestamp: 1763080677000,
            },
          );
          // Its block's status isn't asked: as the balances, final or not.
          expect(asked).toStrictEqual([
            'tx(hash: "in-block-tx") { blockHeight blockTimestamp err gasSpent tx { gasPrice } }',
          ]);
        } finally {
          restore();
          vi.useFakeTimers();
        }
      });

      it("asks again once the balances are read, where the node didn't have the block yet as it took the send out of its queue, and says nothing of one no block took", async () => {
        vi.useRealTimers();
        vi.mocked(noteSentOutcome).mockClear();

        const late = await sendInBlock([null, inBlock]);

        try {
          const balanceReads = balanceSpy.mock.calls.length;

          late.leave();
          await vi.waitUntil(
            () => vi.mocked(noteSentOutcome).mock.calls.length,
          );

          expect(late.asked).toHaveLength(2);
          expect(balanceSpy.mock.calls.length).toBeGreaterThan(balanceReads);
          expect(noteSentOutcome).toHaveBeenCalledExactlyOnceWith(
            "in-block-tx",
            expect.objectContaining({ blockHeight: 4850914n }),
          );
        } finally {
          late.restore();
        }

        vi.mocked(noteSentOutcome).mockClear();

        const dropped = await sendInBlock([null, null]);

        try {
          dropped.leave();
          await vi.waitUntil(() => dropped.asked.length === 2);
          await new Promise((resolve) => setTimeout(resolve, 50));

          expect(noteSentOutcome).not.toHaveBeenCalled();
        } finally {
          dropped.restore();
          vi.useFakeTimers();
        }
      });
    });

    it.each(
      /** @type {const} */ (["getCachedSyncInfo", "clearCache", "update"]),
    )(
      "should reject transfers when sync %s fails without executing a transaction",
      async (method) => {
        vi.useRealTimers();
        const error = new Error(`${method} failed`);
        const cachedSyncInfo = vi
          .spyOn(WalletTreasury.prototype, "getCachedSyncInfo")
          .mockResolvedValue({
            block: { hash: "", height: 0n },
            bookmark: 0n,
            lastFinalizedBlockHeight: 0n,
          });
        vi.mocked(networkStore.checkBlock).mockResolvedValueOnce(false);
        const failingCall = {
          clearCache: cacheClearSpy,
          getCachedSyncInfo: cachedSyncInfo,
          update: treasuryUpdateSpy,
        }[method];
        failingCall.mockRejectedValueOnce(error);

        try {
          await expect(
            walletStore.transfer(toMoonlight, amount, memo, gas),
          ).rejects.toBe(error);
          expect(executeSpy).not.toHaveBeenCalled();
          expect(treasuryUpdateSpy).toHaveBeenCalledTimes(
            method === "update" ? 1 : 0,
          );
          expect(get(walletStore).syncStatus).toMatchObject({
            error,
            isInProgress: false,
          });
        } finally {
          cachedSyncInfo.mockRestore();
          vi.mocked(networkStore.checkBlock)
            .mockReset()
            .mockResolvedValue(true);
          walletStore.reset();
        }
      },
    );

    it("should not execute an abandoned transfer after a new initialization", async () => {
      vi.useRealTimers();
      const pending = Promise.withResolvers();
      const cachedSyncInfo = vi
        .spyOn(WalletTreasury.prototype, "getCachedSyncInfo")
        .mockReturnValueOnce(pending.promise);
      const transfer = walletStore
        .transfer(toMoonlight, amount, memo, gas)
        .catch((error) => error);
      try {
        await walletStore.init(profileGenerator);
        await vi.waitUntil(() => !get(walletStore).syncStatus.isInProgress);
      } finally {
        pending.resolve({
          block: { hash: "", height: 0n },
          bookmark: 0n,
          lastFinalizedBlockHeight: 0n,
        });
        cachedSyncInfo.mockRestore();
      }
      // Begun on the wallet open before: it says so, and sends nothing.
      expect(await transfer).toEqual(new WalletChangedError());
      expect(executeSpy).not.toHaveBeenCalled();
      expect(get(walletStore).initialized).toBe(true);
      expect(get(walletStore).syncStatus.error).toBeNull();
    });

    it("should say a send whose answer got lost is not confirmed yet in the history at once, as it may have gone out, but never one the node refused", async () => {
      vi.useRealTimers();

      const built = {
        buffer: new Uint8Array([7]),
        hash: "cd".repeat(32),
        nonce: 2n,
      };

      /**
       * The node takes the transaction to broadcast, then the answer is
       * `failure`.
       *
       * @param {Error} failure
       */
      const handedOver = (failure) =>
        executeSpy.mockImplementationOnce(
          /** @this {any} */
          async function (/** @type {any} */ tx) {
            const build = vi
              .spyOn(Object.getPrototypeOf(tx), "build")
              .mockResolvedValueOnce(built);

            try {
              const transaction = await tx.build(this);

              await this.transactions.propagate(transaction.buffer);
            } finally {
              build.mockRestore();
            }

            throw failure;
          },
        );

      const owner = "localnet::lost";

      history.session.recordSent.mockClear();
      keepRecords(owner);
      handedOver(new TypeError("Failed to fetch"));

      await expect(
        walletStore.transfer(toMoonlight, amount, memo, gas),
      ).rejects.toThrow("Failed to fetch");
      expect(history.session.recordSent).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          amount: String(amount),
          direction: "out",
          hash: built.hash,
          to: toMoonlight,
        }),
        { handing: true },
      );
      // Not confirmed yet, never sent or on its way.
      await vi.waitFor(async () =>
        expect(await listLocalTransactions(owner)).toStrictEqual([
          expect.objectContaining({ hash: built.hash, status: "unknown" }),
        ]),
      );
      history.session.recordSent.mockReset();
      history.session.recordSent.mockImplementation(async () => {});
      await deleteLocalTransactions(owner, [built.hash]);

      history.session.forgetSent.mockClear();
      handedOver(
        new Error("Tx cdcd not accepted: this transaction is invalid"),
      );

      await expect(
        walletStore.transfer(toMoonlight, amount, memo, gas),
      ).rejects.toThrow("not accepted");

      // Kept as the node was asked to broadcast it, it's taken out again.
      await vi.waitUntil(
        () => history.session.forgetSent.mock.calls.length === 1,
      );
      expect(history.session.forgetSent).toHaveBeenCalledExactlyOnceWith(
        built.hash,
      );

      vi.useFakeTimers();
    });

    it("should neither start nor record a history while it is turned off", async () => {
      vi.useRealTimers();
      vi.stubEnv("VITE_FEATURE_TRANSACTION_HISTORY", "false");
      vi.mocked(activityFor).mockClear();
      history.session.recordSent.mockClear();
      executeSpy.mockResolvedValueOnce({
        buffer: new Uint8Array(),
        hash: phoenixTxResult.hash,
        nonce: 1n,
      });

      await walletStore.transfer(toMoonlight, amount, memo, gas);

      expect(walletStore.startHistory()).toBeNull();
      expect(activityFor).not.toHaveBeenCalled();
      expect(history.session.recordSent).not.toHaveBeenCalled();

      vi.useFakeTimers();
    });

    it("should record the .dusk name typed for a recipient, and a transfer to the profile's own account as to itself", async () => {
      vi.useRealTimers();

      const own = String(defaultProfile.account);

      for (const [to, options, expected] of /** @type {const} */ ([
        [
          toMoonlight,
          { toName: "alice.dusk" },
          { direction: "out", toName: "alice.dusk" },
        ],
        [own, undefined, { direction: "self", toName: undefined }],
      ])) {
        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: phoenixTxResult.hash,
          nonce: 1n,
        });
        history.session.recordSent.mockClear();

        await walletStore.transfer(to, amount, memo, gas, options);

        expect(history.session.recordSent).toHaveBeenCalledWith(
          expect.objectContaining({ to, ...expected }),
        );
      }

      vi.useFakeTimers();
    });

    it("should look for no payment in a history but another profile's here, and none once the wallet locks", async () => {
      vi.useRealTimers();

      const { awaitArrival, awaitedArrivals, forgetArrivals } =
        await import("#lib/activity/index.js");

      try {
        forgetArrivals();
        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "ab".repeat(32),
          nonce: 1n,
        });
        // To someone else: theirs isn't a history here.
        await walletStore.transfer(toMoonlight, amount, memo, gas);

        expect(get(awaitedArrivals)).toStrictEqual([]);

        // Another wallet opens, or every one locks: none's looked for.
        awaitArrival({ hash: "ef".repeat(32), to: "a-profile-here" });
        walletStore.reset();

        expect(get(awaitedArrivals)).toStrictEqual([]);
      } finally {
        forgetArrivals();
        vi.useFakeTimers();
      }
    });

    it("should expose a method to claim the rewards", async () => {
      await walletStoreTransferCheck("claimRewards", [amount, gas]);
    });

    it("should expose a method to shield a given amount from the unshielded account", async () => {
      await walletStoreTransferCheck("shield", [amount, gas]);
    });

    it("should expose a method to execute a stake", async () => {
      await walletStoreTransferCheck("stake", [amount, gas]);
    });

    it("should expose a method to add to the stake there is", async () => {
      await walletStoreTransferCheck("topUpStake", [amount, gas]);
    });

    it("should expose a method to execute a phoenix transfer, if the receiver is a phoenix address", async () => {
      await walletStoreTransferCheck("transfer", [
        toPhoenix,
        amount,
        memo,
        gas,
      ]);
    });

    it("should use the moonlight account and shouldn't obfuscate the transaction if the receiver is a moonlight account", async () => {
      await walletStoreTransferCheck("transfer", [
        toMoonlight,
        amount,
        memo,
        gas,
      ]);
    });

    it("should expose a method to unshield a given amount from the shielded account", async () => {
      await walletStoreTransferCheck("unshield", [amount, gas]);
    });

    it("should expose a method to unstake the staked amount", async () => {
      await walletStoreTransferCheck("unstake", [amount, gas]);
    });

    describe("Staking's buttons", () => {
      /** @param {string} hash */
      const leaveQueue = (hash) =>
        dispatchEvent(
          new CustomEvent("transaction::removed", {
            detail: { id: hash, name: "transactions", once: true },
          }),
        );

      it.each(
        /** @type {const} */ ([
          "stake",
          "topUpStake",
          "unstake",
          "claimRewards",
        ]),
      )(
        "should be held from a %s's send until the node took it out of its queue and the stake was read again",
        async (method) => {
          vi.useRealTimers();

          const hash = `${method}-tx`;
          const fresh = { ...stakeInfo, reward: 1n };

          /** @type {StakeInfo | null} */
          let stakeInfoAtRelease = null;
          let wasHeld = false;

          executeSpy.mockResolvedValueOnce({
            buffer: new Uint8Array(),
            hash,
            nonce: 1n,
          });
          stakeInfoSpy.mockResolvedValueOnce(fresh);

          const unsubscribe = walletStore.subscribe((store) => {
            if (wasHeld && !store.pendingStakes.length) {
              stakeInfoAtRelease ??= store.stakeInfo;
            }

            wasHeld ||= store.pendingStakes.length > 0;
          });

          try {
            await walletStore[method](amount, gas);

            expect(get(walletStore).pendingStakes).toStrictEqual([
              { account: String(defaultProfile.account), hash },
            ]);

            leaveQueue(hash);
            await vi.waitUntil(() => !get(walletStore).pendingStakes.length);

            // Let go once the stake read again shows.
            expect(stakeInfoAtRelease).toBe(fresh);
          } finally {
            unsubscribe();
            vi.useFakeTimers();
          }
        },
      );

      it("should be held by a stake with Sozu and an unstake from it", async () => {
        vi.useRealTimers();

        const pool = "72".repeat(32);

        try {
          for (const method of /** @type {const} */ ([
            "stakeWithSozu",
            "unstakeFromSozu",
          ])) {
            const hash = `${method}-tx`;

            executeSpy.mockResolvedValueOnce({
              buffer: new Uint8Array(),
              hash,
              nonce: 1n,
            });

            await walletStore[method](pool, amount, gas);

            expect(get(walletStore).pendingStakes).toStrictEqual([
              { account: String(defaultProfile.account), hash },
            ]);

            leaveQueue(hash);
            await vi.waitUntil(() => !get(walletStore).pendingStakes.length);
          }
        } finally {
          vi.useFakeTimers();
        }
      });

      it("should not be held by a transfer", async () => {
        vi.useRealTimers();

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "transfer-tx",
          nonce: 1n,
        });

        try {
          await walletStore.transfer(toMoonlight, amount, memo, gas);

          expect(get(walletStore).pendingStakes).toStrictEqual([]);

          leaveQueue("transfer-tx");
          await vi.waitUntil(() => stakeInfoSpy.mock.calls.length === 1);
        } finally {
          vi.useFakeTimers();
        }
      });

      it("should be let go once a sync after the send it starts at an automatic sync's interval ended, should the node never say the stake left its queue", async () => {
        // Only the timeouts are the test's: the stores work as they do.
        vi.useRealTimers();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

        const slow = Promise.withResolvers();
        const fresh = { ...stakeInfo, reward: 1n };

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "lost-tx",
          nonce: 1n,
        });

        try {
          await walletStore.stake(amount, gas);

          expect(get(walletStore).pendingStakes).toHaveLength(1);

          await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);

          expect(get(walletStore).pendingStakes).toHaveLength(1);

          // The sync then runs a while, and reads the stake after the send.
          treasuryUpdateSpy.mockImplementationOnce(() => slow.promise);
          stakeInfoSpy.mockResolvedValue(fresh);
          await vi.advanceTimersByTimeAsync(1);

          expect(get(walletStore).syncStatus.isInProgress).toBe(true);
          expect(get(walletStore).pendingStakes).toStrictEqual([
            { account: String(defaultProfile.account), hash: "lost-tx" },
          ]);

          slow.resolve(undefined);
          await vi.waitUntil(() => !get(walletStore).pendingStakes.length);

          expect(get(walletStore).stakeInfo).toBe(fresh);
        } finally {
          slow.resolve(undefined);
          stakeInfoSpy.mockResolvedValue(stakeInfo);
          vi.useRealTimers();
          vi.useFakeTimers();
        }
      });

      it("should let the buttons come back after two intervals without a sync after the send, saying the stake may be out of date, and go once one ends", async () => {
        vi.useRealTimers();
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "stale-tx",
          nonce: 1n,
        });

        const sent = {
          account: String(defaultProfile.account),
          hash: "stale-tx",
        };

        try {
          await walletStore.unstake(amount, gas);

          // The node can't be reached for a while.
          treasuryUpdateSpy.mockRejectedValue(new Error("Node unreachable"));
          await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL);
          await vi.waitUntil(() => get(walletStore).syncStatus.error !== null);

          expect(get(walletStore).pendingStakes).toStrictEqual([sent]);

          await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL);

          expect(get(walletStore).pendingStakes).toStrictEqual([
            { ...sent, stale: true },
          ]);

          // It can again: the stake is read, and the note goes.
          treasuryUpdateSpy.mockReset();
          await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL);
          await vi.waitUntil(() => !get(walletStore).pendingStakes.length);
        } finally {
          treasuryUpdateSpy.mockReset();
          vi.useRealTimers();
          vi.useFakeTimers();
        }
      });

      it("should stay held when the node's queue can't be followed, rather than let go on the stake read before the send", async () => {
        vi.useRealTimers();

        const network = await networkStore.connect();
        const scope = Object.getPrototypeOf(network.transactions.withId(""));
        const removed = vi
          .spyOn(scope, "removed")
          .mockRejectedValueOnce(new Error("Unable to subscribe"));

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "unfollowed-tx",
          nonce: 1n,
        });

        try {
          await walletStore.stake(amount, gas);
          await vi.waitUntil(() => removed.mock.calls.length === 1);
          await new Promise((resolve) => setTimeout(resolve, 100));

          expect(get(walletStore).pendingStakes).toStrictEqual([
            { account: String(defaultProfile.account), hash: "unfollowed-tx" },
          ]);
        } finally {
          removed.mockRestore();
          vi.useFakeTimers();
        }
      });

      it("should be let go once the history has it from a block and a sync from then read the stake, should the node's queue not say so", async () => {
        vi.useRealTimers();

        const network = await networkStore.connect();
        const scope = Object.getPrototypeOf(network.transactions.withId(""));
        const removed = vi
          .spyOn(scope, "removed")
          .mockRejectedValueOnce(new Error("Unable to subscribe"));
        const fresh = { ...stakeInfo, reward: 1n };

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "Seen-TX",
          nonce: 1n,
        });

        try {
          await walletStore.stake(amount, gas);
          await vi.waitUntil(() => removed.mock.calls.length === 1);

          // The wallet's own record of it says nothing of a block.
          shown.state.set({
            ...emptyActivity,
            loaded: true,
            rows: [{ hash: "seen-tx", source: "sent" }],
          });
          await new Promise((resolve) => setTimeout(resolve, 100));

          expect(get(walletStore).pendingStakes).toHaveLength(1);

          // The stake is read from what the wallet synced: it waits for a
          // sync that starts once the history has it.
          const slow = Promise.withResolvers();
          const syncsBefore = treasuryUpdateSpy.mock.calls.length;

          treasuryUpdateSpy.mockImplementationOnce(() => slow.promise);
          stakeInfoSpy.mockResolvedValue(fresh);
          shown.state.set({
            ...emptyActivity,
            loaded: true,
            rows: [{ hash: "seen-tx", source: "public" }],
          });
          await vi.waitUntil(
            () => treasuryUpdateSpy.mock.calls.length > syncsBefore,
          );
          await new Promise((resolve) => setTimeout(resolve, 50));

          expect(get(walletStore).pendingStakes).toHaveLength(1);

          slow.resolve(undefined);
          await vi.waitUntil(() => !get(walletStore).pendingStakes.length);

          expect(get(walletStore).stakeInfo).toBe(fresh);
        } finally {
          removed.mockRestore();
          stakeInfoSpy.mockResolvedValue(stakeInfo);
          shown.state.set(emptyActivity);
          vi.useFakeTimers();
        }
      });

      it("should stay held when the sync after the node took it out of its queue fails", async () => {
        vi.useRealTimers();

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "unsynced-tx",
          nonce: 1n,
        });

        try {
          await walletStore.unstake(amount, gas);
          treasuryUpdateSpy.mockRejectedValueOnce(
            new Error("Node unreachable"),
          );
          leaveQueue("unsynced-tx");
          await vi.waitUntil(() => get(walletStore).syncStatus.error !== null);
          await new Promise((resolve) => setTimeout(resolve, 100));

          expect(get(walletStore).pendingStakes).toStrictEqual([
            { account: String(defaultProfile.account), hash: "unsynced-tx" },
          ]);
        } finally {
          vi.useFakeTimers();
        }
      });

      it("should let go only once a sync that started after the send ended, not the one running as it went out", async () => {
        vi.useRealTimers();

        const running = Promise.withResolvers();

        executeSpy.mockImplementationOnce(async () => {
          // A sync starts as the transaction goes out, and runs on.
          treasuryUpdateSpy.mockImplementationOnce(() => running.promise);
          walletStore.sync().catch(() => {});

          return { buffer: new Uint8Array(), hash: "raced-tx", nonce: 1n };
        });

        try {
          await walletStore.stake(amount, gas);

          const before = treasuryUpdateSpy.mock.calls.length;

          leaveQueue("raced-tx");
          running.resolve(undefined);
          await vi.waitUntil(() => !get(walletStore).pendingStakes.length);

          expect(treasuryUpdateSpy).toHaveBeenCalledTimes(before + 1);
        } finally {
          running.resolve(undefined);
          vi.useFakeTimers();
        }
      });

      it("should be let go on a lock", async () => {
        vi.useRealTimers();

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: "locked-tx",
          nonce: 1n,
        });

        try {
          await walletStore.unstake(amount, gas);

          expect(get(walletStore).pendingStakes).toHaveLength(1);

          walletStore.reset();

          expect(get(walletStore).pendingStakes).toStrictEqual([]);
        } finally {
          vi.useFakeTimers();
        }
      });
    });

    it("should deposit through the configured DuskEVM bridge function", async () => {
      vi.useRealTimers();

      const address = "0x1111111111111111111111111111111111111111";
      const bridgeContractId =
        "76648ce7bb9b2ef3ed6ad542a2f7371550beb07f9b811a22a22c78876623ad63";
      const extraData = Uint8Array.of(
        0x01,
        0x01,
        ...Array.from({ length: 32 }, (_, index) => index),
        0xde,
        0xad,
      );
      const minGasLimit = 150_000;
      const currentlyCachedBalance =
        await new WalletTreasury().getCachedBalance(defaultProfile);
      const newNonce = currentlyCachedBalance.unshielded.nonce + 1n;

      executeSpy.mockResolvedValueOnce({
        buffer: new Uint8Array(),
        hash: phoenixTxResult.hash,
        nonce: newNonce,
      });

      vi.stubEnv("VITE_BRIDGE_CONTRACT_ID", bridgeContractId);
      history.session.recordSent.mockClear();

      await walletStore.depositEvmFunctionCall(address, amount, gas, {
        extraData,
        minGasLimit,
      });

      // Shown as the bridge's, with its DuskEVM address, until the archive has it.
      expect(history.session.recordSent).toHaveBeenCalledWith({
        amount: String(amount),
        bridge: { amount: String(amount), kind: "deposit", to: address },
        contractId: bridgeContractId,
        direction: "out",
        fnName: "depositETHToWithValue",
        hash: phoenixTxResult.hash,
        kind: "contract_call",
        privacy: "public",
      });

      expect(executeSpy).toHaveBeenCalledTimes(1);
      expect(executeSpy.mock.calls[0][0].attributes).toStrictEqual({
        amount: 0n,
        deposit: amount,
        gas,
        payload: {
          contractId: Array.from(bridgeContractId.match(/../g) ?? [], (byte) =>
            parseInt(byte, 16),
          ),
          fnArgs: encodeDepositArgs({
            amountLux: amount,
            extraData,
            minGasLimit,
            to: address,
          }),
          fnName: "depositETHToWithValue",
        },
        to: defaultProfile.account.toString(),
      });
      expect(updateNonceSpy).toHaveBeenCalledWith(defaultProfile, newNonce);
      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(1);
    });

    it.each([
      ["stakeWithSozu", "sozu_stake", amount, "out"],
      ["unstakeFromSozu", "sozu_unstake", 0n, "in"],
    ])(
      "should call Sozu's pool for %s, sending along what a stake stakes",
      async (method, fnName, deposit, direction) => {
        vi.useRealTimers();

        const poolId =
          "72883945ac1aa032a88543aacc9e358d1dfef07717094c05296ce675f23078f2";
        const currentlyCachedBalance =
          await new WalletTreasury().getCachedBalance(defaultProfile);
        const newNonce = currentlyCachedBalance.unshielded.nonce + 1n;

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: phoenixTxResult.hash,
          nonce: newNonce,
        });
        history.session.recordSent.mockClear();

        await walletStore[
          /** @type {"stakeWithSozu" | "unstakeFromSozu"} */ (method)
        ](poolId, amount, gas);

        expect(executeSpy).toHaveBeenCalledTimes(1);
        expect(executeSpy.mock.calls[0][0].attributes).toStrictEqual({
          amount: 0n,
          deposit,
          gas,
          payload: {
            contractId: Array.from(poolId.match(/../g) ?? [], (byte) =>
              parseInt(byte, 16),
            ),
            // 150 DUSK in lux, little-endian
            fnArgs: Uint8Array.of(0, 92, 178, 236, 34, 0, 0, 0),
            fnName,
          },
          to: defaultProfile.account.toString(),
        });
        expect(updateNonceSpy).toHaveBeenCalledWith(defaultProfile, newNonce);
        expect(history.session.recordSent).toHaveBeenCalledWith({
          amount: String(amount),
          contractId: poolId,
          direction,
          fnName,
          hash: phoenixTxResult.hash,
          kind: "contract_call",
          privacy: "public",
        });
      },
    );

    it.each(["proveWithdrawalTransaction", "finalizeWithdrawalTransaction"])(
      "should send %s as the withdrawals' package gave it, and record it as the bridge's call until the archive has it",
      async (fnName) => {
        vi.useRealTimers();

        const portalId = "14".repeat(32);
        const fnArgs = Uint8Array.of(1, 2, 3, 4);
        const currentlyCachedBalance =
          await new WalletTreasury().getCachedBalance(defaultProfile);

        executeSpy.mockResolvedValueOnce({
          buffer: new Uint8Array(),
          hash: phoenixTxResult.hash,
          nonce: currentlyCachedBalance.unshielded.nonce + 1n,
        });
        history.session.recordSent.mockClear();

        await walletStore.sendDuskEvmWithdrawalCall(
          { contractId: portalId, deposit: 0n, fnArgs, fnName },
          gas,
        );

        // Its arguments as given, to the Portal, from the account to itself,
        // with no DUSK sent along.
        expect(executeSpy).toHaveBeenCalledTimes(1);
        expect(executeSpy.mock.calls[0][0].attributes).toStrictEqual({
          amount: 0n,
          deposit: 0n,
          gas,
          payload: { contractId: Array(32).fill(0x14), fnArgs, fnName },
          to: defaultProfile.account.toString(),
        });
        expect(
          /** @type {any} */ (executeSpy.mock.calls[0][0].attributes).payload
            .fnArgs,
        ).toBe(fnArgs);
        expect(history.session.recordSent).toHaveBeenCalledWith({
          amount: "0",
          contractId: portalId,
          direction: "out",
          fnName,
          hash: phoenixTxResult.hash,
          kind: "contract_call",
          privacy: "public",
        });
      },
    );

    it.each([
      ["a deposit", { contractId: "14".repeat(32), deposit: 1n }],
      ["a contract ID that isn't one", { contractId: "0x14", deposit: 0n }],
    ])(
      "should send no withdrawal call with %s",
      async (_what, { contractId, deposit }) => {
        vi.useRealTimers();

        await expect(
          walletStore.sendDuskEvmWithdrawalCall(
            {
              contractId,
              deposit,
              fnArgs: Uint8Array.of(1),
              fnName: "proveWithdrawalTransaction",
            },
            gas,
          ),
        ).rejects.toThrow();
        expect(executeSpy).not.toHaveBeenCalled();
      },
    );

    it("should reject DuskEVM bridge deposits when the bridge contract is not configured", async () => {
      vi.useRealTimers();
      vi.stubEnv("VITE_BRIDGE_CONTRACT_ID", "");

      await expect(
        walletStore.depositEvmFunctionCall(
          "0x1111111111111111111111111111111111111111",
          amount,
          gas,
        ),
      ).rejects.toThrow("DuskEVM bridge contract id is not configured.");

      expect(executeSpy).not.toHaveBeenCalled();
      expect(treasuryUpdateSpy).not.toHaveBeenCalled();
    });
  });

  describe("Wallet store services", () => {
    beforeEach(async () => {
      walletStore.reset();

      await vi.runOnlyPendingTimersAsync();

      expect(get(walletStore)).toStrictEqual(initialState);

      await walletStore.init(profileGenerator);
      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);

      await vi.waitUntil(
        () => get(walletStore).syncStatus.isInProgress === false,
      );

      vi.clearAllTimers();

      const currentStore = get(walletStore);

      expect(currentStore.profiles).toHaveLength(2);
      expect(currentStore.profiles[0]).toBe(defaultProfile);
      expect(currentStore.profiles[1]).toBeDefined();
      expect(currentStore.initialized).toBe(true);
      expect(currentStore.syncStatus.isInProgress).toBe(false);

      const { currentProfile } = currentStore;

      expect(currentProfile).toBeDefined();

      treasuryUpdateSpy.mockClear();
      balanceSpy.mockClear();
      cacheClearSpy.mockClear();
      stakeInfoSpy.mockClear();
      setCachedBalanceSpy.mockClear();
      setCachedStakeInfoSpy.mockClear();
    });

    afterAll(() => {
      cacheClearSpy.mockRestore();
    });

    it.each([undefined, 123n, 0n])(
      "should respect explicit sync height %s and resume only when omitted",
      async (fromBlock) => {
        const cached = vi
          .spyOn(WalletTreasury.prototype, "getCachedSyncInfo")
          .mockResolvedValue({
            block: { hash: "known-hash", height: 100n },
            bookmark: 9n,
            lastFinalizedBlockHeight: 80n,
          });
        treasuryUpdateSpy.mockResolvedValueOnce(undefined);
        if (fromBlock === 0n) cacheClearSpy.mockResolvedValueOnce(undefined);
        try {
          await walletStore.sync(fromBlock);
          const actual = treasuryUpdateSpy.mock.calls[0][0];
          const normalized =
            actual instanceof Bookmark ? `bookmark:${actual.asUint()}` : actual;
          expect(normalized).toBe(
            fromBlock === undefined ? "bookmark:9" : fromBlock,
          );
          expect(cacheClearSpy).toHaveBeenCalledTimes(fromBlock === 0n ? 1 : 0);
        } finally {
          cached.mockRestore();
        }
      },
    );

    it.each([
      ["balance", "read"],
      ["balance", "cache"],
      ["stake", "read"],
      ["stake", "cache"],
    ])("should discard a pending %s %s after reset", async (kind, phase) => {
      const pending = Promise.withResolvers();
      const reader = kind === "balance" ? balanceSpy : stakeInfoSpy;
      const setter =
        kind === "balance" ? setCachedBalanceSpy : setCachedStakeInfoSpy;
      const paused = phase === "read" ? reader : setter;
      paused.mockReturnValueOnce(pending.promise);
      const refresh = walletStore.setCurrentProfile(defaultProfile);
      await vi.waitUntil(() => paused.mock.calls.length === 1);
      walletStore.reset();
      pending.resolve(
        phase === "read"
          ? kind === "balance"
            ? shielded
            : stakeInfo
          : undefined,
      );
      await refresh;
      expect(get(walletStore)).toStrictEqual(initialState);
      expect(setter).toHaveBeenCalledTimes(phase === "read" ? 0 : 1);
    });

    it.each(["balance", "stake"])(
      "should discard a pending %s refresh after switching profiles",
      async (kind) => {
        const pending = Promise.withResolvers();
        const setter =
          kind === "balance" ? setCachedBalanceSpy : setCachedStakeInfoSpy;
        setter.mockReturnValueOnce(pending.promise);
        const refresh = walletStore.setCurrentProfile(defaultProfile);
        await vi.waitUntil(() => setter.mock.calls.length === 1);
        balanceSpy
          .mockResolvedValueOnce(cachedBalance.shielded)
          .mockResolvedValueOnce(cachedBalance.unshielded);
        stakeInfoSpy.mockResolvedValueOnce(cachedStakeInfo);
        await walletStore.setCurrentProfile(get(walletStore).profiles[1]);
        const expected = get(walletStore);
        pending.resolve(undefined);
        await refresh;
        expect(get(walletStore)).toStrictEqual(expected);
      },
    );

    it("should cancel a pending clear-and-init on reset", async () => {
      const pending = Promise.withResolvers();
      cacheClearSpy.mockReturnValueOnce(pending.promise);
      const initialization = walletStore.clearLocalDataAndInit(
        profileGenerator,
        99n,
      );
      walletStore.reset();
      pending.resolve(undefined);
      await initialization;
      try {
        expect(get(walletStore)).toStrictEqual(initialState);
      } finally {
        walletStore.reset();
        await vi.runOnlyPendingTimersAsync();
      }
    });

    it("should keep only the newest pending clear-and-init", async () => {
      const firstClear = Promise.withResolvers();
      const secondClear = Promise.withResolvers();
      cacheClearSpy
        .mockReturnValueOnce(firstClear.promise)
        .mockReturnValueOnce(secondClear.promise);
      const newGenerator = new ProfileGenerator(() => new Uint8Array());
      const newProfile = await newGenerator.default;
      const first = walletStore.clearLocalDataAndInit(profileGenerator, 99n);
      const second = walletStore.clearLocalDataAndInit(newGenerator, 99n);
      try {
        firstClear.resolve(undefined);
        await first;
        expect(get(walletStore)).toStrictEqual(initialState);
        secondClear.resolve(undefined);
        await second;
        expect(get(walletStore).currentProfile).toBe(newProfile);
      } finally {
        firstClear.resolve(undefined);
        secondClear.resolve(undefined);
        await Promise.all([first, second]);
        walletStore.reset();
        await vi.runOnlyPendingTimersAsync();
      }
    });

    it("should expose a method to clear local data", async () => {
      vi.useRealTimers();
      keepVerifiedName("testnet", "some-account", "alice.dusk");
      rememberMigration({
        amountLux: "1000000000",
        createdAt: 1,
        hash: `0x${"a6".repeat(32)}`,
        recipient: "some-account",
        routeId: "bsc-to-dusk",
        sender: `0x${"11".repeat(20)}`,
      });

      await walletStore.clearLocalData();
      expect(cacheClearSpy).toHaveBeenCalledTimes(1);
      expect(getVerifiedName("testnet", "some-account")).toBe("");
      // The migrations this browser followed go with the wallet.
      expect(get(keptMigrations)).toStrictEqual([]);

      // The history kept in the browser goes too, and its work stops.
      expect(stopActivity).toHaveBeenCalled();
      expect(clearActivityStore).toHaveBeenCalledTimes(1);
      vi.useFakeTimers();
    });

    it("should stop the history when the wallet locks", () => {
      vi.mocked(stopActivity).mockClear();

      walletStore.reset();

      expect(stopActivity).toHaveBeenCalledTimes(1);
      expect(clearActivityStore).not.toHaveBeenCalled();
    });

    it("should start the current profile's history, kept in step with it", () => {
      const { currentProfile } = get(walletStore);

      expect(walletStore.startHistory()).toBe(history.session);
      expect(activityFor).toHaveBeenCalledWith(
        expect.objectContaining({
          account: String(currentProfile?.account),
          profileIndex: 0,
        }),
      );
    });

    it("should expose a method to clear local data and init the wallet", async () => {
      const newGenerator = new ProfileGenerator(() => new Uint8Array());
      const newProfile = await newGenerator.default;

      walletStore.clearLocalDataAndInit(newGenerator, 99n);

      await vi.advanceTimersByTimeAsync(AUTO_SYNC_INTERVAL - 1);
      vi.clearAllTimers();

      expect(cacheClearSpy).toHaveBeenCalledTimes(1);
      const finalState = get(walletStore);
      expect(finalState.profiles).toHaveLength(2);
      expect(finalState.profiles[0]).toBe(newProfile);
      expect(finalState.profiles[1]).toBeDefined(); // Don't check exact instance, just that it exists
      expect(finalState.currentProfile).toBe(newProfile);
      expect(finalState.initialized).toBe(true);
      expect(finalState.balance).toStrictEqual({ shielded, unshielded });
      expect(finalState.stakeInfo).toStrictEqual(stakeInfo);
      expect(treasuryUpdateSpy).toHaveBeenCalledTimes(1);
      expect(balanceSpy).toHaveBeenCalledTimes(2);
      expect(balanceSpy).toHaveBeenNthCalledWith(1, newProfile.address);
      expect(balanceSpy).toHaveBeenNthCalledWith(2, newProfile.account);
      expect(stakeInfoSpy).toHaveBeenCalledTimes(1);
      expect(stakeInfoSpy).toHaveBeenCalledWith(newProfile.account);
    });

    it("should expose a method to set the current profile and update the balance afterwards", async () => {
      const fakeExtraProfile = {
        account: {
          toString() {
            return "some-fake-account";
          },
        },
        address: {
          toString() {
            return "some-fake-address";
          },
        },
      };

      // nasty mutation for the sake of easy testing
      // @ts-expect-error we don't care for it to be a real profile
      get(walletStore).profiles.push(fakeExtraProfile);

      await expect(
        // @ts-expect-error we don't care to set a real profile
        walletStore.setCurrentProfile(fakeExtraProfile),
      ).resolves.toBeUndefined();

      expect(get(walletStore).currentProfile).toBe(fakeExtraProfile);
      expect(balanceSpy).toHaveBeenCalledTimes(2);
      expect(balanceSpy).toHaveBeenNthCalledWith(1, fakeExtraProfile.address);
      expect(balanceSpy).toHaveBeenNthCalledWith(2, fakeExtraProfile.account);
      expect(stakeInfoSpy).toHaveBeenCalledTimes(1);
      expect(stakeInfoSpy).toHaveBeenCalledWith(fakeExtraProfile.account);
      expect(setCachedBalanceSpy).toHaveBeenCalledTimes(1);
      // Read from what the last sync that got through read, though the one
      // since failed: kept with when that was.
      expect(get(walletStore).syncStatus.error).not.toBeNull();
      expect(setCachedBalanceSpy).toHaveBeenCalledWith(fakeExtraProfile, {
        readAt: get(walletStore).balanceReadAt,
        shielded: await balanceSpy.mock.results[0].value,
        unshielded: await balanceSpy.mock.results[1].value,
      });
      expect(setCachedStakeInfoSpy).toHaveBeenCalledTimes(1);
      expect(setCachedStakeInfoSpy).toHaveBeenCalledWith(fakeExtraProfile, {
        ...(await stakeInfoSpy.mock.results[0].value),
        readAt: get(walletStore).stakeReadAt,
      });
      expect(setCachedBalanceSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
        balanceSpy.mock.invocationCallOrder[1],
      );
      expect(setCachedStakeInfoSpy.mock.invocationCallOrder[0]).toBeGreaterThan(
        stakeInfoSpy.mock.invocationCallOrder[0],
      );
    });

    it("should reject with an error if the profile is not in the known list", async () => {
      // @ts-expect-error we don't care to set a real profile
      await expect(walletStore.setCurrentProfile({})).rejects.toThrow();
    });
  });
});

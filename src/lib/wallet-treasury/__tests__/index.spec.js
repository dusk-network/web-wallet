import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AccountSyncer, AddressSyncer, Bookkeeper } from "@dusk/w3sper";

import mockedWalletStore from "#lib/mocks/mockedWalletStore.js";

import { cachePendingNotesInfo } from "#lib/mock-data/index.js";
import {
  fillCacheDatabase,
  getCacheDatabase,
  sortNullifiers,
} from "#lib/test-helpers/index.js";
import networkStore from "#lib/stores/networkStore.js";

import WalletTreasury from "..";

/**
 * @template {Record<string, any>} T
 * @template {keyof T} K
 * @param {T[]} entries
 * @param {K} key
 * @returns {T[K][]}
 */
const pluckFrom = (entries, key) => entries.map((entry) => entry[key]);
import walletCache from "#lib/wallet-cache/index.js";

describe("WalletTreasury", () => {
  /** @type {WalletTreasury} */
  let walletTreasury;

  const getBlockHashByHeightSpy = vi
    .spyOn(networkStore, "getBlockHashByHeight")
    .mockResolvedValue("fake-block-hash");
  const { profiles } = mockedWalletStore.getMockedStoreValue();
  const db = getCacheDatabase();

  beforeAll(async () => {
    await fillCacheDatabase();
  });

  beforeEach(() => {
    walletTreasury = new WalletTreasury(profiles);
  });

  afterEach(async () => {
    await getCacheDatabase().delete({ disableAutoOpen: false });
    await fillCacheDatabase();
    getBlockHashByHeightSpy.mockClear();
  });

  afterAll(() => {
    getBlockHashByHeightSpy.mockRestore();
  });

  describe("Treasury interface", () => {
    /** @type {string} */
    let addressWithPendingNotes;

    /** @type {WalletCacheNote[]} */
    let expectedNotes;

    const nullifierToExclude = cachePendingNotesInfo[1].nullifier;
    const pendingNullifiersAsStrings = pluckFrom(
      cachePendingNotesInfo,
      "nullifier",
    ).map(String);
    const fakeKey = {
      toString() {
        return addressWithPendingNotes;
      },
    };

    beforeAll(async () => {
      await db.open();

      addressWithPendingNotes = (
        await db
          .table("unspentNotes")
          .where("nullifier")
          .equals(nullifierToExclude)
          .first()
      )?.address;

      if (!addressWithPendingNotes) {
        throw new Error(
          "A pending note with a nullifier present in unspent notes is missing",
        );
      }

      expectedNotes = await db
        .table("unspentNotes")
        .where("address")
        .equals(addressWithPendingNotes)
        .and(
          (note) =>
            !pendingNullifiersAsStrings.includes(
              new Uint8Array(note.nullifier).toString(),
            ),
        )
        .toArray()
        .then((entries) =>
          entries.map((entry) => ({
            ...entry,
            note: new Uint8Array(entry.note),
            nullifier: new Uint8Array(entry.nullifier),
          })),
        );

      db.close();
    });

    it("should implement the `account` method of the treasury interface to retrieve the moonlight account balance for a given identifier", async () => {
      const abortController = new AbortController();

      await walletTreasury.update(0n, () => {}, abortController.signal);

      // @ts-expect-error We don't care to pass a real `Key` object right now
      await expect(walletTreasury.account(fakeKey)).resolves.toStrictEqual(
        expect.objectContaining({
          nonce: expect.any(BigInt),
          value: expect.any(BigInt),
        }),
      );
    });

    it("should return a rejected promise if the `account` method isn't able to find the balance for the given identifier", async () => {
      // @ts-expect-error We don't care to pass a real `Key` object
      await expect(walletTreasury.account(fakeKey)).rejects.toThrow();
    });

    it("should implement the `address` method of the treasury interface to retrieve all non-pending unspent notes for a given identifier", async () => {
      // @ts-expect-error We don't care to pass a real `Key` object
      const unspentNotesMapA = await walletTreasury.address(fakeKey);

      // @ts-expect-error We don't care to pass a real `Key` object
      const unspentNotesMapB = await walletTreasury.address({
        toString() {
          return "non-existent address";
        },
      });

      expect(expectedNotes.length).toBe(unspentNotesMapA.size);
      expect(sortNullifiers(Array.from(unspentNotesMapA.keys()))).toStrictEqual(
        sortNullifiers(pluckFrom(expectedNotes, "nullifier")),
      );
      expect(
        sortNullifiers(Array.from(unspentNotesMapA.values())),
      ).toStrictEqual(sortNullifiers(pluckFrom(expectedNotes, "note")));
      expect(unspentNotesMapB).toStrictEqual(new Map());
    });

    it("should implement the `stakeInfo` method of the treasury interface to retrieve the stake info for a given account", async () => {
      const abortController = new AbortController();

      await walletTreasury.update(0n, () => {}, abortController.signal);

      // @ts-expect-error We don't care to pass a real `Key` object right now
      await expect(walletTreasury.stakeInfo(fakeKey)).resolves.toStrictEqual(
        expect.objectContaining({
          amount: expect.objectContaining({
            eligibility: expect.any(BigInt),
            locked: expect.any(BigInt),
            total: expect.any(BigInt),
            value: expect.any(BigInt),
          }),
          faults: expect.any(Number),
          hardFaults: expect.any(Number),
          reward: expect.any(BigInt),
        }),
      );
    });

    /** A sync whose notes stream brings no new notes. */
    const noNewNotes = () =>
      vi.spyOn(AddressSyncer.prototype, "notes").mockResolvedValueOnce(
        new ReadableStream({
          start(controller) {
            controller.close();
          },
        }),
      );

    /** @param {Uint8Array[]} nullifiers */
    const sorted = (nullifiers) => nullifiers.map(String).sort();

    it("should ask the network once a sync which notes are spent, keeping a new spend and undoing one of a rejected block", async () => {
      const unspentBefore = await walletCache.getUnspentNotesNullifiers();
      const spentBefore = await walletCache.getSpentNotesNullifiers();

      expect(unspentBefore.length).toBeGreaterThan(1);
      expect(spentBefore.length).toBeGreaterThan(1);

      // A note spent since the last sync, and one spent in a block that
      // was then rejected.
      const [newlySpent, ...stillUnspent] = unspentBefore;
      const [restored, ...stillSpent] = spentBefore;
      const onChain = new Set(sorted([newlySpent, ...stillSpent]));
      const notes = noNewNotes();
      const spent = vi
        .spyOn(AddressSyncer.prototype, "spent")
        .mockImplementation(async (nullifiers) =>
          nullifiers.filter((n) => onChain.has(String(n))).map((n) => n.buffer),
        );

      try {
        await walletTreasury.update(0n, () => {}, new AbortController().signal);

        expect(sorted(await walletCache.getUnspentNotesNullifiers())).toEqual(
          sorted([...stillUnspent, restored]),
        );
        expect(sorted(await walletCache.getSpentNotesNullifiers())).toEqual(
          sorted([...stillSpent, newlySpent]),
        );
        expect(spent).toHaveBeenCalledOnce();
        expect(sorted(spent.mock.calls[0][0])).toEqual(
          sorted([...unspentBefore, ...spentBefore]),
        );
      } finally {
        notes.mockRestore();
        spent.mockRestore();
      }
    });

    it("should ask the network about 1,000 notes at most a request", async () => {
      // A thousand more notes spent before, each with its own nullifier.
      await db.open();
      await db.table("spentNotes").bulkPut(
        Array.from({ length: 1000 }, (_, i) => ({
          address: "spent-before",
          note: new ArrayBuffer(8),
          nullifier: Uint32Array.of(i, 1, 2, 3, 4, 5, 6, 7).buffer,
        })),
      );
      db.close();

      const cached = sorted([
        ...(await walletCache.getUnspentNotesNullifiers()),
        ...(await walletCache.getSpentNotesNullifiers()),
      ]);
      const notes = noNewNotes();
      const spent = vi
        .spyOn(AddressSyncer.prototype, "spent")
        .mockImplementation(async (nullifiers) =>
          nullifiers.map((n) => n.buffer),
        );

      try {
        await walletTreasury.update(0n, () => {}, new AbortController().signal);

        expect(spent.mock.calls.map(([asked]) => asked.length)).toStrictEqual([
          1000, 20,
        ]);
        expect(sorted(spent.mock.calls.flatMap(([asked]) => asked))).toEqual(
          cached,
        );
      } finally {
        notes.mockRestore();
        spent.mockRestore();
      }
    });

    it("should not ask the network which notes are spent when there are none", async () => {
      await getCacheDatabase().delete({ disableAutoOpen: false });

      const notes = noNewNotes();
      const spent = vi.spyOn(AddressSyncer.prototype, "spent");

      try {
        await walletTreasury.update(0n, () => {}, new AbortController().signal);

        expect(spent).not.toHaveBeenCalled();
      } finally {
        notes.mockRestore();
        spent.mockRestore();
      }
    });

    it("should return a rejected promise if the `stakeInfo` method isn't able to find the stake info for the given account", async () => {
      await expect(
        // @ts-expect-error We don't care to pass a real `Key` object right now
        walletTreasury.stakeInfo({
          toString() {
            return "non-existent address";
          },
        }),
      ).rejects.toThrow();
    });

    it("should discard retained profiles and derived account state when reset", async () => {
      const balancesSpy = vi.spyOn(AccountSyncer.prototype, "balances");
      const stakesSpy = vi.spyOn(AccountSyncer.prototype, "stakes");
      const notesSpy = vi.spyOn(AddressSyncer.prototype, "notes");

      await walletTreasury.update(0n, () => {}, new AbortController().signal);

      // @ts-expect-error We only need an index accepted by the treasury mock.
      await expect(walletTreasury.account(0)).resolves.toBeDefined();

      walletTreasury.reset();

      // @ts-expect-error We only need an index accepted by the treasury mock.
      await expect(walletTreasury.account(0)).rejects.toThrow();
      // @ts-expect-error We only need an index accepted by the treasury mock.
      await expect(walletTreasury.stakeInfo(0)).rejects.toThrow();

      await walletTreasury.update(0n, () => {}, new AbortController().signal);

      expect(balancesSpy).toHaveBeenLastCalledWith([]);
      expect(stakesSpy).toHaveBeenLastCalledWith([]);
      expect(notesSpy).toHaveBeenLastCalledWith([], expect.any(Object));

      balancesSpy.mockRestore();
      stakesSpy.mockRestore();
      notesSpy.mockRestore();
    });

    it("should stop cache writes after reset during the spent lookup", async () => {
      const pending = Promise.withResolvers();
      const spentSpy = vi
        .spyOn(AddressSyncer.prototype, "spent")
        .mockReturnValueOnce(pending.promise);
      const spendNotesSpy = vi.spyOn(walletCache, "spendNotes");
      const unspendNotesSpy = vi.spyOn(walletCache, "unspendNotes");
      const setSyncInfoSpy = vi.spyOn(walletCache, "setSyncInfo");
      try {
        const update = walletTreasury
          .update(0n, () => {}, new AbortController().signal)
          .then(
            () => null,
            (error) => error,
          );
        await vi.waitUntil(() => spentSpy.mock.calls.length === 1);
        walletTreasury.reset();
        spendNotesSpy.mockClear();
        unspendNotesSpy.mockClear();
        setSyncInfoSpy.mockClear();
        pending.resolve([]);
        const outcome = await update;
        expect(spendNotesSpy).not.toHaveBeenCalled();
        expect(unspendNotesSpy).not.toHaveBeenCalled();
        expect(setSyncInfoSpy).not.toHaveBeenCalled();
        expect(outcome).toBeInstanceOf(Error);
      } finally {
        pending.resolve([]);
        spentSpy.mockRestore();
        spendNotesSpy.mockRestore();
        unspendNotesSpy.mockRestore();
        setSyncInfoSpy.mockRestore();
      }
    });

    it("should discard sync metadata resolved after reset", async () => {
      const pending = Promise.withResolvers();
      const heightSpy = vi
        .spyOn(networkStore, "getLastFinalizedBlockHeight")
        .mockReturnValueOnce(pending.promise);
      const setSyncInfoSpy = vi.spyOn(walletCache, "setSyncInfo");
      try {
        const update = walletTreasury
          .update(0n, () => {}, new AbortController().signal)
          .then(
            () => null,
            (error) => error,
          );
        await vi.waitUntil(() => heightSpy.mock.calls.length === 1);
        walletTreasury.reset();
        pending.resolve(0n);
        expect(await update).toBeInstanceOf(Error);
        expect(setSyncInfoSpy).not.toHaveBeenCalled();
      } finally {
        pending.resolve(0n);
        heightSpy.mockRestore();
        setSyncInfoSpy.mockRestore();
      }
    });

    it("should remove sync listeners when an update fails", async () => {
      const error = new Error("Unable to retrieve balances");
      const balancesSpy = vi
        .spyOn(AccountSyncer.prototype, "balances")
        .mockRejectedValueOnce(error);
      const addEventListenerSpy = vi.spyOn(
        AddressSyncer.prototype,
        "addEventListener",
      );
      const removeEventListenerSpy = vi.spyOn(
        AddressSyncer.prototype,
        "removeEventListener",
      );

      try {
        await expect(
          walletTreasury.update(0n, () => {}, new AbortController().signal),
        ).rejects.toBe(error);

        expect(addEventListenerSpy).toHaveBeenCalledTimes(2);
        expect(removeEventListenerSpy.mock.calls).toStrictEqual(
          addEventListenerSpy.mock.calls,
        );

        await expect(
          walletTreasury.update(0n, () => {}, new AbortController().signal),
        ).resolves.toBeUndefined();

        expect(addEventListenerSpy).toHaveBeenCalledTimes(4);
        expect(removeEventListenerSpy.mock.calls).toStrictEqual(
          addEventListenerSpy.mock.calls,
        );
      } finally {
        balancesSpy.mockRestore();
        addEventListenerSpy.mockRestore();
        removeEventListenerSpy.mockRestore();
      }
    });
  });

  describe("Cache access methods", () => {
    it("should expose a method to clear the local cache", async () => {
      // Right now we just call the cache method,
      // so we won't repeat the wallet-cache test here.
      const clearCacheSpy = vi
        .spyOn(walletCache, "clear")
        .mockResolvedValue(undefined);

      await walletTreasury.clearCache();

      expect(clearCacheSpy).toHaveBeenCalledTimes(1);

      clearCacheSpy.mockRestore();
    });

    it("should expose a method to get the cached balance", async () => {
      const expected = await walletCache.getBalanceInfo(
        profiles[0].address.toString(),
      );

      await expect(
        walletTreasury.getCachedBalance(profiles[0]),
      ).resolves.toStrictEqual(expected);
    });

    it("should expose a method to get the cached sync info", async () => {
      const expected = await walletCache.getSyncInfo();

      await expect(walletTreasury.getCachedSyncInfo()).resolves.toStrictEqual(
        expected,
      );
    });

    it("should expose a method to get the cached stake info", async () => {
      const expected = await walletCache.getStakeInfo(
        profiles[0].address.toString(),
      );

      await expect(
        walletTreasury.getCachedStakeInfo(profiles[0]),
      ).resolves.toStrictEqual(expected);
    });

    it("should expose a method to cache the balance of a given profile", async () => {
      const address = profiles[0].address.toString();
      const currentBalance = await walletCache.getBalanceInfo(address);
      const newBalance = {
        shielded: {
          spendable: currentBalance.shielded.spendable * 2n,
          value: currentBalance.shielded.value * 2n,
        },
        unshielded: {
          nonce: currentBalance.unshielded.nonce * 3n,
          value: currentBalance.unshielded.value * 3n,
        },
      };

      await walletTreasury.setCachedBalance(profiles[0], newBalance);

      await expect(walletCache.getBalanceInfo(address)).resolves.toStrictEqual(
        newBalance,
      );
    });

    it("should expose a method to cache the stake info", async () => {
      // Right now we just call the cache method,
      // so we won't repeat the wallet-cache test here.
      const setCachedStakeInfoSpy = vi
        .spyOn(walletCache, "setStakeInfo")
        .mockResolvedValue(undefined);

      const fakeStakeInfo = {};

      // @ts-ignore we don't care to pass the correct type here
      await walletTreasury.setCachedStakeInfo(profiles[0], fakeStakeInfo);

      expect(setCachedStakeInfoSpy).toHaveBeenCalledTimes(1);
      expect(setCachedStakeInfoSpy).toHaveBeenCalledWith(
        profiles[0].account.toString(),
        fakeStakeInfo,
      );

      setCachedStakeInfoSpy.mockRestore();
    });

    it("should expose a method to add notes to the pending notes cache", async () => {
      // Right now we just call the cache method,
      // so we won't repeat the wallet-cache test here.
      const setPendingNotesSpy = vi
        .spyOn(walletCache, "setPendingNotesInfo")
        .mockResolvedValue(undefined);

      const nullifiers = [new Uint8Array().fill(0)];
      const txHash = "some-tx-hash";

      await walletTreasury.updateCachedPendingNotes(nullifiers, txHash);

      expect(setPendingNotesSpy).toHaveBeenCalledTimes(1);
      expect(setPendingNotesSpy).toHaveBeenCalledWith(nullifiers, txHash);

      setPendingNotesSpy.mockRestore();
    });

    it("should give a send the nonce after one sent before the node's balance has that one, until it's out of the node's queue", async () => {
      const { signal } = new AbortController();
      const nonceOf = async () =>
        (
          await new Bookkeeper(walletTreasury)
            .as(profiles[0])
            .info.balance("account")
        ).nonce;

      await walletTreasury.update(0n, () => {}, signal);

      const before = await nonceOf();

      // The first send took the one after; the node has it in its queue
      // only, and a sync reads its balance from before all the same.
      await walletTreasury.updateCachedNonce(profiles[0], before + 1n);
      await walletTreasury.update(0n, () => {}, signal);

      expect(await nonceOf()).toBe(before + 1n);
      // Not another profile's.
      await expect(
        walletTreasury.account(profiles[1].account),
      ).resolves.toMatchObject({ nonce: before });

      // Dropped from the queue, the next takes it again.
      walletTreasury.forgetSentNonce(profiles[0], before + 1n);

      expect(await nonceOf()).toBe(before);

      // In a block, the node's balance has it, and more sent from elsewhere.
      await walletTreasury.updateCachedNonce(profiles[0], before + 1n);
      vi.spyOn(AccountSyncer.prototype, "balances").mockResolvedValueOnce(
        profiles.map(() => ({ nonce: before + 5n, value: 1n })),
      );
      await walletTreasury.update(0n, () => {}, signal);

      expect(await nonceOf()).toBe(before + 5n);
    });

    it("should expose a method to update the unshielded nonce", async () => {
      const address = profiles[0].address.toString();
      const currentlyCachedBalance = await walletCache.getBalanceInfo(address);
      const newNonce = currentlyCachedBalance.unshielded.nonce + 1n;

      await walletTreasury.updateCachedNonce(profiles[0], newNonce);

      await expect(walletCache.getBalanceInfo(address)).resolves.toStrictEqual({
        ...currentlyCachedBalance,
        unshielded: {
          ...currentlyCachedBalance.unshielded,
          nonce: newNonce,
        },
      });
    });
  });
});

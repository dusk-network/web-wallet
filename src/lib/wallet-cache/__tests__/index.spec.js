import { beforeEach, describe, expect, it } from "vitest";
import {
  cacheBalances,
  cachePendingNotesInfo,
  cacheSozuPositions,
  cacheSpentNotes,
  cacheStakeInfo,
  cacheSyncInfo,
  cacheUnspentNotes,
} from "#lib/mock-data/index.js";
import {
  fillCacheDatabase,
  getCacheDatabase,
  sortByNullifier,
  sortNullifiers,
} from "#lib/test-helpers/index.js";
import notesArrayToMap from "#lib/wallet/notesArrayToMap.js";

import walletCache from "..";

/**
 * @template {Record<string, any>} T
 * @template {keyof T} K
 * @param {T[]} entries
 * @param {K} key
 * @returns {T[K][]}
 */
const pluckFrom = (entries, key) => entries.map((entry) => entry[key]);

/**
 * @template T
 * @param {T[]} entries
 * @returns {[T[], T[]]}
 */
const splitAtTwo = (entries) => [entries.slice(0, 2), entries.slice(2)];

describe("Wallet cache", () => {
  const db = getCacheDatabase();

  beforeEach(async () => {
    await getCacheDatabase().delete({ disableAutoOpen: false });
    await fillCacheDatabase();
  });

  describe("Reading and clearing the cache", async () => {
    const addresses = [...new Set(pluckFrom(cacheSpentNotes, "address"))].slice(
      0,
      2,
    );
    const addressA = addresses[0];

    /** @type {(entries: WalletCacheNote[]) => WalletCacheNote[]} */
    const filterByAddressA = (entries) =>
      entries.filter((entry) => entry.address === addressA);

    /** @type {(entries: WalletCacheNote[]) => WalletCacheNote[]} */
    const filterByAddresses = (entries) =>
      entries.filter((entry) => addresses.includes(entry.address));

    it("should expose a method to clear the database", async () => {
      await db.open();

      for (const table of db.tables) {
        await expect(table.count()).resolves.toBeGreaterThan(0);
      }

      /**
       * Closing the db to suppress the warning about another
       * connection wanting to delete the database.
       */
      db.close();

      await walletCache.clear();

      await db.open();

      for (const table of db.tables) {
        await expect(table.count()).resolves.toBe(0);
      }

      db.close();
    });

    it("should expose a method to retrieve the cached balance for a given address", async () => {
      for (const balanceInfo of cacheBalances) {
        await expect(
          walletCache.getBalanceInfo(balanceInfo.address),
        ).resolves.toStrictEqual(balanceInfo.balance);
      }
    });

    it("should return an empty balance if none is stored in the cache for the supplied address", async () => {
      await expect(
        walletCache.getBalanceInfo("fake-address"),
      ).resolves.toStrictEqual({
        shielded: { spendable: 0n, value: 0n },
        unshielded: { nonce: 0n, value: 0n },
      });
    });

    it("should expose a method to retrieve the pending notes info and optionally filter them by their nullifiers", async () => {
      const pendingDbNotesInfo = sortByNullifier(
        await walletCache.getPendingNotesInfo(),
      );
      const nullifiers = pluckFrom(pendingDbNotesInfo, "nullifier").slice(0, 2);
      const pendingNotesInfo = sortByNullifier(cachePendingNotesInfo);
      const pendingDbNotesInfoByNullifiers = sortByNullifier(
        await walletCache.getPendingNotesInfo(nullifiers),
      );
      const pendingNotesInfoByNullifiers = pendingNotesInfo.slice(0, 2);

      expect(pendingDbNotesInfo).toStrictEqual(pendingNotesInfo);
      expect(pendingDbNotesInfoByNullifiers).toStrictEqual(
        pendingNotesInfoByNullifiers,
      );
      await expect(
        walletCache.getPendingNotesInfo([Uint8Array.of(1, 2, 3)]),
      ).resolves.toStrictEqual([]);
    });

    it("should expose a method to retrieve the spent notes and optionally filter them by their address", async () => {
      const spentDbNotes = sortByNullifier(await walletCache.getSpentNotes());
      const spentNotes = sortByNullifier(cacheSpentNotes);
      const spentDbNotesByAddressA = sortByNullifier(
        await walletCache.getSpentNotes([addressA]),
      );
      const spentDbNotesByAddresses = sortByNullifier(
        await walletCache.getSpentNotes(addresses),
      );
      const spentNotesByAddressA = filterByAddressA(spentNotes);
      const spentNotesByAddresses = filterByAddresses(spentNotes);

      expect(spentDbNotes).toStrictEqual(spentNotes);
      expect(spentDbNotesByAddresses).toStrictEqual(spentNotesByAddresses);
      expect(
        sortByNullifier(await walletCache.getSpentNotes([])),
      ).toStrictEqual(spentNotes);
      expect(spentDbNotesByAddressA).toStrictEqual(spentNotesByAddressA);
      await expect(walletCache.getSpentNotes(["foo"])).resolves.toStrictEqual(
        [],
      );
    });

    it("should expose a method to retrieve the spent notes nullifiers and optionally filter them by their address", async () => {
      const spentDbNullifiers = sortNullifiers(
        await walletCache.getSpentNotesNullifiers(),
      );
      const spentNullifiers = sortNullifiers(
        pluckFrom(cacheSpentNotes, "nullifier"),
      );
      const spentDbNullifiersByAddressA = sortNullifiers(
        await walletCache.getSpentNotesNullifiers([addressA]),
      );
      const spentDbNullifiersByAddresses = sortNullifiers(
        await walletCache.getSpentNotesNullifiers(addresses),
      );
      const spentNullifiersByAddressA = pluckFrom(
        sortByNullifier(filterByAddressA(cacheSpentNotes)),
        "nullifier",
      );
      const spentNullifiersByAddresses = pluckFrom(
        sortByNullifier(filterByAddresses(cacheSpentNotes)),
        "nullifier",
      );

      expect(spentDbNullifiers).toStrictEqual(spentNullifiers);
      expect(spentDbNullifiersByAddresses).toStrictEqual(
        spentNullifiersByAddresses,
      );
      expect(
        sortNullifiers(await walletCache.getSpentNotesNullifiers([])),
      ).toStrictEqual(spentNullifiers);
      expect(spentDbNullifiersByAddressA).toStrictEqual(
        spentNullifiersByAddressA,
      );
      await expect(
        walletCache.getSpentNotesNullifiers(["foo"]),
      ).resolves.toStrictEqual([]);
    });

    it("should expose a method to retrieve the cached stake info for a given account", async () => {
      for (const stakeInfo of cacheStakeInfo) {
        await expect(
          walletCache.getStakeInfo(stakeInfo.account),
        ).resolves.toStrictEqual(stakeInfo.stakeInfo);
      }
    });

    it('should return "empty" stake info if none is stored in the cache for the given account', async () => {
      await expect(
        walletCache.getStakeInfo("fake-account"),
      ).resolves.toStrictEqual({
        amount: null,
        faults: 0,
        hardFaults: 0,
        reward: 0n,
      });
    });

    it("should give what an account held with Sozu as read last, and nothing for one never read", async () => {
      await expect(
        walletCache.getSozuPosition(cacheSozuPositions[0].account),
      ).resolves.toStrictEqual(cacheSozuPositions[0].position);
      await expect(
        walletCache.getSozuPosition("fake-account"),
      ).resolves.toBeNull();
    });

    it("should expose a method to retrieve the sync info, which returns empty info if there is no info stored", async () => {
      await expect(walletCache.getSyncInfo()).resolves.toStrictEqual(
        cacheSyncInfo[0],
      );

      await walletCache.clear();

      await expect(walletCache.getSyncInfo()).resolves.toStrictEqual({
        block: {
          hash: "",
          height: 0n,
        },
        bookmark: 0n,
        lastFinalizedBlockHeight: 0n,
      });
    });

    it("should expose a method to retrieve the unspent notes and optionally filter them by their address", async () => {
      const unspentDbNotes = sortByNullifier(
        await walletCache.getUnspentNotes(),
      );
      const unspentNotes = sortByNullifier(cacheUnspentNotes);
      const unspentDbNotesByAddressA = sortByNullifier(
        await walletCache.getUnspentNotes([addressA]),
      );
      const unspentDbNotesByAddresses = sortByNullifier(
        await walletCache.getUnspentNotes(addresses),
      );
      const unspentNotesByAddressA = filterByAddressA(unspentNotes);
      const unspentNotesByAddresses = filterByAddresses(unspentNotes);

      expect(unspentDbNotes).toStrictEqual(unspentNotes);
      expect(unspentDbNotesByAddresses).toStrictEqual(unspentNotesByAddresses);
      expect(
        sortByNullifier(await walletCache.getUnspentNotes([])),
      ).toStrictEqual(unspentNotes);
      expect(unspentDbNotesByAddressA).toStrictEqual(unspentNotesByAddressA);
      await expect(walletCache.getUnspentNotes(["foo"])).resolves.toStrictEqual(
        [],
      );
    });

    it("should expose a method to retrieve the unspent notes nullifiers and optionally filter them by their address", async () => {
      const unspentDbNullifiers = sortNullifiers(
        await walletCache.getUnspentNotesNullifiers(),
      );
      const unspentNullifiers = sortNullifiers(
        pluckFrom(cacheUnspentNotes, "nullifier"),
      );
      const unspentDbNullifiersByAddressA = sortNullifiers(
        await walletCache.getUnspentNotesNullifiers([addressA]),
      );
      const unspentDbNullifiersByAddresses = sortNullifiers(
        await walletCache.getUnspentNotesNullifiers(addresses),
      );
      const unspentNullifiersByAddressA = pluckFrom(
        sortByNullifier(filterByAddressA(cacheUnspentNotes)),
        "nullifier",
      );
      const unspentNullifiersByAddresses = pluckFrom(
        sortByNullifier(filterByAddresses(cacheUnspentNotes)),
        "nullifier",
      );

      expect(unspentDbNullifiers).toStrictEqual(unspentNullifiers);
      expect(unspentDbNullifiersByAddresses).toStrictEqual(
        unspentNullifiersByAddresses,
      );
      expect(
        sortNullifiers(await walletCache.getUnspentNotesNullifiers([])),
      ).toStrictEqual(unspentNullifiers);
      expect(unspentDbNullifiersByAddressA).toStrictEqual(
        unspentNullifiersByAddressA,
      );
      await expect(
        walletCache.getUnspentNotesNullifiers(["foo"]),
      ).resolves.toStrictEqual([]);
    });
  });

  describe("Adding notes", () => {
    /** @type {WalletCacheSyncInfo} */
    let currentSyncInfo;

    /** @type {NotesSyncInfo} */
    let newNotesSyncInfo;

    /** @type {WalletCacheSyncInfo} */
    let newSyncInfo;

    const address = cacheUnspentNotes[0].address;

    /** @type {(note: WalletCacheNote) => boolean} */
    const hasTestAddress = (note) => note.address === address;

    /** @type {WalletCacheNote} */
    const newNote = {
      address,
      note: new Uint8Array(),
      nullifier: new Uint8Array(32).fill(0),
    };

    beforeEach(async () => {
      currentSyncInfo = await walletCache.getSyncInfo();

      expect(currentSyncInfo.block.height).toBeGreaterThan(0n);
      expect(currentSyncInfo.bookmark).toBeGreaterThan(0n);

      newNotesSyncInfo = {
        block: {
          hash: "",
          height: currentSyncInfo.block.height + 99n,
        },
        bookmark: currentSyncInfo.bookmark + 90n,
      };

      newSyncInfo = {
        ...newNotesSyncInfo,
        lastFinalizedBlockHeight: currentSyncInfo.lastFinalizedBlockHeight,
      };
    });

    it("should expose a method to add new notes to the unspent list", async () => {
      /*
       * We just pick some notes to add from the spent list for the test,
       * as we just need to see that they are added.
       * Notes can't go from spent to unspent anyway.
       */
      const unspentNotesToAdd = cacheSpentNotes.map((note) => ({
        ...note,
        address,
      }));

      const unspentNoteDuplicate = cacheUnspentNotes.find(hasTestAddress);

      if (!unspentNoteDuplicate) {
        throw new Error(
          "No suitable unspent note found to setup the duplicate test",
        );
      }

      /*
       * We also pick an existing unspent note to verify
       * that duplicates aren't being added.
       */
      const newNotes = unspentNotesToAdd.concat(
        newNote,
        structuredClone(unspentNoteDuplicate),
      );
      const expectedUnspentNotes = cacheUnspentNotes.concat(
        newNote,
        unspentNotesToAdd,
      );

      await walletCache.addUnspentNotes(newNotes, newNotesSyncInfo);

      await expect(
        walletCache.getUnspentNotes().then(sortByNullifier),
      ).resolves.toStrictEqual(sortByNullifier(expectedUnspentNotes));
      await expect(walletCache.getSyncInfo()).resolves.toStrictEqual(
        newSyncInfo,
      );
    });

    it("should leave the unspent notes and the sync info as they were if an error occurs during insertion", async () => {
      // @ts-expect-error
      const newNotes = cacheSpentNotes.concat({});

      await expect(
        walletCache.addUnspentNotes(newNotes, newNotesSyncInfo),
      ).rejects.toBeInstanceOf(Error);

      expect(sortByNullifier(cacheUnspentNotes)).toStrictEqual(
        sortByNullifier(await walletCache.getUnspentNotes()),
      );
      await expect(walletCache.getSyncInfo()).resolves.toStrictEqual(
        currentSyncInfo,
      );
    });
  });

  describe("Spending notes", () => {
    it("should expose a method to move a group of notes from the unspent to the spent table", async () => {
      /** @type {(entry: { nullifier: Uint8Array<ArrayBuffer> }) => Uint8Array<ArrayBuffer>} */
      const getNullifier = (entry) => entry.nullifier;
      const [pendingToSpend, expectedPending] = await walletCache
        .getPendingNotesInfo()
        .then(sortByNullifier)
        .then(splitAtTwo);

      // checks to ensure we have enough meaningful data for the test
      expect(pendingToSpend.length).toBe(2);
      expect(expectedPending.length).toBeGreaterThan(0);

      const pendingNullifiersLookup = new Set(
        pendingToSpend.map((entry) => String(getNullifier(entry))),
      );

      const [expectedNotesToBeSpent, expectedUnspentNotes] = await walletCache
        .getUnspentNotes()
        .then(sortByNullifier)
        .then((notes) => [
          notes.filter((note) =>
            pendingNullifiersLookup.has(note.nullifier.toString()),
          ),
          notes.filter(
            (note) => !pendingNullifiersLookup.has(note.nullifier.toString()),
          ),
        ]);

      const expectedSpentNotes = await walletCache
        .getSpentNotes()
        .then((notes) => notes.concat(expectedNotesToBeSpent))
        .then(sortByNullifier);

      // checks to ensure we have enough meaningful data for the test
      expect(expectedNotesToBeSpent.length).toBeGreaterThan(0);
      expect(expectedUnspentNotes.length).toBeGreaterThan(0);
      expect(expectedSpentNotes.length).toBeGreaterThan(0);

      const nullifiersToSpend = pendingToSpend
        .map(getNullifier)
        .concat(expectedNotesToBeSpent.map(getNullifier));

      await walletCache.spendNotes(nullifiersToSpend);

      await expect(
        walletCache.getUnspentNotes().then(sortByNullifier),
      ).resolves.toStrictEqual(expectedUnspentNotes);
      await expect(
        walletCache.getPendingNotesInfo().then(sortByNullifier),
      ).resolves.toStrictEqual(expectedPending);
      await expect(
        walletCache.getSpentNotes().then(sortByNullifier),
      ).resolves.toStrictEqual(expectedSpentNotes);
    });

    it("should leave the database as is if the array of nullifiers to spend is empty", async () => {
      const currentPendingInfo = await walletCache.getPendingNotesInfo();
      const currentSpentNotes = await walletCache.getSpentNotes();
      const currentUnspentNotes = await walletCache.getUnspentNotes();

      await walletCache.spendNotes([]);

      await expect(walletCache.getPendingNotesInfo()).resolves.toStrictEqual(
        currentPendingInfo,
      );
      await expect(walletCache.getSpentNotes()).resolves.toStrictEqual(
        currentSpentNotes,
      );
      await expect(walletCache.getUnspentNotes()).resolves.toStrictEqual(
        currentUnspentNotes,
      );
    });

    it("should leave the database as is if the received nullifiers aren't in the unspent list", async () => {
      const currentPendingInfo = await walletCache.getPendingNotesInfo();
      const currentSpentNotes = await walletCache.getSpentNotes();
      const currentUnspentNotes = await walletCache.getUnspentNotes();
      const nonExistingNullifiers = pluckFrom(currentSpentNotes, "nullifier");

      await walletCache.spendNotes(nonExistingNullifiers);

      await expect(walletCache.getPendingNotesInfo()).resolves.toStrictEqual(
        currentPendingInfo,
      );
      await expect(walletCache.getSpentNotes()).resolves.toStrictEqual(
        currentSpentNotes,
      );
      await expect(walletCache.getUnspentNotes()).resolves.toStrictEqual(
        currentUnspentNotes,
      );
    });

    it("should leave the database as is if an error occurs during the spend procedure", async () => {
      const currentPendingInfo = await walletCache.getPendingNotesInfo();
      const currentSpentNotes = await walletCache.getSpentNotes();
      const currentUnspentNotes = await walletCache.getUnspentNotes();

      // @ts-expect-error We are passing an invalid value on purpose
      await walletCache.spendNotes(() => {});

      await expect(walletCache.getPendingNotesInfo()).resolves.toStrictEqual(
        currentPendingInfo,
      );
      await expect(walletCache.getSpentNotes()).resolves.toStrictEqual(
        currentSpentNotes,
      );
      await expect(walletCache.getUnspentNotes()).resolves.toStrictEqual(
        currentUnspentNotes,
      );
    });
  });

  describe("Unspending notes", () => {
    it("should expose a method to move a group of notes from the spent to the unspent table", async () => {
      const currentPendingInfo = await walletCache.getPendingNotesInfo();
      const [notesToUnspend, expectedSpentNotes] = await walletCache
        .getSpentNotes()
        .then(sortByNullifier)
        .then(splitAtTwo);
      const expectedUnspentNotes = await walletCache
        .getUnspentNotes()
        .then((notes) => notes.concat(notesToUnspend))
        .then(sortByNullifier);

      // checks to ensure we have enough meaningful data for the test
      expect(notesToUnspend.length).toBeGreaterThan(0);
      expect(expectedSpentNotes.length).toBeGreaterThan(0);

      await walletCache.unspendNotes(pluckFrom(notesToUnspend, "nullifier"));

      await expect(walletCache.getPendingNotesInfo()).resolves.toStrictEqual(
        currentPendingInfo,
      );
      await expect(
        walletCache.getUnspentNotes().then(sortByNullifier),
      ).resolves.toStrictEqual(expectedUnspentNotes);
      await expect(
        walletCache.getSpentNotes().then(sortByNullifier),
      ).resolves.toStrictEqual(expectedSpentNotes);
    });

    it("should leave the database as is if the array of nullifiers to unspend is empty", async () => {
      const currentPendingInfo = await walletCache.getPendingNotesInfo();
      const currentSpentNotes = await walletCache.getSpentNotes();
      const currentUnspentNotes = await walletCache.getUnspentNotes();

      await walletCache.unspendNotes([]);

      await expect(walletCache.getPendingNotesInfo()).resolves.toStrictEqual(
        currentPendingInfo,
      );
      await expect(walletCache.getSpentNotes()).resolves.toStrictEqual(
        currentSpentNotes,
      );
      await expect(walletCache.getUnspentNotes()).resolves.toStrictEqual(
        currentUnspentNotes,
      );
    });

    it("should leave the database as is if the received nullifiers aren't in the spent list", async () => {
      const currentPendingInfo = await walletCache.getPendingNotesInfo();
      const currentSpentNotes = await walletCache.getSpentNotes();
      const currentUnspentNotes = await walletCache.getUnspentNotes();
      const nonExistingNullifiers = pluckFrom(currentUnspentNotes, "nullifier");

      await walletCache.unspendNotes(nonExistingNullifiers);

      await expect(walletCache.getPendingNotesInfo()).resolves.toStrictEqual(
        currentPendingInfo,
      );
      await expect(walletCache.getSpentNotes()).resolves.toStrictEqual(
        currentSpentNotes,
      );
      await expect(walletCache.getUnspentNotes()).resolves.toStrictEqual(
        currentUnspentNotes,
      );
    });

    it("should leave the database as is if an error occurs during the unspend procedure", async () => {
      const currentPendingInfo = await walletCache.getPendingNotesInfo();
      const currentSpentNotes = await walletCache.getSpentNotes();
      const currentUnspentNotes = await walletCache.getUnspentNotes();

      // @ts-expect-error We are passing an invalid value on purpose
      await walletCache.unspendNotes(() => {});

      await expect(walletCache.getPendingNotesInfo()).resolves.toStrictEqual(
        currentPendingInfo,
      );
      await expect(walletCache.getSpentNotes()).resolves.toStrictEqual(
        currentSpentNotes,
      );
      await expect(walletCache.getUnspentNotes()).resolves.toStrictEqual(
        currentUnspentNotes,
      );
    });
  });

  describe("Utilities", () => {
    it("should expose a method to set the balance of a given address", async () => {
      const newBalance = {
        address: "fake-address",
        balance: {
          shielded: {
            spendable: 123n,
            value: 456n,
          },
          unshielded: {
            nonce: 7n,
            value: 345n,
          },
        },
      };

      await walletCache.setBalanceInfo(newBalance.address, newBalance.balance);

      for (const balanceInfo of cacheBalances.concat(newBalance)) {
        await expect(
          walletCache.getBalanceInfo(balanceInfo.address),
        ).resolves.toStrictEqual(balanceInfo.balance);
      }

      // overwrite test
      const modifiedBalance = {
        ...newBalance.balance,
        shielded: {
          ...newBalance.balance.shielded,
          value: newBalance.balance.shielded.value + 345n,
        },
      };

      await walletCache.setBalanceInfo(
        cacheBalances[0].address,
        modifiedBalance,
      );

      await expect(
        walletCache.getBalanceInfo(cacheBalances[0].address),
      ).resolves.toStrictEqual(modifiedBalance);
    });

    it("should expose a method to set a group of notes as pending", async () => {
      const existingPendingNullifiersAsStrings = await walletCache
        .getPendingNotesInfo()
        .then((entries) => entries.map(({ nullifier }) => String(nullifier)));

      /** @type {(notes: WalletCacheNote[]) => WalletCacheNote[]} */
      const getTwoSpendableNotes = (notes) =>
        notes
          .filter(
            (note) =>
              !existingPendingNullifiersAsStrings.includes(
                note.nullifier.toString(),
              ),
          )
          .slice(0, 2);
      const spendableNotes = getTwoSpendableNotes(cacheUnspentNotes);

      // ensure we have the necessary data
      expect(spendableNotes.length).toBe(2);

      const spendableNullifiers = pluckFrom(spendableNotes, "nullifier");
      const expectedInfo = sortByNullifier(
        spendableNullifiers.map((nullifier) => ({
          nullifier,
          txId: "some-tx-id",
        })),
      );

      await walletCache.setPendingNotesInfo(spendableNullifiers, "some-tx-id");

      await expect(
        walletCache
          .getPendingNotesInfo(spendableNullifiers)
          .then(sortByNullifier),
      ).resolves.toStrictEqual(expectedInfo);
    });

    it("should expose a method to set the stake info of a given account", async () => {
      const newStakeInfo = {
        account: "fake-account",
        stakeInfo: {
          amount: {
            eligibility: 123n,
            locked: 789n,
            get total() {
              return this.value + this.locked;
            },
            value: 3456n,
          },
          faults: 1,
          hardFaults: 1,
          nonce: 10n,
          reward: 9000n,
        },
      };

      await walletCache.setStakeInfo(
        newStakeInfo.account,
        newStakeInfo.stakeInfo,
      );

      for (const stakeInfo of cacheStakeInfo.concat(newStakeInfo)) {
        await expect(
          walletCache.getStakeInfo(stakeInfo.account),
        ).resolves.toStrictEqual(stakeInfo.stakeInfo);
      }

      // overwrite test
      const modifiedStakeInfo = {
        ...newStakeInfo.stakeInfo,
        amount: {
          ...newStakeInfo.stakeInfo.amount,
          eligibility: newStakeInfo.stakeInfo.amount.eligibility + 345n,
        },
      };

      await walletCache.setStakeInfo(
        cacheStakeInfo[0].account,
        modifiedStakeInfo,
      );

      await expect(
        walletCache.getStakeInfo(cacheStakeInfo[0].account),
      ).resolves.toStrictEqual(modifiedStakeInfo);
    });

    it("should keep what an account holds with Sozu, in place of what it held", async () => {
      const position = { at: 1_762_000_600_000, balance: 9n, stDusk: 3n };

      await walletCache.setSozuPosition("fake-account", position);
      await walletCache.setSozuPosition(cacheSozuPositions[0].account, {
        ...position,
        balance: 12n,
      });

      await expect(
        walletCache.getSozuPosition("fake-account"),
      ).resolves.toStrictEqual(position);
      await expect(
        walletCache.getSozuPosition(cacheSozuPositions[0].account),
      ).resolves.toStrictEqual({ ...position, balance: 12n });
    });

    it("should open a cache kept before it held Sozu's positions with all it had", async () => {
      const name = "@dusk-network/wallet-cache:before-sozu";
      const { Dexie } = await import("dexie");
      const before = new Dexie(name);

      before.version(3).stores({
        balancesInfo: "address",
        pendingNotesInfo: "nullifier,txId",
        spentNotes: "nullifier,address",
        stakeInfo: "account",
        syncInfo: "++",
        unspentNotes: "nullifier,address",
      });
      await before.table("stakeInfo").put({
        account: "kept-account",
        stakeInfo: { amount: null, faults: 0, hardFaults: 0, reward: 5n },
      });
      before.close();

      const { walletCacheFor } = await import("..");
      const cache = walletCacheFor(":before-sozu");

      await expect(cache.getStakeInfo("kept-account")).resolves.toMatchObject({
        reward: 5n,
      });
      await expect(cache.getSozuPosition("kept-account")).resolves.toBeNull();
      await cache.setSozuPosition("kept-account", {
        at: 1,
        balance: 2n,
        stDusk: 1n,
      });
      await expect(
        cache.getSozuPosition("kept-account"),
      ).resolves.toStrictEqual({ at: 1, balance: 2n, stDusk: 1n });
      await cache.destroy();
    });

    it("should expose a method to replace the current stored sync info", async () => {
      const currentSyncInfo = await walletCache.getSyncInfo();
      const newSyncInfo = {
        block: {
          hash: "some-new-hash",
          height: currentSyncInfo.block.height + 35n,
        },
        bookmark: currentSyncInfo.bookmark + 10n,
        lastFinalizedBlockHeight:
          currentSyncInfo.lastFinalizedBlockHeight + 25n,
      };

      await walletCache.setSyncInfo(newSyncInfo);

      await expect(walletCache.getSyncInfo()).resolves.toStrictEqual(
        newSyncInfo,
      );
    });

    it("should expose a method to convert notes in the w3sper map format into the one used by the cache", () => {
      const addresses = [...new Set(pluckFrom(cacheUnspentNotes, "address"))];
      const fakeProfiles = addresses.map((address) => ({
        address: {
          toString() {
            return address;
          },
        },
      }));
      const notesAsMap = notesArrayToMap(cacheUnspentNotes);
      const notesArray =
        /** @type {Array<Map<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>>} */ (
          addresses.map((address) => notesAsMap.get(address))
        );

      expect(
        // @ts-expect-error we are passing fake profiles
        sortByNullifier(walletCache.toCacheNotes(notesArray, fakeProfiles)),
      ).toStrictEqual(sortByNullifier(cacheUnspentNotes));
      expect(walletCache.toCacheNotes([], [])).toStrictEqual([]);
    });
  });
});

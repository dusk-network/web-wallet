import { Dexie } from "dexie";

import { walletDataSuffix } from "#lib/wallets/dataNames.js";

/**
 * The cache's name: each wallet's own, with its ending, the wallet with the
 * names of before having none (see #lib/wallets/dataNames).
 */
const NAME = "@dusk-network/wallet-cache";

/** @type {(buffer: ArrayBufferLike) => Uint8Array<ArrayBuffer>} */
const bufferToUint8Array = (buffer) => new Uint8Array(new Uint8Array(buffer));

/** @type {(profiles: Array<Profile>) => string[]} */
const getAddressesFrom = (profiles) =>
  profiles.map(({ address }) => String(address));

/** @type {(v: WalletCacheDbPendingNoteInfo[]) => WalletCachePendingNoteInfo[]} */
const restorePendingInfo = (entries) =>
  entries.map((entry) => ({
    ...entry,
    nullifier: bufferToUint8Array(entry.nullifier),
  }));

/** @type {(v: WalletCacheDbNote[]) => WalletCacheNote[]} */
const restoreNotes = (entries) =>
  entries.map((entry) => ({
    ...entry,
    note: bufferToUint8Array(entry.note),
    nullifier: bufferToUint8Array(entry.nullifier),
  }));

/** @type {(nullifiers: ArrayBuffer[]) => Uint8Array<ArrayBuffer>[]} */
const restoreNullifiers = (nullifiers) => nullifiers.map(bufferToUint8Array);

class WalletCache {
  /** @type {Dexie} */
  #db;

  /** @type {WalletCacheBalanceInfo["balance"]} */
  #emptyBalanceInfo = Object.freeze({
    shielded: { spendable: 0n, value: 0n },
    unshielded: { nonce: 0n, value: 0n },
  });

  /** @type {StakeInfo} */
  #emptyStakeInfo = Object.freeze({
    amount: null,
    faults: 0,
    hardFaults: 0,
    reward: 0n,
  });

  /** @type {WalletCacheSyncInfo} */
  #emptySyncInfo = Object.freeze({
    block: {
      hash: "",
      height: 0n,
    },
    bookmark: 0n,
    lastFinalizedBlockHeight: 0n,
  });

  /**
   * @template {WalletCacheTableName} TName
   * @template {boolean} PK
   * @param {TName} tableName
   * @param {PK} primaryKeysOnly
   * @param {WalletCacheCriteria} [criteria]
   * @returns {Promise<WalletCacheGetEntriesReturnType<TName, PK>>}
   */
  async #getEntriesFrom(tableName, primaryKeysOnly, criteria) {
    const table = this.#db.table(tableName);
    const data =
      /** @type {import("dexie").PromiseExtended<WalletCacheGetEntriesReturnType<TName, PK>>} */ (
        criteria?.values.length
          ? table
              .where(criteria.field)
              .anyOf(criteria.values)
              [primaryKeysOnly ? "primaryKeys" : "toArray"]()
          : primaryKeysOnly
            ? table.toCollection().primaryKeys()
            : table.toArray()
      );

    return data.finally(() => this.#db.close({ disableAutoOpen: false }));
  }

  /** @param {string} [name] */
  constructor(name = NAME) {
    const db = new Dexie(name, { autoOpen: true });

    db.version(3)
      .stores({
        balancesInfo: "address",
        pendingNotesInfo: "nullifier,txId",
        spentNotes: "nullifier,address",
        stakeInfo: "account",
        syncInfo: "++",
        unspentNotes: "nullifier,address",
      })
      .upgrade((tx) =>
        tx
          .table("syncInfo")
          .toCollection()
          .modify((old, ref) => {
            ref.value = {
              ...this.#emptySyncInfo,
              block: {
                ...this.#emptySyncInfo.block,
                height: old.blockHeight,
              },
              bookmark: old.bookmark,
              lastFinalizedBlockHeight: 0n,
            };
          }),
      );

    // What each account held with Sozu, as read last.
    db.version(4).stores({ sozuPositions: "account" });

    this.#db = db;
  }

  /**
   * While adding notes we clear and re-create the sync info based
   * on what we receive in the note stream, but we keep the
   * current `lastFinalizedBlockHeight`.
   * The sync info there is not complete and needs to be enriched
   * at the end of the sync process by calling `setSyncInfo`.
   *
   * @param {WalletCacheNote[]} notes
   * @param {NotesSyncInfo} notesSyncInfo
   * @returns {Promise<void>}
   */
  addUnspentNotes(notes, notesSyncInfo) {
    return this.#db
      .transaction("rw", ["syncInfo", "unspentNotes"], async () => {
        const currentSyncInfo = await this.getSyncInfo();
        const syncInfoTable = this.#db.table("syncInfo");

        await syncInfoTable.clear();
        await syncInfoTable.add({ ...currentSyncInfo, ...notesSyncInfo });
        await this.#db.table("unspentNotes").bulkPut(notes);
      })
      .finally(() => this.#db.close({ disableAutoOpen: false }));
  }

  /** @returns {Promise<void>} */
  clear() {
    return this.#db.delete({ disableAutoOpen: false });
  }

  /**
   * Deletes the cache for good, as its wallet goes: what's still running
   * on it can't make it again.
   *
   * @returns {Promise<void>}
   */
  destroy() {
    return this.#db.delete({ disableAutoOpen: true });
  }

  /**
   * @param {string} address
   * @returns {Promise<WalletCacheBalanceInfo["balance"]>}
   */
  getBalanceInfo(address) {
    return this.#getEntriesFrom("balancesInfo", false, {
      field: "address",
      values: [address],
    }).then(([entry]) =>
      entry?.balance === undefined ? this.#emptyBalanceInfo : entry.balance,
    );
  }

  /**
   * @param {Uint8Array<ArrayBuffer>[]} [nullifiers]
   * @returns {Promise<WalletCachePendingNoteInfo[]>}
   */
  getPendingNotesInfo(nullifiers = []) {
    return this.#getEntriesFrom("pendingNotesInfo", false, {
      field: "nullifier",
      values: nullifiers,
    }).then(restorePendingInfo);
  }

  /**
   * @param {string[]} [addresses] Base58 encoded addresses to fetch the spent notes of
   * @returns {Promise<WalletCacheNote[]>}
   */
  getSpentNotes(addresses = []) {
    return this.#getEntriesFrom("spentNotes", false, {
      field: "address",
      values: addresses,
    }).then(restoreNotes);
  }

  /**
   * @param {string[]} [addresses] Base58 encoded addresses to fetch the spent notes of
   * @returns {Promise<Uint8Array<ArrayBuffer>[]>}
   */
  getSpentNotesNullifiers(addresses = []) {
    return this.#getEntriesFrom("spentNotes", true, {
      field: "address",
      values: addresses,
    }).then(restoreNullifiers);
  }

  /**
   * @param {string} account
   * @returns {Promise<StakeInfo>}
   */
  getStakeInfo(account) {
    return this.#getEntriesFrom("stakeInfo", false, {
      field: "account",
      values: [account],
    }).then(([entry]) => {
      const stakeInfo = entry?.stakeInfo;
      if (stakeInfo === undefined) return this.#emptyStakeInfo;

      // Reinstate the `total` getter if the amount is not `null`.
      return {
        ...stakeInfo,
        amount: stakeInfo.amount
          ? {
              ...stakeInfo.amount,
              get total() {
                return this.value + this.locked;
              },
            }
          : null,
      };
    });
  }

  /**
   * What `account` held with Sozu as read last here, and when: null for
   * nothing read.
   *
   * @param {string} account
   * @returns {Promise<WalletCacheSozuPosition | null>}
   */
  getSozuPosition(account) {
    return this.#getEntriesFrom("sozuPositions", false, {
      field: "account",
      values: [account],
    }).then(([entry]) => (entry ? entry.position : null));
  }

  /** @returns {Promise<WalletCacheSyncInfo>} */
  getSyncInfo() {
    return this.#getEntriesFrom("syncInfo", false).then(([entry]) =>
      entry === undefined ? this.#emptySyncInfo : entry,
    );
  }

  /**
   * @param {string[]} [addresses] Base58 encoded addresses to fetch the unspent notes of
   * @returns {Promise<WalletCacheNote[]>}
   */
  getUnspentNotes(addresses = []) {
    return this.#getEntriesFrom("unspentNotes", false, {
      field: "address",
      values: addresses,
    }).then(restoreNotes);
  }

  /**
   * @param {string[]} [addresses] Base58 encoded addresses to fetch the unspent notes of
   * @returns {Promise<Uint8Array<ArrayBuffer>[]>}
   */
  getUnspentNotesNullifiers(addresses = []) {
    return this.#getEntriesFrom("unspentNotes", true, {
      field: "address",
      values: addresses,
    }).then(restoreNullifiers);
  }

  /**
   * @param {string} address
   * @param {WalletCacheBalanceInfo["balance"]} balance
   * @returns {Promise<void>}
   */
  async setBalanceInfo(address, balance) {
    await this.#db
      .table("balancesInfo")
      .put({ address, balance })
      .finally(() => this.#db.close({ disableAutoOpen: false }));
  }

  /**
   * @param {Uint8Array<ArrayBuffer>[]} nullifiers
   * @param {string} txId
   * @returns {Promise<void>}
   */
  async setPendingNotesInfo(nullifiers, txId) {
    const data = nullifiers.map((nullifier) => ({ nullifier, txId }));

    await this.#db
      .table("pendingNotesInfo")
      .bulkAdd(data)
      .finally(() => this.#db.close({ disableAutoOpen: false }));
  }

  /**
   * @param {string} account
   * @param {WalletCacheSozuPosition} position
   * @returns {Promise<void>}
   */
  async setSozuPosition(account, position) {
    await this.#db
      .table("sozuPositions")
      .put({ account, position })
      .finally(() => this.#db.close({ disableAutoOpen: false }));
  }

  /**
   * @param {string} account
   * @param {StakeInfo} stakeInfo
   * @returns {Promise<void>}
   */
  async setStakeInfo(account, stakeInfo) {
    await this.#db
      .table("stakeInfo")
      .put({ account, stakeInfo })
      .finally(() => this.#db.close({ disableAutoOpen: false }));
  }

  /**
   * @param {WalletCacheSyncInfo} syncInfo
   * @returns {Promise<void>}
   */
  setSyncInfo(syncInfo) {
    return this.#db
      .transaction("rw", "syncInfo", async () => {
        const syncInfoTable = this.#db.table("syncInfo");

        await syncInfoTable.clear();
        await syncInfoTable.add(syncInfo);
      })
      .finally(() => this.#db.close({ disableAutoOpen: false }));
  }

  /**
   * Added the `ArrayBuffer[]` as a possibility as
   * w3sper in some cases doesn't return a `Uint8Array<ArrayBuffer>[]`.
   * IndexedDB will write ArrayBuffers in the database anyway.
   *
   * @param {Uint8Array<ArrayBuffer>[] | ArrayBuffer[]} nullifiers
   * @returns {Promise<void>}
   */
  async spendNotes(nullifiers) {
    return this.#db
      .transaction(
        "rw",
        ["pendingNotesInfo", "spentNotes", "unspentNotes"],
        async () => {
          const newlySpentNotes = await this.#db
            .table("unspentNotes")
            .where("nullifier")
            .anyOf(nullifiers)
            .toArray();

          await this.#db.table("pendingNotesInfo").bulkDelete(nullifiers);
          await this.#db.table("unspentNotes").bulkDelete(nullifiers);
          await this.#db.table("spentNotes").bulkAdd(newlySpentNotes);
        },
      )
      .finally(() => this.#db.close({ disableAutoOpen: false }));
  }

  /**
   * @param {Uint8Array<ArrayBuffer>[]} nullifiers
   * @returns {Promise<void>}
   */
  async unspendNotes(nullifiers) {
    return this.#db
      .transaction("rw", ["spentNotes", "unspentNotes"], async () => {
        const notesToUnspend = await this.#db
          .table("spentNotes")
          .where("nullifier")
          .anyOf(nullifiers)
          .toArray();

        await this.#db.table("spentNotes").bulkDelete(nullifiers);
        await this.#db.table("unspentNotes").bulkAdd(notesToUnspend);
      })
      .finally(() => this.#db.close({ disableAutoOpen: false }));
  }

  /**
   * @param {Array<Map<Uint8Array<ArrayBuffer>, Uint8Array<ArrayBuffer>>>} syncerNotes
   * @param {Array<Profile>} profiles
   * @returns {WalletCacheNote[]}
   */
  toCacheNotes(syncerNotes, profiles) {
    const addresses = getAddressesFrom(profiles);

    return syncerNotes.reduce((result, entry, idx) => {
      Array.from(entry).forEach(([nullifier, note]) => {
        result.push({
          address: addresses[idx],
          note,
          nullifier,
        });
      });

      return result;
    }, /** @type {WalletCacheNote[]} */ ([]));
  }
}

/** @type {Map<string, WalletCache>} */
const caches = new Map();

/**
 * A wallet's cache, by the ending of its names.
 *
 * @param {string} suffix
 * @returns {WalletCache}
 */
export function walletCacheFor(suffix) {
  const name = `${NAME}${suffix}`;
  let cache = caches.get(name);

  if (!cache) {
    cache = new WalletCache(name);
    caches.set(name, cache);
  }

  return cache;
}

/** The open wallet's cache. */
export const currentWalletCache = () => walletCacheFor(walletDataSuffix());

/**
 * Deletes a removed wallet's cache, by the ending of its names.
 *
 * @param {string} suffix
 * @returns {Promise<void>}
 */
export async function forgetWalletCache(suffix) {
  const name = `${NAME}${suffix}`;
  const cache = caches.get(name);

  caches.delete(name);
  await (cache ? cache.destroy() : Dexie.delete(name));
}

/**
 * Deletes every wallet's cache but the one with the names of before, as a
 * reset or a wallet set up in place of the ones here does.
 *
 * @param {string[]} suffixes The endings of the wallets the directory knows
 * @returns {Promise<void>}
 */
export async function forgetOtherWalletCaches(suffixes) {
  const names = new Set(suffixes.filter(Boolean).map((s) => `${NAME}${s}`));

  try {
    for (const { name } of await indexedDB.databases()) {
      if (name?.startsWith(`${NAME}:`)) {
        names.add(name);
      }
    }
  } catch {
    // The ones the directory knows go.
  }

  for (const name of names) {
    await forgetWalletCache(name.slice(NAME.length));
  }
}

/** The cache of the wallet with the names of before. */
export default walletCacheFor("");

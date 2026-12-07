import { writable } from "svelte/store";

import { duskEvm } from "#lib/web3/walletConnection.js";
import {
  normalizedAddress,
  normalizedAmountWei,
  normalizedDuskTxHash,
  normalizedTxHash,
  stringValue,
} from "#lib/bridge/withdrawalActivityValues.js";

import { DEPOSIT_ACTIVITY_KEY as ACTIVITY_STORAGE_KEY } from "#lib/bridge/bridgeRecordKeys.js";
import { isDepositTerminal } from "#lib/bridge/depositLifecycle.js";
import { walletDataName, walletDataScope } from "#lib/wallets/dataNames.js";
import {
  changeRecords,
  openRecords,
  recordsOf,
  walletRecords,
} from "#lib/wallets/walletRecords.js";

/**
 * Each wallet's deposits are kept under its own name: work that writes
 * them after it waits takes its wallet's as it begins (`scope`), and keeps
 * them there whichever wallet is open by then (#lib/wallets/walletRecords).
 *
 * @typedef {import("#lib/wallets/dataNames.js").WalletDataScope} WalletDataScope
 */

const MAX_STORED_ITEMS = 100;
const VALID_STAGES = new Set([
  "l1_pending",
  "l2_pending",
  "completed",
  "failed",
]);

/**
 * @typedef {object} DepositActivityItem
 * @property {string | null} account
 * @property {string | null} amountLux
 * @property {string | null} amountWei
 * @property {number | null} arrivedAt When it arrived on DuskEVM, in milliseconds: its payment's time there, where that's known.
 * @property {number} chainId
 * @property {number} createdAt
 * @property {"l1" | "l2" | null} failureLayer
 * @property {number | null} l1ConfirmedAt
 * @property {string | null} l1BlockHeight
 * @property {number | null} l1BlockTimestamp Its Dusk block's time, in milliseconds: null until that block is final.
 * @property {`0x${string}` | null} l1TransactionHash
 * @property {string | null} l2BlockNumber
 * @property {`0x${string}` | null} l2TransactionHash
 * @property {number | null} lastCheckedAt
 * @property {number} progressedAt
 * @property {string} stage
 * @property {string | null} statusMessage
 * @property {string | null} trackingError
 * @property {string} transactionHash Native Dusk transaction ID.
 * @property {number} updatedAt
 */

const activity = writable(/** @type {DepositActivityItem[]} */ ([]));

export const depositActivityStore = { subscribe: activity.subscribe };

function storage() {
  return typeof window === "undefined" ? null : window.localStorage;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function validStage(value) {
  return typeof value === "string" && VALID_STAGES.has(value)
    ? value
    : "l1_pending";
}

/** @param {unknown} value */
function validFailureLayer(value) {
  return value === "l1" || value === "l2" ? value : null;
}

/**
 * @param {unknown} value
 * @param {number} fallback
 */
function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/**
 * @param {unknown} value
 * @param {string | null} fallback
 */
function nullableStringPatch(value, fallback) {
  return value === null ? null : (stringValue(value) ?? fallback);
}

/**
 * @param {unknown} value
 * @param {`0x${string}` | null} fallback
 */
function nullableTransactionHashPatch(value, fallback) {
  return value === null ? null : (normalizedTxHash(value) ?? fallback);
}

/** @param {any} value */
function normalizeStoredItem(value) {
  const stored = value && typeof value === "object" ? value : {};
  const transactionHash = normalizedDuskTxHash(stored.transactionHash);

  if (!transactionHash || Number(stored.chainId) !== duskEvm.id) return null;

  const createdAt = finiteNumber(stored.createdAt, Date.now());

  return /** @type {DepositActivityItem} */ ({
    account: normalizedAddress(stored.account),
    amountLux: normalizedAmountWei(stored.amountLux),
    amountWei: normalizedAmountWei(stored.amountWei),
    arrivedAt: finiteNumber(stored.arrivedAt, 0) || null,
    chainId: duskEvm.id,
    createdAt,
    failureLayer: validFailureLayer(stored.failureLayer),
    l1BlockHeight: stringValue(stored.l1BlockHeight),
    l1BlockTimestamp: finiteNumber(stored.l1BlockTimestamp, 0) || null,
    l1ConfirmedAt: finiteNumber(stored.l1ConfirmedAt, 0) || null,
    l1TransactionHash: normalizedTxHash(stored.l1TransactionHash),
    l2BlockNumber: stringValue(stored.l2BlockNumber),
    l2TransactionHash: normalizedTxHash(stored.l2TransactionHash),
    lastCheckedAt: finiteNumber(stored.lastCheckedAt, 0) || null,
    progressedAt: finiteNumber(stored.progressedAt, createdAt),
    stage: validStage(stored.stage),
    statusMessage: stringValue(stored.statusMessage),
    trackingError: stringValue(stored.trackingError),
    transactionHash,
    updatedAt: finiteNumber(stored.updatedAt, createdAt),
  });
}

/**
 * @param {WalletDataScope} scope
 * @returns {DepositActivityItem[]}
 */
function readStoredItems(scope) {
  const localStorage = storage();

  if (!localStorage) return [];

  try {
    const parsed = JSON.parse(
      localStorage.getItem(scope.name(ACTIVITY_STORAGE_KEY)) ?? "[]",
    );

    if (!Array.isArray(parsed)) return [];

    return parsed.map(normalizeStoredItem).filter((item) => item !== null);
  } catch {
    return [];
  }
}

/** A wallet's deposits, by transaction (#lib/wallets/walletRecords). */
const deposits = walletRecords({
  keyOf: (/** @type {DepositActivityItem} */ item) => item.transactionHash,
  name: ACTIVITY_STORAGE_KEY,
  read: readStoredItems,
  store: activity,
});

/**
 * A wallet's deposits: the open one's as shown, another's as kept.
 *
 * @param {WalletDataScope} [scope]
 * @returns {DepositActivityItem[]}
 */
const readRememberedItems = (scope = walletDataScope()) =>
  recordsOf(deposits, scope);

/**
 * Keeps the newest deposits, by when each was sent: however many older ones
 * a history brings, one on its way stays.
 *
 * @param {DepositActivityItem[]} items
 * @param {WalletDataScope} scope
 */
const writeRememberedItems = (items, scope) =>
  changeRecords(deposits, scope, () =>
    items
      .toSorted((a, b) => b.createdAt - a.createdAt)
      .slice(0, MAX_STORED_ITEMS),
  );

/** Forgets every deposit kept here, as Reset does. */
export function forgetDepositActivity() {
  storage()?.removeItem(walletDataName(ACTIVITY_STORAGE_KEY));
  activity.set([]);
}

/** Reads the open wallet's deposits, as it opens. */
export const hydrateDepositActivity = () => openRecords(deposits);

/**
 * @param {string} transactionHash
 * @param {{ account?: string | null, amountLux?: bigint | string, amountWei?: bigint | string, createdAt?: number }} [options]
 * @param {WalletDataScope} [scope] The wallet it's kept for: the open one
 *   by default
 */
export function rememberDepositTransaction(
  transactionHash,
  options = {},
  scope = walletDataScope(),
) {
  const hash = normalizedDuskTxHash(transactionHash);

  if (!hash || !scope.keeps()) return null;

  const storedItems = readRememberedItems(scope);
  const existing = storedItems.find((item) => item.transactionHash === hash);
  const createdAt = options.createdAt ?? existing?.createdAt ?? Date.now();
  const base =
    existing ??
    /** @type {DepositActivityItem} */ ({
      account: null,
      amountLux: null,
      amountWei: null,
      arrivedAt: null,
      chainId: duskEvm.id,
      createdAt,
      failureLayer: null,
      l1BlockHeight: null,
      l1BlockTimestamp: null,
      l1ConfirmedAt: null,
      l1TransactionHash: null,
      l2BlockNumber: null,
      l2TransactionHash: null,
      lastCheckedAt: null,
      progressedAt: createdAt,
      stage: "l1_pending",
      statusMessage: null,
      trackingError: null,
      transactionHash: hash,
      updatedAt: createdAt,
    });
  const item = /** @type {DepositActivityItem} */ ({
    ...base,
    account: normalizedAddress(options.account) ?? base.account,
    amountLux: normalizedAmountWei(options.amountLux) ?? base.amountLux,
    amountWei: normalizedAmountWei(options.amountWei) ?? base.amountWei,
    chainId: duskEvm.id,
    createdAt,
    transactionHash: hash,
  });

  writeRememberedItems(
    [
      item,
      ...storedItems.filter((candidate) => candidate.transactionHash !== hash),
    ],
    scope,
  );

  return item;
}

/**
 * @param {DepositActivityItem} existing
 * @param {Partial<DepositActivityItem>} patch
 * @param {string} nextStage
 * @param {`0x${string}` | null} nextL1TransactionHash
 * @param {`0x${string}` | null} nextL2TransactionHash
 */
function nextProgressedAt(
  existing,
  patch,
  nextStage,
  nextL1TransactionHash,
  nextL2TransactionHash,
) {
  const progressed =
    nextStage !== existing.stage ||
    nextL1TransactionHash !== existing.l1TransactionHash ||
    nextL2TransactionHash !== existing.l2TransactionHash;

  return finiteNumber(
    patch.progressedAt,
    progressed ? Date.now() : existing.progressedAt,
  );
}

/**
 * @param {string} transactionHash
 * @param {Partial<DepositActivityItem>} patch
 * @param {WalletDataScope} [scope] The wallet it's kept for: the open one
 *   by default
 */
export function updateDepositTransaction(
  transactionHash,
  patch,
  scope = walletDataScope(),
) {
  const hash = normalizedDuskTxHash(transactionHash);

  if (!hash || !scope.keeps()) return null;

  const storedItems = readRememberedItems(scope);
  const existing = storedItems.find((item) => item.transactionHash === hash);

  if (!existing) return null;

  const nextStage =
    typeof patch.stage === "string" && VALID_STAGES.has(patch.stage)
      ? patch.stage
      : existing.stage;
  const nextL1TransactionHash = nullableTransactionHashPatch(
    patch.l1TransactionHash,
    existing.l1TransactionHash,
  );
  const nextL2TransactionHash =
    normalizedTxHash(patch.l2TransactionHash) ?? existing.l2TransactionHash;
  const item = /** @type {DepositActivityItem} */ ({
    ...existing,
    ...patch,
    account: normalizedAddress(patch.account) ?? existing.account,
    amountLux: normalizedAmountWei(patch.amountLux) ?? existing.amountLux,
    amountWei: normalizedAmountWei(patch.amountWei) ?? existing.amountWei,
    chainId: duskEvm.id,
    failureLayer:
      patch.failureLayer === "l1" || patch.failureLayer === "l2"
        ? patch.failureLayer
        : patch.failureLayer === null
          ? null
          : existing.failureLayer,
    l1BlockHeight: nullableStringPatch(
      patch.l1BlockHeight,
      existing.l1BlockHeight,
    ),
    l1TransactionHash: nextL1TransactionHash,
    l2BlockNumber: nullableStringPatch(
      patch.l2BlockNumber,
      existing.l2BlockNumber,
    ),
    l2TransactionHash: nextL2TransactionHash,
    progressedAt: nextProgressedAt(
      existing,
      patch,
      nextStage,
      nextL1TransactionHash,
      nextL2TransactionHash,
    ),
    stage: nextStage,
    transactionHash: hash,
  });

  writeRememberedItems(
    [
      item,
      ...storedItems.filter((candidate) => candidate.transactionHash !== hash),
    ],
    scope,
  );

  return item;
}

/** @param {string | null | undefined} account */
export function getRememberedDepositActivity(account) {
  const normalizedAccount = normalizedAddress(account);

  return readRememberedItems().filter(
    (item) =>
      item.account === null ||
      (normalizedAccount !== null && item.account === normalizedAccount),
  );
}

/**
 * @param {string} transactionHash
 * @param {WalletDataScope} [scope] Whose: the open wallet's by default
 */
export function getRememberedDepositTransaction(
  transactionHash,
  scope = walletDataScope(),
) {
  const hash = normalizedDuskTxHash(transactionHash);
  return hash
    ? (readRememberedItems(scope).find(
        (item) => item.transactionHash === hash,
      ) ?? null)
    : null;
}

/**
 * The deposits a wallet keeps: the open one's by default, as shown.
 *
 * @param {WalletDataScope} [scope]
 */
export const rememberedDeposits = (scope) => readRememberedItems(scope);

/**
 * @param {string | null | undefined} account
 * @param {DepositActivityItem[]} [items]
 */
export function pendingDepositAmountLux(
  account,
  items = readRememberedItems(),
) {
  const normalizedAccount = normalizedAddress(account);

  return items.reduce((total, item) => {
    if (
      isDepositTerminal(item) ||
      !item.amountLux ||
      (item.account !== null && item.account !== normalizedAccount)
    ) {
      return total;
    }

    return total + BigInt(item.amountLux);
  }, 0n);
}

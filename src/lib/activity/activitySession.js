/**
 * One account's history while the wallet shows it: the kept history from
 * this browser, then sync runs with the archive by block height
 * (activityHistory.js), its counterparties' verified .dusk names, its
 * shielded history, and the wallet's own transactions, merged into rows
 * (`@dusk-network/app-core/activity`).
 *
 * The kept history paints at once. A run follows when the session starts,
 * and others after a transaction of this wallet goes through; nothing polls
 * otherwise. What a session keeps is tied to the store's epoch when it
 * started: after a wallet reset since, nothing more is kept. Stopping it,
 * for a lock or another profile, drops whatever its work brings back.
 */

import {
  PENDING_MS,
  activityRows,
  settleSends,
} from "@dusk-network/app-core/activity";
import { StaleHistoryError } from "@dusk-network/app-core/history";
import { sozuFacts } from "@dusk-network/app-core/sozu";
import { ProfileGenerator } from "@dusk/w3sper";
import { get } from "svelte/store";

import { bridgeNetwork } from "#lib/bridge/bridgeCalls.js";
import { sozuPools } from "#lib/sozu/config.js";
import { tellOtherTabs } from "#lib/wallets/tabs.js";

import {
  activityNetworkKey,
  archiveAt,
  nameFacts,
  noteActivityUnavailable,
  publicHistory,
} from "./activityHistory";
import { arrivalsNotIn, awaitedArrivals } from "./arrivals";
import {
  StaleActivityError,
  activityOwnerKey,
  deleteLocalTransactions,
  getActivityEpoch,
  getCounterpartyNames,
  listLocalTransactions,
  putCounterpartyNames,
  putLocalTransaction,
  recoverUnfinishedHandOvers,
} from "./activityStore";
import { NOT_SHOWN, THIS_PAGE } from "./constants";
import {
  NAME_CHECK_TTL_MS,
  lookupCounterpartyNames,
} from "./counterpartyNames";

/** Rows read at first, and how many more `showMore` adds. */
export const ACTIVITY_PAGE = 50;

/** The wait after a transaction went through before the archive is asked for it. */
export const AFTER_TX_MS = 20_000;

/**
 * The same, for a send of the last two minutes, when a block usually has it:
 * what shows it Pending stops saying so about as the chain does.
 */
export const SOON_AFTER_TX_MS = 5000;

/** How long a send is looked for that often. */
const LOOKED_FOR_SOONER_MS = 120_000;

/**
 * How long the history is read again that often, after the balance moved,
 * while it has nothing newer than it had: the archive lists a block once
 * it's final, a little after the balance counts it.
 */
export const LOOK_FOR_NEW_MS = 60_000;

/** How long a session waits to ask again for a shielded history it couldn't have yet. */
export const SHIELDED_RETRY_MS = 60_000;

/** A whole read's runs, and the requests of each: a long history in the end. */
const WHOLE_RUNS = 64;
const WHOLE_RUN_REQUESTS = 64;

/** All of what's kept. */
const ALL_KEPT = { limit: Number.MAX_SAFE_INTEGER - 1 };

/**
 * @typedef {{
 *   account: string,
 *   namesNetwork: string,
 *   nodeUrl: string,
 *   profileIndex: number,
 *   shielded?: () => Promise<{ entries: import("@dusk-network/app-core/shielded").ShieldedEntry[], pending?: boolean }>,
 * }} ActivitySessionOptions
 *
 * @typedef {{
 *   complete: boolean,
 *   error: string | null,
 *   hasMore: boolean,
 *   loaded: boolean,
 *   rows: ActivityRow[],
 *   syncing: boolean,
 * }} ActivityState
 */

/** One account's history on one node, while it is shown. */
export class ActivitySession {
  /** @type {Set<string>} */
  #checked = new Set();

  complete = false;

  /** @type {ActivityEntry[]} */
  #entries = [];

  /** @type {Promise<number | undefined>} */
  #epoch;

  /**
   * Until when the history is read again every few seconds, as the balance
   * moved, while it has nothing newer than `#newestAtLook`: 0 for not.
   */
  #lookingUntil = 0;

  /** The newest block of the history read as the balance moved. */
  #newestAtLook = 0;

  error = /** @type {string | null} */ (null);

  /** @type {import("@dusk-network/app-core/history").History | null} */
  #history = null;

  key;

  #limit = ACTIVITY_PAGE;

  /** @type {Set<(state: ActivityState) => void>} */
  #listeners = new Set();

  loaded = false;

  /** @type {ActivityLocalRecord[]} */
  #local = [];

  /** @type {import("@dusk-network/app-core/history").HistoryState | null} */
  #meta = null;

  /**
   * Where reading what this device doesn't keep of the history is
   * (`readMissing`): not asked yet, under way, done, or failed at `at`.
   *
   * @type {{ at: number, state: "done" | "failed" | "idle" | "reading" }}
   */
  #missing = { at: 0, state: "idle" };

  /** What each stake and unstake with Sozu did, read once. */
  /** @type {Map<string, string>} */
  #factsKept = new Map();

  /** @type {Map<string, string | null>} */
  #names = new Map();

  options;

  ownerKey;

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #refreshTimer;

  #runAgain = false;

  /** @type {import("@dusk-network/app-core/shielded").ShieldedEntry[]} */
  #shielded = [];

  #shieldedAsked = false;

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #shieldedTimer;

  #stale = false;

  /** @type {Promise<void> | null} */
  #started = null;

  #stopped = false;

  syncing = false;

  /** @param {ActivitySessionOptions} options */
  constructor(options) {
    this.options = options;
    this.key = `${options.nodeUrl}\n${options.account}`;
    this.ownerKey = activityOwnerKey(
      activityNetworkKey(options.nodeUrl),
      options.account,
    );

    // The store's epoch now; undefined when it can't be read.
    this.#epoch = getActivityEpoch().catch(() => undefined);
  }

  /** The counterparties of the shown entries that can have a name. */
  #counterparties() {
    return [
      ...new Set(
        this.#entries
          .map((e) => e.counterparty)
          .filter(
            (c) =>
              typeof c === "string" &&
              c !== this.options.account &&
              ProfileGenerator.typeOf(c) === "account",
          ),
      ),
    ].map(String);
  }

  /** Names kept from a check in the last ten minutes. */
  async #keptNames() {
    const accounts = this.#counterparties();

    if (!accounts.length) {
      return;
    }

    const now = Date.now();
    const kept = await getCounterpartyNames(
      this.options.namesNetwork,
      accounts,
    );

    for (const [account, { at, name }] of kept) {
      if (now - at >= 0 && now - at < NAME_CHECK_TTL_MS) {
        this.#names.set(account, name);
      }
    }
  }

  /** The shown counterparties' names, checked again: one Multicall query for up to 32. */
  async #checkNames() {
    const due = this.#counterparties().filter((c) => !this.#checked.has(c));

    if (!due.length) {
      return;
    }

    for (const c of due) {
      this.#checked.add(c);
    }

    const { namesNetwork, nodeUrl } = this.options;
    const names = await lookupCounterpartyNames(due, {
      network: namesNetwork,
      nodeUrl,
    });

    // A lookup that failed leaves the name kept, and is made again by the
    // next run.
    for (const c of due) {
      if (names.has(c)) {
        this.#names.set(c, /** @type {string | null} */ (names.get(c)));
      } else {
        this.#checked.delete(c);
      }
    }

    const epoch = await this.#epoch;

    if (epoch !== undefined) {
      await putCounterpartyNames(namesNetwork, names, { epoch }).catch(
        () => {},
      );
    }

    this.#emit();
  }

  #emit() {
    if (this.#stopped) {
      return;
    }

    const state = this.state;

    for (const listener of this.#listeners) {
      listener(state);
    }
  }

  /**
   * The profile's shielded history, once the public one is shown. One the
   * wallet couldn't give yet, as while its notes sync, is asked for again
   * once they are synced, or a minute later.
   */
  async #loadShielded() {
    if (this.#shieldedAsked || !this.options.shielded || this.#stopped) {
      return;
    }

    this.#shieldedAsked = true;
    clearTimeout(this.#shieldedTimer);

    try {
      const result = await this.options.shielded();

      this.#shielded = result.entries;

      if (result.pending) {
        this.#askShieldedAgain();
      }

      await this.#settleLocal();
      this.#emit();
    } catch {
      this.#askShieldedAgain();
    }
  }

  #askShieldedAgain() {
    this.#shieldedAsked = false;
    clearTimeout(this.#shieldedTimer);
    this.#shieldedTimer = setTimeout(() => {
      void this.#loadShielded();
    }, SHIELDED_RETRY_MS);
  }

  /** The account's public history, made once the store's epoch is known. */
  async #publicHistory() {
    const { account, nodeUrl } = this.options;
    const epoch = await this.#epoch;

    this.#history ??= publicHistory({ account, epoch, nodeUrl });

    return this.#history;
  }

  async #reload() {
    const [read, local] = await Promise.all([
      this.#publicHistory().then((h) => h.read({ limit: this.#limit })),
      listLocalTransactions(this.ownerKey),
    ]);

    this.#entries = read.entries;
    this.#meta = read.state;
    this.complete = read.complete;
    this.#local = local;
    this.loaded = true;
  }

  /**
   * Settles the wallet's own records the chain has an outcome for, in the
   * archive or in the shielded history (`settleSends`): a record with what
   * the chain's row lacks, as the name typed for the recipient or what a
   * failed send tried to move, stays with it; the others go.
   */
  async #settleLocal() {
    const { drop, keep } = settleSends({
      pending: this.#local,
      public: this.#entries,
      shielded: this.#shielded,
    });
    const settled = /** @type {ActivityLocalRecord[]} */ (keep);

    if (!drop.length && !settled.length) {
      return;
    }

    const epoch = await this.#epoch;

    await deleteLocalTransactions(this.ownerKey, drop).catch(() => {});

    for (const record of settled) {
      await putLocalTransaction(this.ownerKey, record, epoch).catch(() => {});
    }

    const kept = new Map(settled.map((record) => [record.hash, record]));

    this.#local = this.#local.flatMap((r) =>
      drop.includes(r.hash) ? [] : [kept.get(r.hash) ?? r],
    );
  }

  /**
   * The payments to this account another profile here sent, looked for and
   * not in the archive's answer yet (#lib/activity/arrivals).
   *
   * @param {number} [now]
   */
  #arrivalsAwaited(now = Date.now()) {
    return arrivalsNotIn(
      get(awaitedArrivals),
      [this.options.account],
      this.#entries,
      now,
    );
  }

  /**
   * Whether one of the wallet's own sends still waits for the archive,
   * whatever the screen that followed it said of it meanwhile, or a payment
   * to this account that another profile here sent.
   */
  #waitsForArchive() {
    const now = Date.now();

    return (
      this.#local.some((r) => !r.settled && now - r.submittedAt < PENDING_MS) ||
      this.#arrivalsAwaited(now).length > 0
    );
  }

  /** The newest block the public history read has. */
  #newestHeight() {
    return this.#entries.reduce(
      (newest, { blockHeight }) => Math.max(newest, Number(blockHeight) || 0),
      0,
    );
  }

  /**
   * Whether the history is still read again every few seconds, as the
   * balance moved: until it has something newer than it had then, for
   * LOOK_FOR_NEW_MS at most.
   */
  #isLookingForNew() {
    if (
      Date.now() < this.#lookingUntil &&
      this.#newestHeight() <= this.#newestAtLook
    ) {
      return true;
    }

    this.#lookingUntil = 0;

    return false;
  }

  /**
   * The balance moved: the history is read again at once, and every few
   * seconds while it has nothing newer than it had, for LOOK_FOR_NEW_MS at
   * most, so that Home, History and Review know of what came in as soon as
   * the balance does (Amélie's: a stranger's payment the total counted was
   * in neither for a minute or two, nor said on the Review of paying him
   * back).
   */
  lookForNew() {
    if (this.#stopped || this.#stale) {
      return;
    }

    this.#lookingUntil = Date.now() + LOOK_FOR_NEW_MS;
    this.#newestAtLook = this.#newestHeight();
    void this.refresh();
  }

  /**
   * A payment to this account another profile here sent went out: the
   * archive is asked for it every few seconds until it has it.
   */
  lookForArrivals() {
    if (this.loaded && !this.#stopped && this.#arrivalsAwaited().length) {
      this.refreshSoon(SOON_AFTER_TX_MS);
    }
  }

  async #sync() {
    const epoch = await this.#epoch;

    if (epoch === undefined) {
      throw new Error("The activity store is out of reach");
    }

    const history = await this.#publicHistory();
    const onStep = () => {
      this.#reload()
        .then(() => this.#emit())
        .catch(() => {});
    };
    // A history's first sync reads to some blocks under the chain's head,
    // and the next one above them: that one follows at once, for the newest
    // transactions, which the balances read from the chain have already.
    const isFirst = !this.#meta?.covered?.length;

    await history.sync({ onStep });

    if (isFirst) {
      await history.sync({ onStep });
    }
  }

  /**
   * A sync run, its error kept for the state. One another run overtook says
   * nothing: the history is that run's.
   */
  async #syncAndNote() {
    try {
      await this.#sync();
      this.error = null;
    } catch (error) {
      if (error instanceof StaleActivityError) {
        this.#stale = true;
      } else if (!(error instanceof StaleHistoryError)) {
        this.error = /** @type {any} */ (error)?.message ?? String(error);
        noteActivityUnavailable(error);
      }
    }
  }

  async #run() {
    // The wallet was reset since this session started.
    if (this.#stale || this.#stopped) {
      return;
    }

    if (this.syncing) {
      this.#runAgain = true;

      return;
    }

    this.syncing = true;
    this.#emit();
    await this.#syncAndNote();
    this.syncing = false;

    await this.#afterRun();
  }

  async #afterRun() {
    // Another profile's now, or reset: nothing more for this one.
    if (this.#stopped || this.#stale) {
      return;
    }

    await this.#recoverHandOvers();
    await this.#reload().catch(() => {});
    await this.#settleLocal();
    this.#emit();
    await this.#checkNames().catch(() => {});
    void this.#loadShielded();

    if (this.#runAgain) {
      this.#runAgain = false;
      await this.#run();
    } else if (this.#isLookingForNew()) {
      this.refreshSoon(SOON_AFTER_TX_MS);
    } else if (this.#waitsForArchive()) {
      this.refreshSoon(
        this.#local.some(
          (r) =>
            !r.settled && Date.now() - r.submittedAt < LOOKED_FOR_SOONER_MS,
        ) || this.#arrivalsAwaited().length
          ? SOON_AFTER_TX_MS
          : AFTER_TX_MS,
      );
    }
  }

  /**
   * The rows of what's given, newest first: the bridge's calls read on the
   * bridge the wallet sends them to, and Sozu's calls on the pools its hub
   * named too.
   *
   * @param {{ entries: ActivityEntry[], local: ActivityLocalRecord[], meta: import("@dusk-network/app-core/history").HistoryState | null, shielded: import("@dusk-network/app-core/shielded").ShieldedEntry[] }} of
   * @returns {ActivityRow[]}
   */
  #rowsOf({ entries, local, meta, shielded }) {
    const { account, profileIndex } = this.options;

    // None of the wallet's own the node doesn't have (NOT_SHOWN), unless
    // the chain has it.
    return activityRows({
      account,
      nameCall: nameFacts,
      names: this.#names,
      network: bridgeNetwork(),
      pending: local,
      pools: get(sozuPools),
      profileIndex,
      public: entries,
      shielded,
      state: meta,
    }).filter((row) => !row.dropped);
  }

  /**
   * The rows read so far, newest first.
   *
   * @returns {ActivityRow[]}
   */
  get rows() {
    return this.#rowsOf({
      entries: this.#entries,
      local: this.#local,
      meta: this.#meta,
      shielded: this.#shielded,
    });
  }

  /**
   * All of the account's rows this device keeps, newest first: not only the
   * page shown, and nothing more read from the network. `whole` once they're
   * all of its history, to its first block, each with its time, outcome and
   * fee: not while the archive's blocks are read but their details aren't.
   *
   * @returns {Promise<{ rows: ActivityRow[], whole: boolean }>}
   */
  async keptRows() {
    const history = await this.#publicHistory();
    const [read, local] = await Promise.all([
      history.read(ALL_KEPT),
      listLocalTransactions(this.ownerKey),
    ]);

    return {
      rows: this.#rowsOf({
        entries: read.entries,
        local,
        meta: read.state,
        shielded: this.#shielded,
      }),
      // To its first block, each entry with its time, outcome and fee: a
      // call not read yet can't be said not to be a stake.
      whole: read.complete && !read.entries.some(history.needsDetails),
    };
  }

  /**
   * Reads the account's history to its first block, from the archive, where
   * this device doesn't keep it yet, and each entry's time, outcome and fee:
   * what's kept is then all of it. A run that another overtook goes on from
   * where that one got to.
   *
   * @returns {Promise<Awaited<ReturnType<import("@dusk-network/app-core/history").History["read"]>>>}
   *   All that's kept, read once it's whole
   */
  async #readToFirstBlock() {
    if ((await this.#epoch) === undefined) {
      throw new Error("The activity store is out of reach");
    }

    const history = await this.#publicHistory();
    let complete = false;

    // At least one run: newer blocks than the last one read may hold more.
    // None more once the session stops, as another profile opens or the
    // wallet locks: its archive isn't asked for an account no longer shown.
    for (let run = 0; run < WHOLE_RUNS && !complete; run += 1) {
      this.#throwIfStopped();
      await history
        .sync({ maxDetailRequests: 0, maxRequests: WHOLE_RUN_REQUESTS })
        .catch((error) => {
          if (!(error instanceof StaleHistoryError)) {
            throw error;
          }
        });
      ({ complete } = await history.read({ limit: 1 }));
    }

    if (!complete) {
      throw new Error("The history is too long to read at once");
    }

    this.#throwIfStopped();

    const read = await history.read(ALL_KEPT);
    const missing = read.entries.filter(history.needsDetails);

    if (!missing.length) {
      return read;
    }

    this.#throwIfStopped();
    await history.fillDetails(missing);
    this.#throwIfStopped();

    return history.read(ALL_KEPT);
  }

  /** Stops what reads the history once the session stopped. */
  #throwIfStopped() {
    if (this.#stopped) {
      throw new Error("Another profile opened");
    }
  }

  /**
   * Where reading what this device doesn't keep of the history is: not
   * asked yet ("idle"), under way, done, or failed.
   */
  get missingRead() {
    return this.#missing.state;
  }

  /**
   * Reads what the archive has of the account's history that this device
   * doesn't keep yet, to its first block, each entry with its time, outcome
   * and fee (`#readToFirstBlock`): once a session, for whatever says what the
   * history holds, never from the page History shows alone. One that failed
   * is read again once asked a minute later at the soonest, or at once with
   * `again`, as a Try again asks. The state says how it ended, so what's
   * kept is read again once it's whole (`missingRead` says it's under way).
   *
   * @param {{ again?: boolean }} [options]
   */
  readMissing({ again = false } = {}) {
    const { at, state } = this.#missing;

    if (
      this.#stopped ||
      this.#stale ||
      state === "reading" ||
      state === "done" ||
      (state === "failed" && !again && Date.now() - at < SHIELDED_RETRY_MS)
    ) {
      return;
    }

    this.#missing = { at: Date.now(), state: "reading" };
    this.#readToFirstBlock().then(
      async () => {
        this.#missing = { at: Date.now(), state: "done" };

        // Nothing's read again for a session that stopped meanwhile.
        if (!this.#stopped) {
          await this.keptChanged().catch(() => this.#emit());
        }
      },
      () => {
        this.#missing = { at: Date.now(), state: "failed" };
        this.#emit();
      },
    );
  }

  /**
   * All of the account's rows, read to its first block, with each one's time,
   * outcome and fee: for what can't be said from part of it. A run that another
   * overtook goes on from where that one got to. Without `publicOnly`, its
   * shielded history too, and `shieldedWaiting` says it isn't whole yet.
   *
   * @param {{ publicOnly?: boolean }} [options]
   * @returns {Promise<{ rows: ActivityRow[], shieldedWaiting: boolean }>}
   */
  async whole({ publicOnly = false } = {}) {
    const read = await this.#readToFirstBlock();
    const local = await listLocalTransactions(this.ownerKey);
    const shielded =
      publicOnly || !this.options.shielded
        ? null
        : await this.options.shielded().catch(() => null);

    if (this.#stopped) {
      throw new Error("Another profile opened");
    }

    return {
      rows: this.#rowsOf({
        entries: read.entries,
        local,
        meta: read.state,
        shielded: shielded?.entries ?? this.#shielded,
      }),
      shieldedWaiting: !shielded || Boolean(shielded.pending),
    };
  }

  /** The archive the history is read from: for what else the chain says of it. */
  get archive() {
    return archiveAt(this.options.nodeUrl);
  }

  /**
   * What each stake and unstake with Sozu in `rows` did, from the pool's event
   * in its transaction, read once.
   *
   * @param {ActivityRow[]} rows
   */
  sozuFacts(rows) {
    return sozuFacts({
      account: this.options.account,
      archive: archiveAt(this.options.nodeUrl),
      cache: this.#factsKept,
      rows,
    });
  }

  /** @returns {ActivityState} */
  get state() {
    return {
      complete: this.complete,
      error: this.error,
      hasMore:
        this.loaded && (!this.complete || this.#entries.length >= this.#limit),
      loaded: this.loaded,
      rows: this.rows,
      syncing: this.syncing,
    };
  }

  /**
   * The time, outcome and fee of one synced entry, for its details, when no
   * sync looked them up yet: one request.
   *
   * @param {string} hash
   */
  async loadDetail(hash) {
    const entry = this.#entries.find((e) => e.hash === hash);
    const epoch = await this.#epoch;
    const history = await this.#publicHistory();

    if (!entry || !history.needsDetails(entry) || epoch === undefined) {
      return;
    }

    await history.fillDetails([entry]);
    await this.#reload();
    this.#emit();
  }

  /**
   * Keep one of the wallet's own transactions, shown until the archive has
   * it, and look for it once it went through. With `handing`, it's kept
   * unseen, as the node was asked to broadcast it and hasn't taken it yet,
   * as being handed over by this page: where the page goes first, the next
   * says it's not confirmed yet (`recoverUnfinishedHandOvers`).
   *
   * @param {Omit<ActivityLocalRecord, "id" | "ownerKey" | "status" | "submittedAt">} record
   * @param {{ handing?: boolean }} [options]
   */
  async recordSent(record, { handing = false } = {}) {
    const epoch = await this.#epoch;

    await putLocalTransaction(
      this.ownerKey,
      {
        ...record,
        ...(handing ? { handing: THIS_PAGE } : {}),
        status: handing ? NOT_SHOWN : "submitted",
        submittedAt: Date.now(),
      },
      epoch,
    );
    await this.#reload();
    this.#emit();
    this.refreshSoon(SOON_AFTER_TX_MS);
  }

  /** What's kept of the wallet's own transactions changed: the rows say it. */
  async keptChanged() {
    await this.#reload();
    this.#emit();
  }

  /**
   * Forgets one of the wallet's own transactions it kept, which the node
   * refused as it was asked to broadcast it: it went nowhere.
   *
   * @param {string} hash
   */
  async forgetSent(hash) {
    await deleteLocalTransactions(this.ownerKey, [hash]);
    await this.#reload();
    this.#emit();
  }

  /**
   * A sync run now, for what is new on chain.
   *
   * @returns {Promise<void>}
   */
  refresh() {
    clearTimeout(this.#refreshTimer);

    return this.#run();
  }

  /**
   * One more sync run, after a transaction of this wallet went through: the
   * archive has it once its block is final.
   *
   * @param {number} [delayMs]
   */
  refreshSoon(delayMs = AFTER_TX_MS) {
    clearTimeout(this.#refreshTimer);
    this.#refreshTimer = setTimeout(() => {
      void this.refresh();
    }, delayMs);
  }

  /**
   * The wallet's notes are synced, and can be new, as after a send: the
   * shielded history is asked for again, kept unless they changed. A run
   * under way asks for it anyway.
   */
  notesSynced() {
    this.#shieldedAsked = false;

    if (this.loaded && !this.syncing) {
      void this.#loadShielded();
    }
  }

  /** The next page of kept history, and a sync run for older history when the kept history runs out. */
  async showMore() {
    // From the rows shown: a read gives a block the page cuts through whole.
    this.#limit = Math.max(this.#limit, this.#entries.length) + ACTIVITY_PAGE;
    await this.#reload().catch(() => {});
    this.#emit();

    const history = await this.#publicHistory();
    const missing = this.#entries.filter(history.needsDetails);
    const epoch = await this.#epoch;

    if (missing.length && epoch !== undefined) {
      await history.fillDetails(missing).catch(() => {});
      await this.#reload().catch(() => {});
      this.#emit();
    }

    await this.#checkNames().catch(() => {});

    if (!this.complete && this.#entries.length < this.#limit) {
      await this.#run();
    }
  }

  /**
   * Says the wallet's own transactions whose hand-over never finished, as
   * the page handing them over went first, aren't confirmed yet: they may
   * have gone out. The other tabs' History says so too.
   */
  async #recoverHandOvers() {
    const owners = await recoverUnfinishedHandOvers(THIS_PAGE).catch(() => []);

    if (owners.length) {
      tellOtherTabs({ type: "sent" });
    }
  }

  async #start() {
    try {
      await this.#recoverHandOvers();
      await this.#reload();
      await this.#keptNames();
    } catch {
      // No store here: the archive's answer comes after the sync.
    }

    this.#emit();
    await this.#run();
  }

  /**
   * Paints the kept history, then makes a sync run, once. Resolves after it.
   *
   * @returns {Promise<void>}
   */
  start() {
    this.#started ??= this.#start();

    return this.#started;
  }

  /** Drops the session: whatever its work brings back is ignored. */
  stop() {
    this.#stopped = true;
    clearTimeout(this.#refreshTimer);
    clearTimeout(this.#shieldedTimer);
    this.#listeners.clear();
  }

  /**
   * @param {(state: ActivityState) => void} listener
   * @returns {() => void} Unsubscribes
   */
  subscribe(listener) {
    this.#listeners.add(listener);
    listener(this.state);

    return () => this.#listeners.delete(listener);
  }
}

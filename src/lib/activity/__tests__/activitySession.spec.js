import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";

import fixture from "./fixtures/activity-testnet.json";
import { fakeArchive } from "./fixtures/fakeArchive";

const mocks = vi.hoisted(() => ({
  lookupCounterpartyNames: vi.fn(async () => new Map()),
}));

vi.mock("../counterpartyNames", async (importOriginal) => ({
  .../** @type {typeof import("../counterpartyNames")} */ (
    await importOriginal()
  ),
  lookupCounterpartyNames: mocks.lookupCounterpartyNames,
}));

const [A, B] = Object.keys(fixture.accounts);
const NODE = fixture.nodeUrl;
const FINALIZED = Number(fixture.head.last_finalized_block[0]);

/** @type {Record<string, { receiver: any[], sender: any[] }>} */
const accounts = /** @type {any} */ (fixture.accounts);

/** @param {number} height */
const entryOfA = (height) =>
  [...accounts[A].sender, ...accounts[A].receiver].find(
    (e) => e.block_height === height,
  );

/** @type {import("@dusk-network/app-core/shielded").ShieldedEntry} */
const shieldedEntry = {
  blockHeight: 3861643,
  direction: "in",
  fee: null,
  hash: "ab".repeat(32),
  kind: "shield",
  success: true,
  timestamp: 1_784_723_688_000,
  value: "2000000000",
};

/** @type {typeof import("../activitySession")} */
let sessions;

/** @type {typeof import("../activityStore")} */
let store;

/** @type {import("../activitySession").ActivitySession[]} */
const started = [];

/** A's history, synced by another run: on an earlier visit, or in another tab. */
async function syncA() {
  const { publicHistory } = await import("../activityHistory");
  const epoch = await store.getActivityEpoch();

  await publicHistory({ account: A, epoch, nodeUrl: NODE }).sync();
}

/** @param {Partial<import("../activitySession").ActivitySessionOptions>} [options] */
function sessionFor(options = {}) {
  const session = new sessions.ActivitySession({
    account: A,
    namesNetwork: "testnet",
    nodeUrl: NODE,
    profileIndex: 0,
    ...options,
  });

  started.push(session);

  return session;
}

beforeEach(async () => {
  vi.resetModules();
  store = await import("../activityStore");
  await store.activityDatabase.delete({ disableAutoOpen: false });
  sessions = await import("../activitySession");
  // On a testnet node: the recordings' network.
  (await import("#lib/stores/nodeNetwork.js")).setNodeNetwork(
    (await import("@dusk-network/networks")).networks.testnet,
  );
  mocks.lookupCounterpartyNames.mockReset();
  mocks.lookupCounterpartyNames.mockResolvedValue(new Map());
});

afterEach(() => {
  started.splice(0).forEach((session) => session.stop());
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ActivitySession", () => {
  it("reads the whole history for what can't be said from part of it, past the rows shown, with each one's time", async () => {
    fakeArchive({ finalized: FINALIZED });

    const shielded = vi.fn(async () => ({ entries: [shieldedEntry] }));
    const session = sessionFor({ shielded });
    const { rows, shieldedWaiting } = await session.whole();
    const count = [...accounts[A].sender, ...accounts[A].receiver].length;

    expect(rows.filter(({ source }) => source !== "shielded").length).toBe(
      new Set(
        [...accounts[A].sender, ...accounts[A].receiver].map(
          (entry) => entry.origin,
        ),
      ).size,
    );
    expect(count).toBeGreaterThan(0);
    expect(rows.every(({ incomplete }) => !incomplete)).toBe(true);
    expect(rows.map(({ hash }) => hash)).toContain(shieldedEntry.hash);
    expect(shieldedWaiting).toBe(false);
  });

  it("says a shielded history that couldn't be read, or isn't whole, is still to come, and asks for none for the public side alone", async () => {
    fakeArchive({ finalized: FINALIZED });

    const shielded = vi.fn(async () => ({ entries: [], pending: true }));
    const session = sessionFor({ shielded });

    await expect(session.whole()).resolves.toMatchObject({
      shieldedWaiting: true,
    });

    shielded.mockRejectedValueOnce(new Error("not synced"));

    await expect(session.whole()).resolves.toMatchObject({
      shieldedWaiting: true,
    });

    shielded.mockClear();
    await session.whole({ publicOnly: true });

    expect(shielded).not.toHaveBeenCalled();
  });

  it("gives nothing of the whole history once another profile took over", async () => {
    fakeArchive({ finalized: FINALIZED });

    const session = sessionFor();
    const reading = session.whole();

    session.stop();

    await expect(reading).rejects.toThrow();
  });

  it("paints the kept history at once, then syncs, names the counterparties and adds the shielded history", async () => {
    const node = fakeArchive({ finalized: 4_656_000 });
    const sender = entryOfA(4657992).events[0].data.sender;
    const shielded = vi.fn(async () => ({ entries: [shieldedEntry] }));

    // Kept from an earlier visit: the transfer at 4655845.
    await syncA();
    node.finalized = FINALIZED;
    mocks.lookupCounterpartyNames.mockResolvedValue(
      new Map([[sender, "faucet.dusk"]]),
    );

    const session = sessionFor({ shielded });

    /** @type {import("../activitySession").ActivityState[]} */
    const states = [];

    session.subscribe((state) => states.push(state));
    await session.start();
    await vi.waitFor(() =>
      expect(session.state.rows.at(-1)?.privacy).toBe("shielded"),
    );

    expect(
      states.find((state) => state.loaded)?.rows.map((r) => r.blockHeight),
    ).toEqual([4655845]);
    expect(
      session.state.rows.map((r) => [r.blockHeight, r.source, r.status]),
    ).toEqual([
      [4658012, "public", "executed"],
      [4658000, "public", "executed"],
      [4657992, "public", "executed"],
      [4655845, "public", "executed"],
      [3861643, "shielded", "executed"],
    ]);
    expect(
      session.state.rows.find((r) => r.blockHeight === 4657992),
    ).toMatchObject({ counterparty: sender, counterpartyName: "faucet.dusk" });
    expect(mocks.lookupCounterpartyNames).toHaveBeenCalledWith(
      expect.arrayContaining([sender]),
      { network: "testnet", nodeUrl: NODE },
    );
    expect(session.state).toMatchObject({
      complete: true,
      error: null,
      syncing: false,
    });
  });

  it("shows the newest transactions on a history's first sync too, as the balances read from the chain have them", async () => {
    // A's newest, at 4658012, is in a block final for a few blocks only, as
    // after a transfer just before a restore.
    const node = fakeArchive({ finalized: 4_658_015 });
    const session = sessionFor();

    await session.start();

    expect(session.state.rows.map((r) => r.blockHeight)).toEqual([
      4658012, 4658000, 4657992, 4655845,
    ]);
    // Read in two syncs: under the blocks a first one reads to, ten under
    // the last final block, then above them.
    expect(
      node
        .historyQueries()
        .filter((l) => l.query.includes("fromBlock: 4658006,")),
    ).not.toHaveLength(0);
    expect(session.state).toMatchObject({ error: null, syncing: false });
  });

  it("asks for a shielded history it couldn't have yet again once the notes are synced, or a minute later", async () => {
    fakeArchive();

    const shielded = vi
      .fn()
      .mockResolvedValueOnce({ entries: [], pending: true })
      .mockResolvedValueOnce({ entries: [], pending: true })
      .mockResolvedValue({ entries: [shieldedEntry] });
    const session = sessionFor({ shielded });

    await session.start();
    await vi.waitFor(() => expect(shielded).toHaveBeenCalledTimes(1));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    try {
      // The wallet's sync completes: asked again at once.
      session.notesSynced();
      await vi.waitFor(() => expect(shielded).toHaveBeenCalledTimes(2));

      // Still pending: asked again a minute later, with no run or sync.
      await vi.advanceTimersByTimeAsync(sessions.SHIELDED_RETRY_MS);
      await vi.waitFor(() => expect(shielded).toHaveBeenCalledTimes(3));
    } finally {
      vi.useRealTimers();
    }

    await vi.waitFor(() =>
      expect(session.state.rows.at(-1)?.privacy).toBe("shielded"),
    );

    // Had: asked again only when the notes synced again, for new ones.
    await session.refresh();

    expect(shielded).toHaveBeenCalledTimes(3);

    session.notesSynced();
    await vi.waitFor(() => expect(shielded).toHaveBeenCalledTimes(4));
  });

  it("keeps a counterparty's kept name when checking it fails, and checks it again next run", async () => {
    fakeArchive();

    const sender = entryOfA(4657992).events[0].data.sender;

    // Kept from an earlier visit: the history, and the sender's name.
    await syncA();
    await store.putCounterpartyNames(
      "testnet",
      new Map([[sender, "faucet.dusk"]]),
      { epoch: await store.getActivityEpoch() },
    );

    // The lens is out of reach: the lookup leaves the account out.
    mocks.lookupCounterpartyNames.mockResolvedValue(new Map());

    const session = sessionFor();

    await session.start();

    expect(
      session.state.rows.find((r) => r.blockHeight === 4657992),
    ).toMatchObject({ counterpartyName: "faucet.dusk" });

    const asked = () =>
      mocks.lookupCounterpartyNames.mock.calls.filter((call) =>
        /** @type {string[][]} */ (/** @type {unknown} */ (call))[0].includes(
          sender,
        ),
      ).length;

    expect(asked()).toBe(1);

    await session.refresh();

    expect(asked()).toBe(2);
  });

  it("shows the wallet's own send at once, and the chain's row instead once the archive has it", async () => {
    const node = fakeArchive({ finalized: 4_658_000 });
    const hash = entryOfA(4658012).origin;
    const session = sessionFor();

    await session.start();
    await session.recordSent({
      amount: "100000000000",
      hash,
      kind: "contract_call",
      privacy: "public",
    });

    expect(session.state.rows[0]).toMatchObject({
      hash,
      source: "sent",
      status: "pending",
    });

    node.finalized = FINALIZED;
    await session.refresh();

    expect(session.state.rows[0]).toMatchObject({
      blockHeight: 4658012,
      hash,
      source: "public",
      status: "executed",
    });
    expect(
      await store.listLocalTransactions(store.activityOwnerKey("testnet", A)),
    ).toEqual([]);
  });

  it("takes a send the node refused as it was asked to broadcast it out of the rows and the store", async () => {
    fakeArchive({ finalized: 4_658_000 });
    const hash = "f1".repeat(32);
    const session = sessionFor();

    await session.start();
    await session.recordSent({
      amount: "100000000",
      direction: "out",
      hash,
      kind: "transfer",
      privacy: "public",
      to: B,
    });

    expect(session.state.rows.find((row) => row.hash === hash)).toMatchObject({
      status: "pending",
      value: 100_000_000n,
    });

    await session.forgetSent(hash);

    expect(session.state.rows.find((row) => row.hash === hash)).toBeUndefined();
    expect(
      await store.listLocalTransactions(store.activityOwnerKey("testnet", A)),
    ).toEqual([]);
  });

  it("puts a call to the bridge set for a local deployment under Bridge, on a network whose file has no DuskEVM", async () => {
    const local = "cd".repeat(32);
    const hash = "c2".repeat(32);

    (await import("#lib/stores/nodeNetwork.js")).setNodeNetwork(
      (await import("@dusk-network/networks")).networks.devnet,
    );
    vi.stubEnv("VITE_BRIDGE_CONTRACT_ID", local);
    fakeArchive({ finalized: 4_656_000 });
    const session = sessionFor();

    await session.start();
    await session.recordSent({
      amount: "100000000",
      contractId: local,
      fnName: "depositETHToWithValue",
      hash,
      kind: "contract_call",
      privacy: "public",
    });

    expect(session.state.rows.find((row) => row.hash === hash)).toMatchObject({
      category: "bridge",
    });
  });

  it("keeps the name typed for a send with the chain's row, once the archive has it", async () => {
    const node = fakeArchive({ finalized: 4_658_000 });
    const hash = entryOfA(4658012).origin;
    const session = sessionFor();

    await session.start();
    await session.recordSent({
      amount: "100000000000",
      hash,
      kind: "contract_call",
      privacy: "public",
      toName: "alice.dusk",
    });
    node.finalized = FINALIZED;
    await session.refresh();

    expect(session.state.rows[0]).toMatchObject({
      hash,
      source: "public",
      status: "executed",
      toName: "alice.dusk",
    });
    expect(
      await store.listLocalTransactions(store.activityOwnerKey("testnet", A)),
    ).toEqual([expect.objectContaining({ hash, settled: true })]);
  });

  it("settles a shielded send against the shielded history, keeping its memo, and stops waiting for the archive", async () => {
    fakeArchive();

    const hash = shieldedEntry.hash;
    const shielded = vi
      .fn()
      .mockResolvedValueOnce({ entries: [] })
      .mockResolvedValue({
        entries: [{ ...shieldedEntry, direction: "out", kind: "transfer" }],
      });
    const session = sessionFor({ shielded });

    await session.start();
    await vi.waitFor(() => expect(shielded).toHaveBeenCalledTimes(1));

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    try {
      await session.recordSent({
        amount: "2000000000",
        hash,
        kind: "transfer",
        memo: "Invoice 42",
        privacy: "shielded",
        to: B,
      });

      // The notes synced after the send: the shielded history has it, the
      // record settles, and no refresh is asked for any more.
      session.notesSynced();
      await vi.waitFor(() => expect(shielded).toHaveBeenCalledTimes(2));
      await vi.waitFor(async () =>
        expect(
          await store.listLocalTransactions(
            store.activityOwnerKey("testnet", A),
          ),
        ).toEqual([expect.objectContaining({ hash, settled: true })]),
      );

      // The refresh the send asked for runs, and asks for no other.
      await vi.advanceTimersByTimeAsync(sessions.AFTER_TX_MS);
      await vi.waitFor(() => expect(session.state.syncing).toBe(false));

      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }

    expect(session.state.rows.find((r) => r.hash === hash)).toMatchObject({
      memo: "Invoice 42",
      source: "shielded",
      status: "executed",
    });
  });

  it("looks for a send every few seconds at first, and less often once it's been a while", async () => {
    fakeArchive();

    const session = sessionFor();

    await session.start();

    vi.useFakeTimers({
      now: Date.now(),
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });

    try {
      const refresh = vi.spyOn(session, "refresh");

      await session.recordSent({
        amount: "2000000000",
        hash: "ab".repeat(32),
        kind: "transfer",
        memo: "",
        privacy: "public",
        to: B,
      });

      await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS - 1);

      expect(refresh).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);

      expect(refresh).toHaveBeenCalledOnce();

      await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
      await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);

      expect(refresh).toHaveBeenCalledTimes(2);

      // Past two minutes with no sign of it: as often as before.
      vi.setSystemTime(Date.now() + 120_000);
      await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
      await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);
      await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
      refresh.mockClear();
      await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);

      expect(refresh).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(sessions.AFTER_TX_MS);

      expect(refresh).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      session.stop();
    }
  });

  it("looks for a send its screen said went through every few seconds, until the archive has it", async () => {
    const node = fakeArchive({ finalized: 4_658_000 });
    const hash = entryOfA(4658012).origin;
    const ownerKey = store.activityOwnerKey("testnet", A);
    const session = sessionFor();

    /** Its run under way ends: the store's work goes on with fake timers. */
    const runEnds = async () => {
      for (let i = 0; i < 200 && session.state.syncing; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }

      // What follows the run: its names and its shielded side.
      for (let i = 0; i < 20; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };

    await session.start();

    vi.useFakeTimers({
      now: Date.now(),
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });

    try {
      const refresh = vi.spyOn(session, "refresh");

      await session.recordSent({
        amount: "100000000000",
        hash,
        kind: "contract_call",
        privacy: "public",
      });
      // The screen following it says the block took it, as it keeps it, and
      // is left before the archive has it.
      await store.changeLocalTransactions(hash, {
        blockHeight: 4658012,
        feePaid: "1000000",
        status: "executed",
      });
      await session.keptChanged();
      await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);
      await runEnds();

      expect(refresh).toHaveBeenCalledOnce();

      // Final now: the next look finds it, and its record goes.
      node.finalized = FINALIZED;
      await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);
      await runEnds();

      expect(refresh).toHaveBeenCalledTimes(2);
      expect(session.state.rows[0]).toMatchObject({
        hash,
        source: "public",
        status: "executed",
      });
      expect(
        (await store.listLocalTransactions(ownerKey)).filter((r) => !r.settled),
      ).toEqual([]);
    } finally {
      vi.useRealTimers();
      session.stop();
    }
  });

  it("looks for a payment another profile here sent to it every few seconds, until the archive has it, two minutes at most", async () => {
    const node = fakeArchive({ finalized: 4_657_995 });
    const session = sessionFor();
    const { awaitArrival, forgetArrivals } = await import("../arrivals");
    const arriving = entryOfA(4658000);

    /** Its run under way ends: the store's work goes on with fake timers. */
    const runEnds = async () => {
      for (let i = 0; i < 200 && session.state.syncing; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }

      // What follows the run: its names and its shielded side.
      for (let i = 0; i < 20; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };

    await session.start();

    vi.useFakeTimers({
      now: Date.now(),
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });

    try {
      const refresh = vi.spyOn(session, "refresh");

      // Sent from another profile here to this one: the archive has it only
      // once its block is final.
      awaitArrival({ hash: arriving.origin, to: A });
      session.lookForArrivals();
      await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);
      await runEnds();

      expect(refresh).toHaveBeenCalledOnce();
      expect(session.state.rows.map((r) => r.hash)).not.toContain(
        arriving.origin,
      );

      // Final now: the next look finds it, and it's looked for no more.
      node.finalized = FINALIZED;
      await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);
      await runEnds();

      expect(refresh).toHaveBeenCalledTimes(2);
      expect(session.state.rows.map((r) => r.hash)).toContain(arriving.origin);

      await vi.advanceTimersByTimeAsync(sessions.AFTER_TX_MS);

      expect(refresh).toHaveBeenCalledTimes(2);

      // One the archive never has is looked for two minutes, no more.
      awaitArrival({ hash: "ef".repeat(32), to: A });
      session.lookForArrivals();

      for (let at = 0; at < 120_000; at += sessions.SOON_AFTER_TX_MS) {
        await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);
        await runEnds();
      }

      refresh.mockClear();
      await vi.advanceTimersByTimeAsync(2 * sessions.AFTER_TX_MS);
      await runEnds();

      expect(refresh).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      forgetArrivals();
      session.stop();
    }
  });

  // Amélie's: a stranger's payment the total already counted was in neither
  // Home nor History for a minute or two, nor said on the Review of paying
  // him back: the archive lists a block once it's final.
  it("reads the history again at once as the balance moves, and every few seconds until it has something new, a minute at most", async () => {
    const node = fakeArchive({ finalized: 4_657_995 });
    const session = sessionFor();
    const arriving = entryOfA(4658000);

    /** Its run under way ends: the store's work goes on with fake timers. */
    const runEnds = async () => {
      for (let i = 0; i < 200 && session.state.syncing; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }

      for (let i = 0; i < 20; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    };

    await session.start();

    vi.useFakeTimers({
      now: Date.now(),
      toFake: ["Date", "setTimeout", "clearTimeout"],
    });

    try {
      const refresh = vi.spyOn(session, "refresh");

      // The balance moved: read at once, though the archive lists nothing
      // new yet.
      session.lookForNew();
      await runEnds();

      expect(refresh).toHaveBeenCalledOnce();
      expect(session.state.rows.map((r) => r.hash)).not.toContain(
        arriving.origin,
      );

      await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);
      await runEnds();

      expect(refresh).toHaveBeenCalledTimes(2);

      // Final now: the next read finds it, and it's read again no more.
      node.finalized = FINALIZED;
      await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);
      await runEnds();

      expect(refresh).toHaveBeenCalledTimes(3);
      expect(session.state.rows.map((r) => r.hash)).toContain(arriving.origin);

      await vi.advanceTimersByTimeAsync(2 * sessions.AFTER_TX_MS);
      await runEnds();

      expect(refresh).toHaveBeenCalledTimes(3);

      // A move that brings nothing to the history: a minute, no more.
      session.lookForNew();

      for (let at = 0; at < sessions.LOOK_FOR_NEW_MS; at += 5000) {
        await vi.advanceTimersByTimeAsync(sessions.SOON_AFTER_TX_MS);
        await runEnds();
      }

      refresh.mockClear();
      await vi.advanceTimersByTimeAsync(2 * sessions.AFTER_TX_MS);
      await runEnds();

      expect(refresh).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      session.stop();
    }
  });

  it("tells nobody anything once stopped", async () => {
    fakeArchive();

    const listener = vi.fn();
    const session = sessionFor();

    session.subscribe(listener);
    listener.mockClear();

    const run = session.start();

    session.stop();
    await run;

    expect(listener).not.toHaveBeenCalled();
  });

  it("says nothing of a run another one overtook, and shows the history as that one left it", async () => {
    const node = fakeArchive();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const atWindow = Promise.withResolvers();
    const held = Promise.withResolvers();
    let holding = true;

    // The session's run waits at its first window...
    node.before = async (query) => {
      if (holding && query.includes("toBlock")) {
        holding = false;
        atWindow.resolve(undefined);
        await held.promise;
      }
    };

    const session = sessionFor();
    const run = session.start();

    await atWindow.promise;

    // ... while another run finds the node on another chain, and starts the
    // history over there.
    node.genesis = "ff".repeat(32);
    await syncA();
    held.resolve(undefined);
    await run;

    expect(session.state).toMatchObject({ error: null, syncing: false });
    expect(warn).not.toHaveBeenCalled();
    expect(session.state.rows.map((r) => r.blockHeight)).toEqual([
      4658012, 4658000, 4657992, 4655845,
    ]);
    expect(
      await store.getActivityMeta(store.activityOwnerKey("testnet", A)),
    ).toMatchObject({ genesis: "ff".repeat(32) });
  });

  it("shows more below a block the first page showed whole, however big", async () => {
    // Derived: 10 transfers on top, each in its own block, then 100 in one
    // block, then 30 older ones, oldest first as the archive lists them.
    const sample = accounts[A].receiver[0];
    /** @param {number} height @param {number} n */
    const at = (height, n) => ({
      ...sample,
      ["block_height"]: height,
      origin: n.toString(16).padStart(64, "0"),
    });
    const top = FINALIZED - 100;
    const receiver = [
      ...Array.from({ length: 30 }, (_, i) => at(top - 59 + i, 300 + i)),
      ...Array.from({ length: 100 }, (_, i) => at(top - 20, 100 + i)),
      ...Array.from({ length: 10 }, (_, i) => at(top - 9 + i, 1 + i)),
    ];

    fakeArchive({ accounts: { [A]: { receiver, sender: [] } } });

    // A session syncs once a start: enough of them to keep the whole history.
    let session = sessionFor();

    await session.start();
    for (let i = 0; i < 5 && !session.state.complete; i += 1) {
      session.stop();
      session = sessionFor();
      await session.start();
    }

    // The first page: the 10, then the 100 of the block it cuts through.
    expect(session.state.complete).toBe(true);
    expect(session.state.rows).toHaveLength(110);

    await session.showMore();

    expect(session.state.rows).toHaveLength(140);
    // Several syncs of a 140-entry history: more than the default 5 s on a
    // busy CI runner.
  }, 30_000);

  // Amélie's: a search said "Nothing on this device" of payments History had,
  // found only once Show more had shown them.
  it("gives all of the history this device keeps for a search, past the rows shown, asking the network nothing more", async () => {
    const sample = accounts[A].receiver[0];
    const top = FINALIZED - 100;
    // 80 transfers, each in its own block, oldest first as the archive lists
    // them: more than a page.
    const receiver = Array.from({ length: 80 }, (_, i) => ({
      ...sample,
      ["block_height"]: top - 79 + i,
      origin: (i + 1).toString(16).padStart(64, "0"),
    }));
    const node = fakeArchive({ accounts: { [A]: { receiver, sender: [] } } });

    let session = sessionFor();

    await session.start();
    for (let i = 0; i < 5 && !session.state.complete; i += 1) {
      session.stop();
      session = sessionFor();
      await session.start();
    }

    expect(session.state.complete).toBe(true);
    expect(session.state.rows).toHaveLength(50);

    const asked = node.log.length;
    const { rows: kept } = await session.keptRows();

    expect(kept).toHaveLength(80);
    // The oldest too, which History shows only after Show more.
    expect(kept.map(({ hash }) => hash)).toContain(receiver[0].origin);
    expect(node.log).toHaveLength(asked);
  }, 30_000);

  // Nandini's: Staking said "No staking yet." of a profile that staked with
  // Sozu, as its stakes were further back than the page History had shown;
  // Chen's: Review said nothing of a stranger's memo of three days before.
  it("gives all of the history to what says what it holds, past the page History shows, reading from the archive what this device doesn't keep", async () => {
    const sample = accounts[A].receiver[0];
    const top = FINALIZED - 100;
    // 1000 transfers, each in its own block, oldest first as the archive
    // lists them: more than a session's first sync reads. Each with its
    // details, as the archive has them.
    const receiver = Array.from({ length: 1000 }, (_, i) => ({
      ...sample,
      ["block_height"]: top - 999 + i,
      origin: (i + 1).toString(16).padStart(64, "0"),
    }));
    const details = Object.fromEntries(
      receiver.map(({ origin }) => [
        origin,
        /** @type {any} */ (fixture.details)[sample.origin],
      ]),
    );

    fakeArchive({ accounts: { [A]: { receiver, sender: [] } }, details });

    const activity = await import("..");
    const session = activity.activityFor({
      account: A,
      namesNetwork: "testnet",
      nodeUrl: NODE,
      profileIndex: 0,
    });

    await session.start();

    // The page History shows, of a history this device doesn't keep whole.
    expect(get(activity.activityState)).toMatchObject({ complete: false });
    expect(get(activity.activityState).rows).toHaveLength(50);

    /** @type {import("..").WholeActivity[]} */
    const seen = [];
    const stop = activity.wholeActivity.subscribe((value) => seen.push(value));

    await vi.waitFor(
      () => expect(seen.at(-1)).toMatchObject({ reading: false, whole: true }),
      { timeout: 50_000 },
    );
    stop();

    const whole = /** @type {import("..").WholeActivity} */ (seen.at(-1));

    expect(whole.rows).toHaveLength(1000);
    expect(whole.rows.map(({ hash }) => hash)).toContain(receiver[0].origin);
    expect(whole.failed).toBe(false);
    // History's page stays as it was.
    expect(get(activity.activityState).rows).toHaveLength(50);
    activity.stopActivity();
  }, 60_000);

  // Codex's, round 40: a profile switched to, or the wallet locked, as all
  // of the history was read went on reading it, details and all, for an
  // account no longer shown.
  it("reads nothing more of what this device doesn't keep of the history once its session stops", async () => {
    const node = fakeArchive({ finalized: FINALIZED });
    const session = sessionFor();
    /** @param {string} query */
    const isDetails = (query) => query.includes("tx(hash:");

    vi.spyOn(console, "warn").mockImplementation(() => {});
    // Its rows' details unread as it starts.
    node.before = async (query) => {
      if (isDetails(query)) {
        throw new TypeError("fetch failed");
      }
    };
    await session.start();

    const reached = Promise.withResolvers();
    const held = Promise.withResolvers();

    node.before = async (query) => {
      if (query.includes("moonlightHistory")) {
        reached.resolve(undefined);
        await held.promise;
      }
    };
    session.readMissing();
    await reached.promise;

    // Another profile opens as a run reads the archive.
    session.stop();

    const asked = node.log.length;

    node.before = null;
    held.resolve(undefined);

    await vi.waitFor(() => expect(session.missingRead).not.toBe("reading"));
    expect(
      node.log.slice(asked).filter(({ query }) => isDetails(query)),
    ).toStrictEqual([]);
  });

  // Codex's, round 40: once the archive's blocks were all read, all of the
  // history said it was whole while its details were still read, or after
  // they couldn't be: a call not read can't be said not to be a stake.
  it("says all of the history isn't whole while its rows' details are read, and that it couldn't be read where they couldn't", async () => {
    const node = fakeArchive({ finalized: FINALIZED });
    const activity = await import("..");
    const session = activity.activityFor({
      account: A,
      namesNetwork: "testnet",
      nodeUrl: NODE,
      profileIndex: 0,
    });
    /** @param {string} query */
    const isDetails = (query) => query.includes("tx(hash:");

    vi.spyOn(console, "warn").mockImplementation(() => {});
    // Its rows' details unread as it starts.
    node.before = async (query) => {
      if (isDetails(query)) {
        throw new TypeError("fetch failed");
      }
    };
    await session.start();

    const asked = Promise.withResolvers();
    const answered = Promise.withResolvers();

    node.before = async (query) => {
      if (isDetails(query)) {
        asked.resolve(undefined);
        await answered.promise;
        throw new TypeError("fetch failed");
      }
    };

    /** @type {import("..").WholeActivity[]} */
    const seen = [];
    const stop = activity.wholeActivity.subscribe((value) => seen.push(value));

    try {
      // Its blocks all read: their details asked for.
      await asked.promise;
      await session.keptChanged();

      await vi.waitFor(() =>
        expect(seen.at(-1)).toMatchObject({
          failed: false,
          reading: true,
          whole: false,
        }),
      );

      answered.resolve(undefined);

      await vi.waitFor(() =>
        expect(seen.at(-1)).toMatchObject({
          failed: true,
          reading: false,
          whole: false,
        }),
      );
    } finally {
      answered.resolve(undefined);
      stop();
      activity.stopActivity();
    }
  });

  it("says where what this device doesn't keep of the history couldn't be read, and reads it again once asked", async () => {
    const node = fakeArchive({ finalized: FINALIZED });
    const session = sessionFor();

    await session.start();
    node.down = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const listener = vi.fn();

    session.subscribe(listener);
    session.readMissing();

    await vi.waitFor(() => expect(session.missingRead).toBe("failed"));
    expect(listener).toHaveBeenCalled();

    // Not again at each change of state: a minute later, or once asked.
    session.readMissing();
    expect(session.missingRead).toBe("failed");

    node.down = false;
    session.readMissing({ again: true });
    expect(session.missingRead).toBe("reading");
    await vi.waitFor(() => expect(session.missingRead).toBe("done"));
    expect((await session.keptRows()).whole).toBe(true);
  });

  it("keeps the archive's error for the state and still shows what it kept", async () => {
    const node = fakeArchive({ finalized: 4_656_000 });

    await sessionFor().start();
    node.down = true;
    vi.spyOn(console, "warn").mockImplementation(() => {});

    const session = sessionFor();

    await session.start();

    expect(session.state).toMatchObject({
      error: "fetch failed",
      loaded: true,
    });
    expect(session.state.rows.map((r) => r.blockHeight)).toEqual([4655845]);
  });
});

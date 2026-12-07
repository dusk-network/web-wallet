import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/svelte";
import { get, writable } from "svelte/store";

import {
  arrivalNoticeState,
  arrivalSeen,
  arrivalTitle,
  chooseArrivalNotice,
  followNotificationClicks,
  followsWhileAway,
  forgetArrivalTitle,
  stopArrivalNotice,
  transferEnded,
} from "../arrivalNotice";
import { networks } from "@dusk-network/networks";

import {
  activityFor,
  activityState,
  stopActivity,
} from "#lib/activity/index.js";
import fixture from "#lib/activity/__tests__/fixtures/activity-testnet.json";
import { fakeArchive } from "#lib/activity/__tests__/fixtures/fakeArchive.js";
import TransactionStatus from "#lib/components/TransactionStatus/TransactionStatus.svelte";
import { settingsStore, walletStore } from "#lib/stores/index.js";
import { setNodeNetwork } from "#lib/stores/nodeNetwork.js";

import { followArrivals } from "../arrivalFollowing";

const stores = vi.hoisted(() => ({
  /** @type {any} */
  deposits: null,
  /** @type {any} */
  transfers: null,
  /** @type {any} */
  withdrawals: null,
}));

const mocks = vi.hoisted(() => ({
  followRouteTransfers: vi.fn(() => () => {}),
  goto: vi.fn(),
  resumeRecentDeposits: vi.fn(),
  resumeUnsettledWithdrawals: vi.fn(),
}));

vi.mock("../routeHistory", async () => {
  const { writable: makeStore } = await import("svelte/store");

  stores.transfers = makeStore([]);

  return { FOLLOW_FOR_MS: 86_400_000, routeTransfers: stores.transfers };
});

vi.mock("../depositActivity", async () => {
  const { writable: makeStore } = await import("svelte/store");

  stores.deposits = makeStore([]);

  return {
    depositActivityStore: stores.deposits,
    resumeRecentDeposits: mocks.resumeRecentDeposits,
  };
});

vi.mock("../withdrawalTracking", async () => {
  const { writable: makeStore } = await import("svelte/store");

  stores.withdrawals = makeStore([]);

  return {
    resumeUnsettledWithdrawals: mocks.resumeUnsettledWithdrawals,
    withdrawalActivityStore: stores.withdrawals,
  };
});

vi.mock("../routeFollowing", () => ({
  followRouteTransfers: mocks.followRouteTransfers,
}));

vi.mock("#lib/navigation/index.js", () => ({ goto: mocks.goto }));

// A send followed until a block takes it: not before a test says so.
const sends = vi.hoisted(() => ({
  /** @type {import("vitest").Mock<(hash: string, options: any) => Promise<any>>} */
  followTransaction: vi.fn(() => new Promise(() => {})),
}));

vi.mock("#lib/transactions/index.js", async (importOriginal) => ({
  .../** @type {object} */ (await importOriginal()),
  followTransaction: sends.followTransaction,
}));

/** A browser that can notify, as `answer` says, with what it showed. */
function browser({ answer = "granted", permission = "default" } = {}) {
  /** @type {any[]} */
  const shown = [];
  const asked = vi.fn();

  class Stand {
    static permission = permission;

    static async requestPermission() {
      asked();
      Stand.permission = answer;

      return answer;
    }

    /**
     * @param {string} title
     * @param {any} options
     */
    constructor(title, options) {
      shown.push({ options, title });
      this.close = vi.fn();
      Stand.last = this;
    }

    /** @type {any} */
    static last = null;
  }

  vi.stubGlobal("Notification", Stand);

  return { Stand, asked, shown };
}

/**
 * A browser that notifies through a service worker, as a phone's does: what
 * the worker showed, what it was registered with, and its message to the
 * page as a notification is pressed.
 */
function withWorker() {
  /** @type {any[]} */
  const shown = [];
  const registered = vi.fn();
  const events = new EventTarget();

  class Registration {
    /**
     * @param {string} title
     * @param {any} options
     */
    async showNotification(title, options) {
      shown.push({ options, title });
    }
  }

  const registration = new Registration();

  vi.stubGlobal("ServiceWorkerRegistration", Registration);
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      addEventListener: events.addEventListener.bind(events),
      ready: Promise.resolve(registration),
      async register(/** @type {any[]} */ ...args) {
        registered(...args);

        return registration;
      },
      removeEventListener: events.removeEventListener.bind(events),
    },
  });

  return {
    /** @param {string} url */
    press: (url) =>
      events.dispatchEvent(
        new MessageEvent("message", { data: { type: "arrival-open", url } }),
      ),
    registered,
    shown,
  };
}

/** A phone's browser, by what it says it is. */
const onPhone = () =>
  vi
    .spyOn(navigator, "userAgent", "get")
    .mockReturnValue("Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36");

/**
 * Whether they're looking at the page.
 *
 * @param {boolean} looking
 */
const lookingAtPage = (looking) => {
  vi.spyOn(document, "hasFocus").mockReturnValue(looking);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(
    looking ? "visible" : "hidden",
  );
};

describe("Being told when a transfer arrives", () => {
  beforeEach(() => {
    localStorage.clear();
    stopArrivalNotice();
    forgetArrivalTitle();
    lookingAtPage(false);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "serviceWorker");
    localStorage.clear();
  });

  it("asks nothing of the browser until they press for it", () => {
    const { asked, shown } = browser();

    stopArrivalNotice();

    expect(get(arrivalNoticeState)).toBe("offer");
    expect(followsWhileAway()).toBe(false);

    transferEnded({ id: "a", title: "1 DUSK arrived on Dusk" });

    expect(asked).not.toHaveBeenCalled();
    expect(shown).toStrictEqual([]);
  });

  it("notifies once they chose it, of what ends while they're away, and opens where it says when it's pressed", async () => {
    const { Stand, asked, shown } = browser();
    const onOpen = vi.fn();

    await chooseArrivalNotice();

    expect(asked).toHaveBeenCalledOnce();
    expect(get(arrivalNoticeState)).toBe("on");
    expect(followsWhileAway()).toBe(true);

    transferEnded({ id: "a", onOpen, title: "1 DUSK arrived on Dusk" });

    await vi.waitFor(() =>
      expect(shown).toMatchObject([
        { options: { tag: "a" }, title: "1 DUSK arrived on Dusk" },
      ]),
    );

    Stand.last.onclick();

    expect(onOpen).toHaveBeenCalledOnce();
    expect(Stand.last.close).toHaveBeenCalledOnce();
  });

  it("notifies of nothing once another tab turned it off, though this one, its state followed, last saw it on", async () => {
    const { shown } = browser();
    // A page that shows the state, as a transfer's screen does.
    const following = arrivalNoticeState.subscribe(() => {});

    try {
      await chooseArrivalNotice();

      expect(get(arrivalNoticeState)).toBe("on");

      // Turn off pressed in another tab: what this device keeps.
      localStorage.removeItem(`${CONFIG.LOCAL_STORAGE_APP_KEY}-arrival-notice`);
      transferEnded({ id: "b", title: "1 DUSK arrived on Dusk" });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(shown).toStrictEqual([]);
    } finally {
      following();
    }
  });

  it("stays chosen on this device, until it's turned off", async () => {
    const { shown } = browser();

    await chooseArrivalNotice();
    stopArrivalNotice();

    expect(get(arrivalNoticeState)).toBe("offer");

    transferEnded({ id: "a", title: "1 DUSK arrived on Dusk" });

    expect(shown).toStrictEqual([]);
  });

  it("leaves whoever is looking at the page to see it there: no notification, and the title as it is", async () => {
    const { shown } = browser();

    await chooseArrivalNotice();
    lookingAtPage(true);
    transferEnded({ id: "a", title: "1 DUSK arrived on Dusk" });

    expect(shown).toStrictEqual([]);
    expect(get(arrivalTitle)).toBe("");
  });

  it("says what ended in the tab's title, chosen or not, until they're back", () => {
    browser();

    transferEnded({ id: "a", title: "1 DUSK arrived on Dusk" });

    expect(get(arrivalTitle)).toBe("1 DUSK arrived on Dusk");

    arrivalSeen();

    expect(get(arrivalTitle)).toBe("1 DUSK arrived on Dusk");

    lookingAtPage(true);
    arrivalSeen();

    expect(get(arrivalTitle)).toBe("");
  });

  it("says the title will tell where the browser refuses, and follows on", async () => {
    browser({ answer: "denied" });

    await chooseArrivalNotice();

    expect(get(arrivalNoticeState)).toBe("refused");
    expect(followsWhileAway()).toBe(true);
  });

  it("offers a notification on a phone through the wallet's service worker, and opens what arrived as it's pressed", async () => {
    browser();
    onPhone();

    const worker = withWorker();

    stopArrivalNotice();

    // Offered: nothing registered until it's chosen.
    expect(get(arrivalNoticeState)).toBe("offer");
    expect(worker.registered).not.toHaveBeenCalled();

    await chooseArrivalNotice();

    expect(get(arrivalNoticeState)).toBe("on");
    expect(worker.registered).toHaveBeenCalledExactlyOnceWith(
      "/some-base-path/service-worker.js",
      expect.objectContaining({ scope: "/some-base-path/" }),
    );

    const stop = followArrivals();
    // As every page follows a notification pressed (the root layout).
    const stopClicks = followNotificationClicks((href) => mocks.goto(href));

    transferEnded({
      href: "/dashboard/bridge/transactions?tx=ff",
      id: "a",
      title: "1 DUSK arrived on Dusk",
    });

    await vi.waitFor(() =>
      expect(worker.shown).toMatchObject([
        {
          options: {
            data: {
              url: `${location.origin}/some-base-path/dashboard/bridge/transactions?tx=ff`,
            },
            tag: "a",
          },
          title: "1 DUSK arrived on Dusk",
        },
      ]),
    );

    // Pressed: the wallet goes to what arrived, and only to its own pages.
    worker.press(
      `${location.origin}/some-base-path/dashboard/bridge/transactions?tx=ff`,
    );
    worker.press("https://elsewhere.example/some-base-path/dashboard");

    expect(mocks.goto).toHaveBeenCalledExactlyOnceWith(
      "/dashboard/bridge/transactions?tx=ff",
    );
    stop();
    stopClicks();
    mocks.goto.mockClear();
  });

  it("offers no notification on a phone that can't give one, which shows no tab's title either: the screen says it there; where a browser has none, the title says it", async () => {
    browser({ answer: "denied" });
    onPhone();
    stopArrivalNotice();

    expect(get(arrivalNoticeState)).toBe("phone");
    expect(followsWhileAway()).toBe(true);

    // Refused on a phone that could, it says where it's said instead.
    withWorker();
    await chooseArrivalNotice();

    expect(get(arrivalNoticeState)).toBe("refused");

    vi.restoreAllMocks();
    lookingAtPage(false);
    vi.stubGlobal("Notification", undefined);
    stopArrivalNotice();

    expect(get(arrivalNoticeState)).toBe("unavailable");
  });

  it("still says it in the title where notifying from a page throws", async () => {
    const { Stand } = browser();

    await chooseArrivalNotice();
    vi.stubGlobal(
      "Notification",
      Object.assign(
        function () {
          throw new TypeError("Illegal constructor");
        },
        { permission: Stand.permission },
      ),
    );
    stopArrivalNotice();
    localStorage.setItem(
      `${CONFIG.LOCAL_STORAGE_APP_KEY}-arrival-notice`,
      "on",
    );

    expect(() =>
      transferEnded({ id: "a", title: "1 DUSK arrived on Dusk" }),
    ).not.toThrow();
    expect(get(arrivalTitle)).toBe("1 DUSK arrived on Dusk");
  });

  describe("watching the transfers", () => {
    /** @type {() => void} */
    let stop;

    const route = {
      chain: { name: "BSC" },
      destination: "bsc",
      origin: "duskDs",
    };
    const service = (/** @type {string} */ stage) => ({
      amountLux: 3_000_000_000n,
      feeLux: 1_000_000_000n,
      hash: "aa",
      kind: "service",
      route,
      stage,
    });

    beforeEach(() => {
      browser();
      stores.transfers.set([]);
      stores.deposits.set([]);
      stores.withdrawals.set([]);
      stop = followArrivals();
    });

    afterEach(() => stop());

    it("says what arrived, from a change alone: not what had ended as it was first seen", () => {
      stores.transfers.set([{ ...service("arrived"), hash: "old" }]);

      expect(get(arrivalTitle)).toBe("");

      stores.transfers.set([service("sent")]);

      expect(get(arrivalTitle)).toBe("");

      stores.transfers.set([service("arrived")]);

      // What arrived, the bridge's fee taken, and where.
      expect(get(arrivalTitle)).toMatch(/(?:^|\s)2 DUSK\b/);
      expect(get(arrivalTitle)).toMatch(/\barrived\b/i);
      expect(get(arrivalTitle)).toMatch(/\bBSC\b/);
    });

    it("says nothing of a migration whose payout of days before comes to light as all of the history is read", () => {
      const migration = (
        /** @type {string} */ stage,
        /** @type {number | null} */ paidAt = null,
      ) => ({
        amountLux: 5_000_000_000n,
        at: Date.now() - 6 * 86_400_000,
        hash: "mm",
        kind: "migration",
        paidAt,
        payout: paidAt ? "pp" : null,
        route: { chain: { name: "BSC" }, destination: "duskDs", origin: "bsc" },
        stage,
      });

      stores.transfers.set([migration("sent")]);
      stores.transfers.set([migration("paid", Date.now() - 5 * 86_400_000)]);

      expect(get(arrivalTitle)).toBe("");

      // One paid now is news: what arrived.
      stores.transfers.set([{ ...migration("sent"), hash: "nn" }]);
      stores.transfers.set([{ ...migration("paid", Date.now()), hash: "nn" }]);

      expect(get(arrivalTitle)).toMatch(/(?:^|\s)5 DUSK\b/);
      expect(get(arrivalTitle)).toMatch(/\barrived\b/i);
    });

    it("says a transfer that didn't go through, and a deposit and a withdrawal at each step that asks something", () => {
      stores.transfers.set([service("sent")]);
      stores.transfers.set([{ ...service("failed"), failure: "No" }]);

      // That it didn't go through, never that anything arrived.
      expect(get(arrivalTitle)).toMatch(/didn't go through/i);
      expect(get(arrivalTitle)).not.toMatch(/\barrived\b/i);

      const deposit = {
        amountLux: "250000000",
        stage: "l1_pending",
        transactionHash: "dd",
      };

      stores.deposits.set([deposit]);
      stores.deposits.set([{ ...deposit, stage: "completed" }]);

      expect(get(arrivalTitle)).toMatch(/(?:^|\s)0\.25 DUSK\b/);
      expect(get(arrivalTitle)).toMatch(/\barrived\b/i);
      expect(get(arrivalTitle)).toMatch(/\bDuskEVM\b/);

      const withdrawal = {
        amountWei: "1000000000000000000",
        stage: "waiting_for_output",
        transactionHash: "ee",
      };

      stores.withdrawals.set([withdrawal]);
      stores.withdrawals.set([{ ...withdrawal, stage: "ready_to_prove" }]);

      // The step it asks for: to prove it, then to claim it.
      expect(get(arrivalTitle)).toMatch(/\bprove\b/i);
      expect(get(arrivalTitle)).not.toMatch(/\bclaim\b/i);

      stores.withdrawals.set([{ ...withdrawal, stage: "ready_to_finalize" }]);

      expect(get(arrivalTitle)).toMatch(/\bclaim\b/i);
      expect(get(arrivalTitle)).not.toMatch(/\bprove\b/i);

      stores.withdrawals.set([{ ...withdrawal, stage: "finalized" }]);

      // Arrived on Dusk, not DuskEVM.
      expect(get(arrivalTitle)).toMatch(/(?:^|\s)1 DUSK\b/);
      expect(get(arrivalTitle)).toMatch(/\barrived\b/i);
      expect(get(arrivalTitle)).toMatch(/\bDusk\b/);
    });

    it("says a transfer's end as balances show when it's said, and only once: hiding or showing them after tells nothing again", () => {
      const deposit = {
        amountLux: "250000000",
        stage: "l1_pending",
        transactionHash: "dd",
      };

      try {
        stores.deposits.set([deposit]);
        stores.deposits.set([{ ...deposit, stage: "completed" }]);

        expect(get(arrivalTitle)).toBe("0.25 DUSK arrived on DuskEVM");

        // Hidden since: the title says it as they show now.
        settingsStore.update((store) => ({ ...store, hideBalances: true }));

        expect(get(arrivalTitle)).toBe("It arrived on DuskEVM");

        // The lists read again, with balances hidden, then shown: nothing
        // ended anew, so nothing is told.
        forgetArrivalTitle();
        stores.deposits.set([{ ...deposit, stage: "completed" }]);
        stores.transfers.set([service("sent")]);
        stores.transfers.set([service("arrived")]);

        expect(get(arrivalTitle)).toBe("It arrived on BSC");

        forgetArrivalTitle();
        settingsStore.update((store) => ({ ...store, hideBalances: false }));
        stores.deposits.set([{ ...deposit, stage: "completed" }]);
        stores.transfers.set([service("arrived")]);

        expect(get(arrivalTitle)).toBe("");
      } finally {
        settingsStore.reset();
      }
    });

    it("opens the transfer's activity from its notification", async () => {
      const { Stand } = browser();

      await chooseArrivalNotice();
      stores.transfers.set([service("sent")]);
      stores.transfers.set([service("arrived")]);
      await vi.waitFor(() => expect(Stand.last).not.toBeNull());
      Stand.last.onclick();

      expect(mocks.goto).toHaveBeenCalledWith(
        "/dashboard/bridge/transactions?tx=aa",
      );
    });

    it("takes up what's under way on DuskEVM again, from whichever page the wallet opens on, once they asked: no bridge screen needed", async () => {
      const { Stand } = browser();

      setNodeNetwork(networks.testnet);
      stop();
      mocks.resumeRecentDeposits.mockClear();
      mocks.resumeUnsettledWithdrawals.mockClear();
      stop = followArrivals();

      expect(mocks.resumeRecentDeposits).not.toHaveBeenCalled();
      expect(mocks.resumeUnsettledWithdrawals).not.toHaveBeenCalled();

      await chooseArrivalNotice();

      expect(mocks.resumeRecentDeposits).toHaveBeenCalledOnce();
      expect(mocks.resumeUnsettledWithdrawals).toHaveBeenCalledOnce();

      // Chosen before: as the wallet unlocks on another page, or reloads.
      stop();
      stop = followArrivals();

      expect(mocks.resumeRecentDeposits).toHaveBeenCalledTimes(2);
      expect(mocks.resumeUnsettledWithdrawals).toHaveBeenCalledTimes(2);

      // And for a network without DuskEVM, nothing.
      setNodeNetwork(null);
      stop();
      stop = followArrivals();

      expect(mocks.resumeRecentDeposits).toHaveBeenCalledTimes(2);
      expect(Stand.permission).toBe("granted");
    });

    it("tells of a send whose Sent screen was left before a block took it, from wherever the wallet is, once they asked, and of none once it's locked", async () => {
      const { shown } = browser();
      const hash = "8d".repeat(32);
      const sent = { hash, tellArrival: true, what: "0.02 DUSK to Lucas" };
      const [account, to] = Object.keys(fixture.accounts);

      // History shows it on its way.
      fakeArchive({ finalized: 4_658_000 });

      const history = activityFor({
        account,
        namesNetwork: "testnet",
        nodeUrl: fixture.nodeUrl,
        profileIndex: 0,
      });

      await history.start();
      await history.recordSent({
        amount: "20000000",
        direction: "out",
        hash,
        kind: "transfer",
        privacy: "public",
        to,
      });
      await chooseArrivalNotice();

      // Left for Home before a block took it.
      render(TransactionStatus, sent).unmount();
      sends.followTransaction.mock.lastCall?.[1].onBlock({
        blockHeight: 4_820_416n,
        error: null,
        fee: 1_854_795n,
        timestamp: 1,
      });

      await vi.waitFor(() =>
        expect(shown).toMatchObject([
          {
            options: { tag: `send:${hash}` },
            title: expect.stringMatching(/(?:^|\s)0\.02 DUSK to Lucas$/),
          },
        ]),
      );
      // That it arrived.
      expect(shown[0].title).toMatch(/\barrived\b/i);
      // History says so too.
      await vi.waitFor(() =>
        expect(
          get(activityState).rows.find((row) => row.hash === hash),
        ).toMatchObject({ blockHeight: 4_820_416, status: "executed" }),
      );
      stopActivity();

      // Locked: a screen left is followed no further.
      stop();
      sends.followTransaction.mockClear();
      render(TransactionStatus, sent).unmount();

      expect(sends.followTransaction).toHaveBeenCalledOnce();
      stop = followArrivals();
    });

    it("tells of a send as balances show once it arrives: its amount hidden once they're hidden, though they showed as it was sent", async () => {
      const { shown } = browser();
      const hash = "8e".repeat(32);
      /** @param {boolean} hidden */
      const whatAs = (hidden) => `${hidden ? "••••" : "0.02"} DUSK to Lucas`;

      await chooseArrivalNotice();

      // Sent while balances showed; its Sent screen left before a block
      // took it; balances hidden since.
      render(TransactionStatus, {
        hash,
        tellArrival: true,
        what: whatAs(false),
        whatAs,
      }).unmount();
      settingsStore.update((store) => ({ ...store, hideBalances: true }));

      try {
        sends.followTransaction.mock.lastCall?.[1].onBlock({
          blockHeight: 4_820_416n,
          error: null,
          fee: 1_854_795n,
          timestamp: 1,
        });

        await vi.waitFor(() =>
          expect(shown).toMatchObject([{ options: { tag: `send:${hash}` } }]),
        );
        // Neither the notification nor the tab's title says the amount.
        expect(shown[0].title).toMatch(/\bDUSK to Lucas$/);
        expect(shown[0].title).not.toMatch(/\d/);
        expect(get(arrivalTitle)).not.toMatch(/\d/);
      } finally {
        settingsStore.update((store) => ({ ...store, hideBalances: false }));
      }
    });

    it("decides what a notification of a send says as it shows, once the service worker it waits for is ready: hidden, if balances were hidden meanwhile", async () => {
      // A page whose service worker isn't registered yet, as on a phone.
      vi.resetModules();

      const fresh = {
        notice: await import("../arrivalNotice"),
        send: await import("../sendArrival"),
        settings: (await import("#lib/stores/settingsStore.js")).default,
      };
      /** @type {PromiseWithResolvers<any>} */
      const ready = Promise.withResolvers();
      /** @type {string[]} */
      const shown = [];

      class Registration {
        /** @param {string} title */
        async showNotification(title) {
          shown.push(title);
        }
      }

      browser();
      onPhone();
      vi.stubGlobal("ServiceWorkerRegistration", Registration);
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: {
          addEventListener() {},
          ready: ready.promise,
          register: async () => new Registration(),
          removeEventListener() {},
        },
      });

      try {
        await fresh.notice.chooseArrivalNotice();

        // It arrives while balances show; they're hidden before the worker
        // is ready.
        fresh.send.tellSendEnd({
          failed: false,
          hash: "8f".repeat(32),
          stillOpen: () => {},
          what: (hidden) => `${hidden ? "••••" : "0.02"} DUSK to Lucas`,
        });
        fresh.settings.update((store) => ({ ...store, hideBalances: true }));
        ready.resolve(new Registration());

        await vi.waitFor(() => expect(shown).toHaveLength(1));

        expect(shown[0]).toMatch(/\bDUSK to Lucas$/);
        expect(shown[0]).not.toMatch(/\d/);
        expect(get(fresh.notice.arrivalTitle)).not.toMatch(/\d/);
      } finally {
        fresh.settings.update((store) => ({ ...store, hideBalances: false }));
        fresh.notice.stopArrivalNotice();
      }
    });

    it("notifies of nothing once they turned it off while the service worker it waits for got ready", async () => {
      // A page whose service worker isn't registered yet, as on a phone.
      vi.resetModules();

      const notice = await import("../arrivalNotice");
      /** @type {PromiseWithResolvers<any>} */
      const ready = Promise.withResolvers();
      /** @type {string[]} */
      const shown = [];

      class Registration {
        /** @param {string} title */
        async showNotification(title) {
          shown.push(title);
        }
      }

      browser();
      onPhone();
      vi.stubGlobal("ServiceWorkerRegistration", Registration);
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: {
          addEventListener() {},
          ready: ready.promise,
          register: async () => new Registration(),
          removeEventListener() {},
        },
      });

      await notice.chooseArrivalNotice();

      // A deposit ends while they're away; back, they turn it off before
      // the worker is ready.
      notice.transferEnded({ id: "deposit-1", title: "1 DUSK arrived" });
      lookingAtPage(true);
      notice.stopArrivalNotice();
      ready.resolve(new Registration());
      await ready.promise;
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(get(notice.arrivalNoticeState)).toBe("offer");
      expect(shown).toStrictEqual([]);
    });

    it("notifies of nothing once another tab turned it off while this one's service worker got ready", async () => {
      vi.resetModules();

      const notice = await import("../arrivalNotice");
      /** @type {PromiseWithResolvers<any>} */
      const ready = Promise.withResolvers();
      /** @type {string[]} */
      const shown = [];

      class Registration {
        /** @param {string} title */
        async showNotification(title) {
          shown.push(title);
        }
      }

      browser();
      onPhone();
      vi.stubGlobal("ServiceWorkerRegistration", Registration);
      Object.defineProperty(navigator, "serviceWorker", {
        configurable: true,
        value: {
          addEventListener() {},
          ready: ready.promise,
          register: async () => new Registration(),
          removeEventListener() {},
        },
      });

      // A page that shows the state, as a transfer's screen does.
      const following = notice.arrivalNoticeState.subscribe(() => {});

      try {
        await notice.chooseArrivalNotice();
        notice.transferEnded({ id: "deposit-2", title: "1 DUSK arrived" });
        // Turn off pressed in another tab before this one's worker is ready.
        localStorage.removeItem(
          `${CONFIG.LOCAL_STORAGE_APP_KEY}-arrival-notice`,
        );
        ready.resolve(new Registration());
        await ready.promise;
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(shown).toStrictEqual([]);
      } finally {
        following();
      }
    });

    it("says nothing of a send under another wallet: its Sent screen left as that one opens", async () => {
      const opened = writable({ ...get(walletStore), walletKey: "wallet-a" });
      let session = 1;

      browser();
      await chooseArrivalNotice();
      // A session per wallet opened, as the store keeps them.
      vi.spyOn(walletStore, "subscribe").mockImplementation(opened.subscribe);
      vi.spyOn(walletStore, "whileOpen").mockImplementation(() => {
        const at = session;

        return /** @type {any} */ (
          (/** @type {unknown} */ value) => {
            if (at !== session) {
              throw new Error("Another wallet opened");
            }

            return value;
          }
        );
      });
      stop();
      stop = followArrivals();

      const screen = render(TransactionStatus, {
        hash: "8e".repeat(32),
        tellArrival: true,
        what: "0.02 DUSK to Lucas",
      });

      // Another wallet opens: its session first, then what the store says,
      // and the screen goes after.
      session += 1;
      opened.update((store) => ({ ...store, walletKey: "wallet-b" }));
      sends.followTransaction.mockClear();
      screen.unmount();
      // Were it followed on, a block taking it would say it now.
      sends.followTransaction.mock.lastCall?.[1].onBlock({
        blockHeight: 4_820_416n,
        error: null,
        fee: 1_854_795n,
        timestamp: 1,
      });

      expect(sends.followTransaction).not.toHaveBeenCalled();
      expect(get(arrivalTitle)).toBe("");
    });

    it("follows what's under way from wherever the wallet is only once they asked, and says nothing of it once locked", async () => {
      mocks.followRouteTransfers.mockClear();
      stop();
      stop = followArrivals();

      expect(mocks.followRouteTransfers).not.toHaveBeenCalled();

      await chooseArrivalNotice();

      expect(mocks.followRouteTransfers).toHaveBeenCalledExactlyOnceWith({
        recentOnly: true,
      });

      stores.transfers.set([service("sent")]);
      stores.transfers.set([service("arrived")]);

      expect(get(arrivalTitle)).toMatch(/(?:^|\s)2 DUSK\b/);
      expect(get(arrivalTitle)).toMatch(/\barrived\b/i);

      stop();

      expect(get(arrivalTitle)).toBe("");

      stop = followArrivals();
    });
  });
});

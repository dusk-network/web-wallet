<script>
  import { onDestroy } from "svelte";
  import { toStore } from "svelte/store";
  import { pushState } from "$app/navigation";
  import { page } from "$app/state";
  import { mdiChevronDown } from "@mdi/js";
  import { Button, Icon } from "@duskit/components";
  import { SyncBar } from "#lib/components/index.js";
  import { handlePageClick } from "#lib/dusk/ui-helpers/handlePageClick.js";
  import { lastReadText } from "#lib/activity/present.js";
  import {
    networkStore,
    settingsStore,
    walletStore,
  } from "#lib/stores/index.js";
  import { setNetworkReach } from "#lib/stores/networkReach.js";

  import { networkLabel } from "./navigation";

  let open = false;

  /** Whether the browser says it's offline: said at once, before a sync fails. */
  let isOffline =
    typeof navigator !== "undefined" && navigator.onLine === false;

  /**
   * How long a sync waits with nothing back from the network before it's
   * said not to be reached: a node can stop answering without an error.
   */
  const STALL_MS = 30_000;

  /** Whether the sync under way got nothing back for that long. */
  let isStalled = false;

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let stallTimer;

  /**
   * What the sync showed as the wait last started: null for nothing yet, and
   * once Try again starts a sync, which waits afresh.
   *
   * @type {unknown[] | null}
   */
  let watched = null;

  /**
   * Starts the wait again whenever the sync moves, and ends it with the sync:
   * not as the rest of the wallet changes, as its balances are said to be
   * out of date while it doesn't answer.
   *
   * @param {boolean} isInProgress
   * @param {...unknown} moved What changes as it gets something back
   */
  function watchStall(isInProgress, ...moved) {
    const shown = [isInProgress, ...moved];

    if (watched?.every((value, at) => Object.is(value, shown[at]))) {
      return;
    }

    watched = shown;
    clearTimeout(stallTimer);
    isStalled = false;

    if (isInProgress) {
      stallTimer = setTimeout(() => {
        isStalled = true;
        isRetrying = false;
      }, STALL_MS);
    }
  }

  /**
   * How often the node is asked how far its chain got, while the page shows
   * and the browser is online: between syncs, which can be minutes apart,
   * nothing else would find it silent. With ANSWER_WITHIN, a network that
   * goes silent is found so within about 10 seconds.
   */
  const ASK_EVERY = 4_000;

  /**
   * Whether the node answered nothing for STALL_MS, sync or not, or left an
   * ask unanswered for as long as an ask gets: what shows may be out of
   * date from then on, as Home says.
   */
  let isSilent = false;

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let silenceTimer;

  /** @type {ReturnType<typeof setInterval> | undefined} */
  let askTimer;

  /**
   * How long an ask gets before it's stopped, and the network found silent:
   * an ask still open when the next is due is the only one.
   */
  const ANSWER_WITHIN = 6_000;

  /**
   * The ask under way: one at a time, as a node that holds them open would
   * otherwise use up the browser's connections to it.
   *
   * @type {AbortController | null}
   */
  let asking = null;

  /** The node answered: the wait starts again. */
  function heard() {
    clearTimeout(silenceTimer);
    isSilent = false;
    silenceTimer = setTimeout(() => {
      isSilent = true;
      isRetrying = false;
    }, STALL_MS);
  }

  function ask() {
    if (asking) {
      return;
    }

    const controller = new AbortController();

    // Over, answered or not: what it asked stops, and the next can start.
    const end = () => {
      clearTimeout(deadline);
      controller.abort();

      if (asking === controller) {
        asking = null;
      }
    };
    // Unanswered in time: silent, at once, until it answers again.
    const deadline = setTimeout(() => {
      if (asking === controller) {
        isSilent = true;
        isRetrying = false;
      }

      end();
    }, ANSWER_WITHIN);

    asking = controller;
    networkStore
      .getCurrentBlockHeight(controller.signal)
      .then(
        () => {
          // An answer that comes once it stopped asking starts nothing.
          if (!controller.signal.aborted) {
            heard();
          }
        },
        () => {},
      )
      .finally(end);
  }

  /**
   * Asks the node every ASK_EVERY, and starts waiting from now, or stops.
   *
   * @param {boolean} isAsking
   */
  function watchNode(isAsking) {
    clearInterval(askTimer);
    clearTimeout(silenceTimer);
    asking?.abort();
    asking = null;
    isSilent = false;

    if (isAsking) {
      askTimer = setInterval(ask, ASK_EVERY);
      heard();
      ask();
    }
  }

  /** Whether the page shows. */
  let isShown =
    typeof document !== "undefined" && document.visibilityState !== "hidden";

  onDestroy(() => {
    clearTimeout(stallTimer);
    watchNode(false);
    setNetworkReach("answering");
  });

  /**
   * Whether a sync failed as the network couldn't be reached, as the browser
   * says it: "Failed to fetch", "Load failed" or a NetworkError.
   *
   * @param {Error | null} error
   */
  const isUnreachable = (error) =>
    /failed to fetch|fetch failed|load failed|networkerror/i.test(
      error?.message ?? "",
    );

  $: ({ networkName } = $networkStore);
  $: ({ syncStatus } = $walletStore);
  // When the balances shown were last read whole, said with what may be
  // out of date.
  $: lastRead = lastReadText(
    $walletStore.balanceReadAt,
    $settingsStore.language,
  );
  $: watchStall(
    syncStatus.isInProgress,
    syncStatus.progress,
    syncStatus.from,
    syncStatus.last,
  );
  $: watchNode(isShown && !isOffline);
  $: label = networkLabel(networkName);
  $: state = isOffline
    ? "offline"
    : isStalled || isSilent || isUnreachable(syncStatus.error)
      ? "unreachable"
      : syncStatus.error
        ? "error"
        : syncStatus.isInProgress
          ? "syncing"
          : "synced";
  // Said where something waits on the network too, as a send does.
  $: setNetworkReach(
    state === "offline"
      ? "offline"
      : state === "unreachable"
        ? "silent"
        : "answering",
  );
  $: stateText =
    state === "offline"
      ? "Offline"
      : state === "unreachable"
        ? "Can't reach the network"
        : state === "error"
          ? "Sync failed"
          : state === "syncing"
            ? `Syncing${syncStatus.progress ? ` ${Math.round(syncStatus.progress * 100)}%` : ""}`
            : "In sync";
  // Said on the pill too, not by its dot alone: Offline only as the browser
  // says it is, as a phone with bars isn't.
  $: problem =
    state === "offline"
      ? "Offline"
      : state === "unreachable"
        ? "Can't reach"
        : state === "error"
          ? "Sync failed"
          : "";

  /**
   * Whether Try again is at it: until what it started ends, or the network
   * is found silent again, which it says as before.
   */
  let isRetrying = false;

  function retry() {
    // A sync that stalled, or runs while the node is silent, would be joined
    // by another asked for: it stops, and a new one takes its place.
    if (isStalled || (isSilent && syncStatus.isInProgress)) {
      walletStore.abortSync();
    }

    isRetrying = true;
    // The sync it starts waits afresh, though it shows what the last did.
    watched = null;

    // The balances and the stake shown are read again once it's done.
    walletStore.refreshBalance().finally(() => {
      isRetrying = false;
    });

    // A node that answers again is said to at once.
    ask();
  }

  /**
   * Opens the panel, as a step of its own in the browser's history, as the
   * profile menu does: phone Back closes it, and leaves the page as it was.
   */
  function openPanel() {
    open = true;

    // After Forward the history is at the panel's step already.
    if (!page?.state?.networkPanel) {
      pushState("", { ...page?.state, networkPanel: true });
    }
  }

  /** The pill's button, which a close by key gives the focus back to. */
  /** @type {HTMLButtonElement} */
  let pillButton;

  /**
   * Escape closes the panel, wherever in it the focus is, as on Try again.
   *
   * @param {KeyboardEvent} event
   */
  function closeByKey(event) {
    if (open && event.key === "Escape") {
      closePanel();
      pillButton?.focus();
    }
  }

  /** Closes the panel, and its step in the history goes. */
  function closePanel() {
    const wasOpen = open;

    open = false;

    if (wasOpen && page?.state?.networkPanel) {
      history.back();
    }
  }

  /** Whether the history was at the panel's step. */
  let wasAtPanel = false;

  /**
   * Back closes the panel, and nothing else.
   *
   * @param {boolean} isAtPanel
   */
  function followHistory(isAtPanel) {
    if (wasAtPanel && !isAtPanel) {
      open = false;
    }

    wasAtPanel = isAtPanel;
  }

  /** The page the panel opened on. */
  let shownHref = "";

  /**
   * Any navigation closes the panel: it would stay over the next page.
   *
   * @param {string} href
   */
  function followPage(href) {
    if (href !== shownHref) {
      shownHref = href;
      open = false;
    }
  }

  const pageUrl = toStore(() => page?.url);
  const pageState = toStore(() => page?.state);

  $: followPage(String($pageUrl ?? ""));
  $: followHistory(Boolean($pageState?.networkPanel));
</script>

<svelte:window
  on:keydown={closeByKey}
  on:offline={() => {
    isOffline = true;
  }}
  on:online={() => {
    isOffline = false;
  }}
/>

<svelte:document
  on:visibilitychange={() => {
    isShown = document.visibilityState !== "hidden";
  }}
/>

<div
  class="network-pill"
  use:handlePageClick={{
    callback: closePanel,
    enabled: open,
    swallow: true,
  }}
>
  <button
    aria-expanded={open}
    aria-haspopup="dialog"
    aria-label={`Network: ${label}, ${stateText.toLowerCase()}`}
    bind:this={pillButton}
    class="network-pill__button"
    class:network-pill__button--problem={problem}
    on:click={() => {
      if (open) {
        closePanel();
      } else {
        openPanel();
      }
    }}
    type="button"
  >
    <span
      aria-hidden="true"
      class="network-pill__dot network-pill__dot--{state}"
    ></span>
    <span class="network-pill__name">{label}</span>
    {#if problem}
      <span aria-hidden="true" class="network-pill__problem">
        {#if problem === stateText}
          {problem}
        {:else}
          <span class="network-pill__word">{problem}</span>
          <span class="network-pill__reason">{stateText}</span>
        {/if}
      </span>
    {/if}
    <Icon className="network-pill__chevron" path={mdiChevronDown} />
  </button>
  {#if open}
    <div aria-label="Network" class="network-pill__popover" role="dialog">
      <p class="network-pill__title">Dusk {label}</p>
      <p class="network-pill__state network-pill__state--{state}">
        {stateText}
      </p>
      {#if state === "syncing" && syncStatus.progress}
        <SyncBar
          from={syncStatus.from}
          last={syncStatus.last}
          progress={syncStatus.progress}
        />
      {/if}
      {#if state === "offline"}
        <p class="network-pill__error">
          Balance may be out of date until you're back online. {lastRead}
        </p>
      {:else if state === "unreachable"}
        <p class="network-pill__error">
          Balance may be out of date. {lastRead}
        </p>
        <Button
          disabled={isRetrying}
          on:click={retry}
          size="small"
          text={isRetrying ? "Trying again…" : "Try again"}
        />
      {:else if state === "error"}
        <p class="network-pill__error">{syncStatus.error?.message}</p>
        <p class="network-pill__error">
          Balance may be out of date. {lastRead}
        </p>
        <Button
          disabled={isRetrying}
          on:click={retry}
          size="small"
          text={isRetrying ? "Trying again…" : "Try again"}
        />
      {/if}
    </div>
  {/if}
</div>

<style lang="postcss">
  .network-pill {
    position: relative;
  }

  .network-pill__button {
    all: unset;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    height: 2.375rem;
    min-width: 44px;
    padding: 0 0.75rem;
    border-radius: 999px;
    background: var(--calm-s1);
    color: var(--calm-text);
    font-size: 0.875rem;
    cursor: pointer;
    white-space: nowrap;

    &:focus-visible {
      outline: 2px solid var(--calm-focus);
      outline-offset: 2px;
    }

    & :global(.network-pill__chevron) {
      width: 0.875rem;
      height: 0.875rem;
      color: var(--calm-muted);
    }
  }

  .network-pill__dot {
    width: 0.4375rem;
    height: 0.4375rem;
    border-radius: 50%;
    background: var(--calm-online);
    flex: 0 0 auto;

    &--syncing {
      background: var(--calm-pending);
      animation: network-pill-pulse 1.6s ease-in-out infinite;
    }

    &--error,
    &--offline,
    &--unreachable {
      background: var(--calm-danger);
    }
  }

  .network-pill__problem {
    color: var(--calm-danger);
  }

  /*
   * Why, from 1024 px, where the bar has room for it beside the profile's
   * pill; below, the word, and the panel says why.
   */
  .network-pill__word {
    display: none;
  }

  @media (max-width: 63.99rem) {
    .network-pill__word {
      display: inline;
    }

    .network-pill__reason {
      display: none;
    }
  }

  /*
   * With the tabs beside it, a problem leaves the profile's pill no room:
   * the dot and the word say it, the panel the network's name, as its
   * button's label does.
   */
  @media (min-width: 48rem) and (max-width: 63.99rem) {
    .network-pill__button--problem .network-pill__name,
    .network-pill__button--problem :global(.network-pill__chevron) {
      display: none;
    }
  }

  /*
   * Phones: no chevron, as the profile's pill; below 420 px the dot alone,
   * where the profile's pill needs the room, with the network's name still
   * there for screen readers.
   */
  @media (max-width: 47.99rem) {
    .network-pill__button {
      gap: 0.375rem;
      padding: 0 0.625rem;
    }

    .network-pill__button :global(.network-pill__chevron) {
      display: none;
    }
  }

  /* A thumb's. What the style sheets ask for can't reach past the reset above. */
  @media (max-width: 47.99rem), (pointer: coarse) {
    .network-pill__button {
      height: 44px;
    }
  }

  @media (max-width: 26.24rem) {
    .network-pill__button {
      justify-content: center;
      width: 44px;
      padding: 0;
    }

    /* A problem is said in a word, beside the dot. */
    .network-pill__button--problem {
      width: auto;
      padding: 0 0.625rem;
    }

    .network-pill__name {
      position: absolute;
      width: 1px;
      height: 1px;
      margin: -1px;
      overflow: hidden;
      clip: rect(0, 0, 0, 0);
      white-space: nowrap;
    }
  }

  @keyframes network-pill-pulse {
    50% {
      opacity: 0.35;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .network-pill__dot--syncing {
      animation: none;
    }
  }

  .network-pill__popover {
    position: absolute;
    top: calc(100% + 0.5rem);
    right: 0;
    z-index: 20;
    width: min(18rem, calc(100vw - 2rem));
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 1rem;
    border-radius: 1rem;
    background: var(--calm-s1);
    border: 1px solid var(--calm-line2);
    box-shadow: 0 18px 48px rgb(0 0 0 / 0.28);
    font-size: 0.875rem;
  }

  /*
   * Phones: against the window, under the top bar. The pill sits too far
   * right for the popover to open under it.
   */
  @media (max-width: 47.99rem) {
    .network-pill__popover {
      position: fixed;
      top: calc(var(--header-height, 3.75rem) + 0.5rem);
      right: 1rem;
    }
  }

  .network-pill__title {
    font-weight: 500;
  }

  .network-pill__state {
    color: var(--calm-muted);

    &--error,
    &--offline,
    &--unreachable {
      color: var(--calm-danger);
    }
  }

  .network-pill__error {
    color: var(--calm-muted);
    overflow-wrap: anywhere;
  }
</style>

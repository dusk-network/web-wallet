<script>
  import { toStore } from "svelte/store";
  import { pushState } from "$app/navigation";
  import { page } from "$app/state";
  import { isHistoryEnabled } from "#lib/activity/index.js";
  import { contractDescriptors } from "#lib/contracts/index.js";
  import { pageHasTitle } from "#lib/navigation/index.js";
  import { networkStore, walletStore } from "#lib/stores/index.js";

  import CommandBar from "./CommandBar.svelte";
  import TabBar from "./TabBar.svelte";
  import TestnetStrip from "./TestnetStrip.svelte";
  import TopBar from "./TopBar.svelte";
  import keyboardInset, { TYPING_FIELDS } from "./keyboardInset";
  import {
    appPath,
    isTestNetwork,
    pageName,
    shellTabs,
    tabOf,
  } from "./navigation";

  /** @param {string} id */
  const isEnabled = (id) =>
    contractDescriptors.some((c) => c.id === id && c.enabled === true);

  const tabs = shellTabs({
    history: isHistoryEnabled(),
    stake: isEnabled("stake"),
  });

  /** The pages and actions the search knows. */
  const pages = [
    ...tabs.map(({ href, label }) => ({ href, label })),
    ...[
      { href: "/dashboard/send", id: "send", keywords: "pay", label: "Send" },
      {
        href: "/dashboard/receive",
        id: "receive",
        keywords: "address qr",
        label: "Receive",
      },
      {
        href: "/dashboard/allocate",
        id: "allocate",
        keywords: "allocate unshield",
        label: "Shield",
      },
      {
        href: "/dashboard/bridge",
        id: "bridge",
        keywords: "duskevm migrate erc20 bep20 bsc ethereum",
        label: "Bridge",
      },
    ]
      .filter(({ id }) => isEnabled(id))
      .map(({ href, keywords, label }) => ({ href, keywords, label })),
    { href: "/settings", keywords: "gas lock password", label: "Settings" },
  ];

  let searchOpen = false;
  let typing = false;

  /** Opens the search, as a step of its own in the browser's history. */
  function openSearch() {
    if (!searchOpen) {
      searchOpen = true;
      pushState("", { ...page.state, search: true });
    }
  }

  /** Closes the search, and its step in the history goes. */
  function closeSearch() {
    searchOpen = false;

    if (page.state?.search) {
      history.back();
    }
  }

  /** Whether the history was at the search's step. */
  let wasAtSearch = false;

  /**
   * Back closes the search, and nothing else.
   *
   * @param {boolean} isAtSearch
   */
  function followSearch(isAtSearch) {
    if (wasAtSearch && !isAtSearch) {
      searchOpen = false;
    }

    wasAtSearch = isAtSearch;
  }

  /**
   * Whether an event's target is a field one types in, also inside another
   * component's shadow root, as the EVM wallets' dialog.
   *
   * @param {Event} event
   */
  const isInField = (event) =>
    Boolean(
      /** @type {HTMLElement | undefined} */ (
        event.composedPath()[0]
      )?.matches?.(TYPING_FIELDS),
    );

  /**
   * Ctrl K, or "/" unless one is typing in a field, opens the search.
   *
   * @param {KeyboardEvent} event
   */
  function handleShortcut(event) {
    const isSlash =
      event.key === "/" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !isInField(event);

    if (
      isSlash ||
      ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k")
    ) {
      event.preventDefault();
      openSearch();
    }
  }

  /** @param {FocusEvent} event */
  function handleFocusIn(event) {
    typing = isInField(event);
  }

  const pageUrl = toStore(() => page.url);
  const pageState = toStore(() => page.state);

  $: url = $pageUrl;
  $: followSearch(Boolean($pageState?.search));
  $: activeTab = tabOf(tabs, url.pathname);

  // A flow on a tab's page, as staking's, keeps the tab marked but has the
  // phone's bottom for its own buttons.
  $: isFlow = activeTab === null || url.searchParams.has("flow");
  $: settingsOpen = appPath(url.pathname) === "/settings";

  // The current profile's history, kept in step with it.
  $: if ($walletStore.currentProfile) {
    walletStore.startHistory();
  }

  $: ({ networkName } = $networkStore);
  $: name = pageName(url.pathname) || "Dusk Wallet";
</script>

<svelte:window on:keydown={handleShortcut} />

<div
  class="shell"
  class:shell--flow={isFlow}
  class:shell--test={isTestNetwork(networkName)}
  class:shell--typing={typing}
  on:focusin={handleFocusIn}
  on:focusout={() => {
    typing = false;
  }}
  use:keyboardInset
>
  <a class="shell__skip" href="#shell-main">Skip to content</a>
  <div class="shell__header">
    <TestnetStrip />
    <TopBar {activeTab} on:search={openSearch} {settingsOpen} {tabs} />
  </div>
  <!-- The page's name is its one heading: its own title where it shows
    one, or else this one, for screen readers. -->
  <main class="shell__main" id="shell-main" tabindex="-1">
    {#if !$pageHasTitle}
      <h1 class="sr-only">{name}</h1>
    {/if}
    <slot />
  </main>
  <TabBar {activeTab} {tabs} />
  {#if searchOpen}
    <CommandBar
      on:close={closeSearch}
      on:leave={() => {
        searchOpen = false;
      }}
      {pages}
    />
  {/if}
</div>

<style lang="postcss">
  .shell {
    --top-bar-height: 3.75rem;
    --tab-bar-height: 4.5rem;

    /* What sticks to the top: the top bar, and on a test network its strip. */
    --strip-height: 0px;
    --header-height: calc(var(--top-bar-height) + var(--strip-height));

    min-height: 100vh;
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    background: var(--calm-s0);
    color: var(--calm-text);
  }

  .shell--test {
    --strip-height: 2.1875rem;
  }

  /* A phone held sideways has little height to give the top of the page. */
  @media (max-height: 30rem) and (orientation: landscape) {
    .shell {
      --top-bar-height: 3rem;
    }

    .shell--test {
      --strip-height: 1.5rem;
    }
  }

  .shell__header {
    position: sticky;
    top: 0;
    z-index: 12;
  }

  .shell__skip {
    position: absolute;
    left: 1rem;
    top: -4rem;
    z-index: 40;
    padding: 0.75rem 1rem;
    border-radius: 999px;
    background: var(--calm-pill);
    color: var(--calm-on-pill);

    &:focus {
      top: 0.5rem;
    }
  }

  .shell__main {
    flex: 1;
    display: flex;
    flex-direction: column;
    width: 100%;
    outline: none;
  }

  /* The tab bar: phones only, not in flows, not while typing. */
  .shell :global(.tab-bar) {
    display: none;
  }

  @media (max-width: 47.99rem) {
    .shell:not(.shell--flow):not(.shell--typing) :global(.tab-bar) {
      display: grid;
    }

    .shell:not(.shell--flow) .shell__main {
      padding-bottom: calc(var(--tab-bar-height) + env(safe-area-inset-bottom));
    }
  }
</style>

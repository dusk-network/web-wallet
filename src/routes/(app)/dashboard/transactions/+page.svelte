<script>
  import { onDestroy } from "svelte";
  import { toStore } from "svelte/store";
  import { page } from "$app/state";
  import {
    activityState,
    isHistoryEnabled,
    keptActivity,
  } from "#lib/activity/index.js";
  import { HistoryView } from "#lib/containers/History/index.js";
  import { appPath } from "#lib/containers/Shell/index.js";
  import { sheetStep } from "#lib/navigation/index.js";
  import {
    networkStore,
    settingsStore,
    walletStore,
  } from "#lib/stores/index.js";
  import { profileLabel, profileOutsideName } from "#lib/wallet/index.js";
  import { openProfileNames } from "#lib/wallets/index.js";

  /** History's filters, as its address can give them; "all" is each default. */
  const FILTERS = {
    kind: new Set(["all", "bridge", "received", "sent", "staking"]),
    privacy: new Set(["all", "public", "shielded"]),
    range: new Set(["all", "7", "30", "90"]),
  };

  /**
   * A filter from the address: the default for one that isn't there, or
   * isn't one.
   *
   * @param {{ searchParams: Pick<URLSearchParams, "get"> }} at
   * @param {keyof typeof FILTERS} name
   */
  const filterOf = (at, name) => {
    const value = at.searchParams.get(name) ?? "all";

    return FILTERS[name].has(value) ? value : "all";
  };

  /**
   * The kind of rows shown, from the address.
   *
   * @param {{ searchParams: Pick<URLSearchParams, "get"> }} at
   * @returns {import("#lib/activity/present.js").ActivityKindFilter}
   */
  const kindOf = (at) =>
    /** @type {import("#lib/activity/present.js").ActivityKindFilter} */ (
      filterOf(at, "kind")
    );

  /**
   * Goes to History as `next` says: a step of its own in the browser's history
   * as details open, so that Back closes them.
   *
   * @param {URL} next
   */
  const go = (next) =>
    sheetStep(
      `${appPath(next.pathname)}${next.search}`,
      Number(url.searchParams.has("tx")),
      Number(next.searchParams.has("tx")),
    );

  /**
   * Opens a transaction's details, or closes them, in the address.
   *
   * @param {string | null} hash
   */
  function select(hash) {
    const next = new URL(url.href);

    if (hash) {
      next.searchParams.set("tx", hash);
      walletStore
        .startHistory()
        ?.loadDetail(hash)
        .catch(() => {});
    } else {
      next.searchParams.delete("tx");
    }

    go(next);
  }

  /**
   * Keeps the filters picked in the address, each default left out: a
   * refresh, Back or a link shows the history as it was.
   *
   * @param {Record<string, string>} picked
   */
  function filter(picked) {
    const next = new URL(url.href);

    for (const [name, value] of Object.entries(picked)) {
      if (value === "all" || value === "") {
        next.searchParams.delete(name);
      } else {
        next.searchParams.set(name, value);
      }
    }

    go(next);
  }

  const pageUrl = toStore(() => page.url);

  $: url = $pageUrl;
  $: ({ language } = $settingsStore);
  $: ({ networkName } = $networkStore);
  $: ({ currentProfile, profiles } = $walletStore);
  $: account = currentProfile
    ? {
        address: String(currentProfile.account),
        label: profileLabel(
          profiles,
          currentProfile,
          networkName,
          $openProfileNames,
        ),
        // The file's, as the extension names it.
        outsideName: profileOutsideName(
          profiles,
          currentProfile,
          networkName,
          $openProfileNames,
        ),
      }
    : null;
  /**
   * All the history this device keeps, while a search shows: it finds in all
   * of it, as the search does; and while the details of a transaction the
   * rows shown don't have open, as the search's results open one it found
   * beyond them, by its hash alone. Null otherwise.
   *
   * @type {ActivityRow[] | null}
   */
  let searched = null;

  let stopSearching = () => {};

  /**
   * Reads all the history kept, and again as it changes, while it's needed:
   * only then.
   *
   * @param {boolean} isNeeded
   */
  function searchKept(isNeeded) {
    stopSearching();
    stopSearching = () => {};
    searched = null;

    if (isNeeded) {
      stopSearching = keptActivity.subscribe((rows) => {
        searched = rows;
      });
    }
  }

  onDestroy(() => stopSearching());

  $: kind = kindOf(url);
  $: privacy = filterOf(url, "privacy");
  $: range = filterOf(url, "range");
  // A search's See all: what it finds.
  $: query = url.searchParams.get("q") ?? "";
  $: isSearching = query.trim() !== "";
  // The transaction whose details open, and whether the rows shown have it.
  $: selected = url.searchParams.get("tx");
  $: isBeyond =
    selected !== null &&
    !$activityState.rows.some((row) => row.hash === selected);
  $: searchKept(isSearching || isBeyond);
</script>

{#if isHistoryEnabled()}
  <HistoryView
    {account}
    {kind}
    locale={language}
    network={networkName}
    on:filter={(event) => filter(event.detail)}
    on:select={(event) => select(event.detail)}
    {privacy}
    onMore={() => walletStore.startHistory()?.showMore() ?? Promise.resolve()}
    {query}
    {range}
    {searched}
    {selected}
    shieldedAddress={currentProfile ? String(currentProfile.address) : ""}
    state={$activityState}
  />
{:else}
  <p class="history-off">Transaction history isn't available here yet.</p>
{/if}

<style>
  .history-off {
    padding: 2rem 1.5rem;
    color: var(--calm-muted);
  }
</style>

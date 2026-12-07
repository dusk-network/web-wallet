<script>
  import { createEventDispatcher, onDestroy, onMount, tick } from "svelte";
  import {
    mdiAlertOutline,
    mdiClose,
    mdiContentCopy,
    mdiMagnify,
  } from "@mdi/js";
  import { MemoText } from "#lib/components/index.js";
  import { Icon } from "@duskit/components";
  import { toast } from "#lib/dusk/components/Toast/store.js";
  import { announce } from "#lib/dusk/announce.js";
  import { COPIED_FOR } from "#lib/dusk/motion/index.js";
  import { keptActivity } from "#lib/activity/index.js";
  import { fetchTxDetails } from "@dusk-network/app-core/history";
  import { archiveAt } from "#lib/activity/activityHistory.js";
  import { shortAddress } from "#lib/activity/present.js";
  import { getVerifiedName, resolveDuskName } from "#lib/dusk-domains/index.js";
  import { goto } from "#lib/navigation/index.js";
  import {
    networkStore,
    settingsStore,
    walletStore,
  } from "#lib/stores/index.js";
  import nodeNetwork from "#lib/stores/nodeNetwork.js";
  import { openProfileNames, profileNameAt } from "#lib/wallets/index.js";
  import walletAccountNames, {
    profilesHere,
  } from "#lib/wallets/accountNames.js";
  import {
    duskExplorerBlock,
    duskExplorerTx,
    nodeBaseUrl,
  } from "#lib/url/index.js";

  import {
    alikeContacts,
    contactNamesOf,
    contactsStore,
  } from "#lib/contacts/index.js";
  import {
    isAmountQuery,
    lookupKind,
    lookupName,
    searchLocally,
  } from "./search";

  /** @type {{ href: string, keywords?: string, label: string }[]} */
  export let pages;

  const dispatch = createEventDispatcher();

  /** @type {HTMLInputElement} */
  let input;

  /** @type {HTMLButtonElement | undefined} */
  let closeButton;

  let query = "";
  let active = 0;

  /**
   * What Enter looked up on the network for the last query, if anything.
   *
   * @type {{ query: string, state: "done" | "running", results: import("./search").SearchResult[], message: string } | null}
   */
  let lookup = null;

  /** @type {Element | null} */
  const opener = document.activeElement;

  /** The result copied last, which says Copied for a moment. */
  let copiedId = "";

  let copiedTimer = 0;

  const close = () => dispatch("close");

  $: ({ networkName } = $networkStore);
  $: ({ currentProfile, profiles } = $walletStore);
  $: ({ hideBalances, language } = $settingsStore);
  $: index = {
    alike: alikeContacts($contactsStore, $profilesHere),
    contacts: $contactsStore,
    hideBalances,
    // All the history this device keeps, not only the page History shows.
    history: $keptActivity,
    locale: language,
    // Whom a memo that came in isn't a stranger's from, as History has it.
    memoAmong: {
      contacts: $contactsStore,
      profiles: [
        ...$profilesHere.map(({ address }) => ({ account: address })),
        { address: String(currentProfile?.address ?? "") },
      ],
    },
    network: networkName,
    pages,
    // The history's rows told as History tells them.
    present: {
      contactNames: contactNamesOf($contactsStore),
      net: $nodeNetwork,
      walletNames: $walletAccountNames,
    },
    profiles: profiles.map((profile, i) => {
      const account = String(profile.account);

      return {
        account,
        address: String(profile.address),
        label: profileNameAt($openProfileNames, i),
        name: getVerifiedName(networkName, account),
      };
    }),
  };
  $: found = searchLocally(query, index);
  $: results =
    lookup && lookup.query === query.trim()
      ? [...found, ...lookup.results]
      : found;
  $: if (active >= results.length) {
    active = Math.max(0, results.length - 1);
  }

  /**
   * Copies a result's address or ID, and says Copied in its row.
   *
   * @param {import("./search").SearchResult} result
   */
  async function copy(result) {
    try {
      await navigator.clipboard.writeText(String(result.value));
    } catch {
      toast("error", "Couldn't copy", mdiContentCopy);

      return;
    }

    copiedId = result.id;
    announce("Copied", COPIED_FOR);
    clearTimeout(copiedTimer);
    copiedTimer = window.setTimeout(() => {
      copiedId = "";
    }, COPIED_FOR);
  }

  /**
   * What a result's row says at its end: what Enter does there, if it isn't
   * opening it.
   *
   * @param {import("./search").SearchResult} result
   */
  const hintOf = (result) =>
    result.hint || (!result.href && result.value ? "Copy" : "");

  /**
   * Opens a block in the Dusk explorer, which goes by the block's hash: the
   * tab opens on the click, and goes to the block once the node gives its
   * hash for the height.
   *
   * @param {string} height
   */
  async function openBlock(height) {
    const tab = window.open("", "_blank");

    try {
      const data = await archiveAt(nodeBaseUrl()).query(
        `query { block(height: ${height}) { header { hash } } }`,
      );
      const hash = data?.block?.header?.hash;

      if (typeof hash !== "string" || !hash) {
        throw new Error("No block at this height");
      }

      if (tab) {
        tab.opener = null;
        tab.location.href = duskExplorerBlock(hash);
      }

      close();
    } catch {
      tab?.close();
      toast("error", `Couldn't find block ${height}`, mdiAlertOutline);
    }
  }

  /**
   * Opens a result: its page, or Send for a person. With Shift, a result
   * that has an address or an ID copies it instead.
   *
   * @param {import("./search").SearchResult} result
   * @param {{ copyOnly?: boolean }} [options]
   */
  function activate(result, { copyOnly = false } = {}) {
    if (copyOnly && result.value) {
      copy(result);
    } else if (result.block) {
      openBlock(result.block);
    } else if (result.external && result.href) {
      window.open(result.href, "_blank", "noopener,noreferrer");
    } else if (result.href) {
      // In the search's step in the browser's history: Back from there returns
      // to the page it opened on.
      dispatch("leave");
      goto(result.href, { replaceState: true });
    } else if (result.value) {
      copy(result);
    }
  }

  /**
   * Looks the query up on the network, once: a .dusk name, a transaction
   * ID or an address.
   *
   * @param {string} q
   */
  async function lookUp(q) {
    const kind = lookupKind(q);

    if (!kind) {
      lookup = {
        message:
          "Nothing found. Try a .dusk name, an address or a transaction ID.",
        query: q,
        results: [],
        state: "done",
      };

      return;
    }

    lookup = {
      message: "Looking it up…",
      query: q,
      results: [],
      state: "running",
    };

    const done = await (kind === "name"
      ? lookUpName(lookupName(q))
      : kind === "transaction"
        ? lookUpTransaction(q)
        : lookUpAddress(q));

    if (lookup?.query === q) {
      lookup = { ...done, query: q, state: "done" };
    }
  }

  /** @param {string} q */
  async function lookUpName(q) {
    const resolved = await resolveDuskName(q, networkName, nodeBaseUrl());
    const address = resolved.account ?? resolved.address;

    if (!address) {
      return {
        message:
          resolved.error === "not-registered"
            ? `${resolved.name} isn't registered.`
            : `Couldn't look up ${resolved.name}.`,
        results: [],
      };
    }

    return {
      message: "",
      results: [
        /** @type {import("./search").SearchResult} */ ({
          detail: shortAddress(address),
          detailIsCode: true,
          group: "People",
          href: `/dashboard/send?to=${encodeURIComponent(resolved.name)}`,
          id: `lookup:${resolved.name}`,
          label: `Send to ${resolved.name}`,
          value: address,
        }),
      ],
    };
  }

  /** @param {string} q */
  async function lookUpTransaction(q) {
    const hash = q.replace(/^0x/i, "").toLowerCase();
    const archive = archiveAt(nodeBaseUrl());
    const details = await fetchTxDetails(archive, [hash]).catch(() => null);

    if (!details) {
      return { message: "Couldn't look the transaction up.", results: [] };
    }

    const tx = details.get(hash);

    return tx
      ? {
          message: "",
          results: [
            /** @type {import("./search").SearchResult} */ ({
              detail: tx.success ? "Completed" : "Failed",
              external: true,
              group: "Transactions",
              href: duskExplorerTx(hash),
              id: `lookup:${hash}`,
              label: `View ${shortAddress(hash)} in explorer`,
              value: hash,
            }),
          ],
        }
      : {
          message: "No transaction with this ID on this network.",
          results: [],
        };
  }

  /** @param {string} q */
  async function lookUpAddress(q) {
    const address = q.trim();

    return {
      message: "",
      results: [
        /** @type {import("./search").SearchResult} */ ({
          detail: shortAddress(address),
          detailIsCode: true,
          group: "People",
          href: `/dashboard/send?to=${encodeURIComponent(address)}`,
          id: `lookup:${address}`,
          label: "Send to this address",
          value: address,
        }),
      ],
    };
  }

  /**
   * Tab and Shift+Tab move between the dialog's two controls, the input and
   * its close button: focus stays in the dialog.
   *
   * @param {KeyboardEvent} event
   * @param {HTMLElement | undefined} next
   */
  function cycleFocus(event, next) {
    event.preventDefault();
    next?.focus();
  }

  /** @param {KeyboardEvent} event */
  function handleCloseKeydown(event) {
    if (event.key === "Tab") {
      cycleFocus(event, input);
    } else if (event.key === "Escape") {
      event.preventDefault();
      close();
    }
  }

  /** @param {KeyboardEvent} event */
  function handleKeydown(event) {
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        close();
        break;
      case "ArrowDown":
        event.preventDefault();
        active = results.length ? (active + 1) % results.length : 0;
        break;
      case "ArrowUp":
        event.preventDefault();
        active = results.length
          ? (active - 1 + results.length) % results.length
          : 0;
        break;
      case "Enter":
        event.preventDefault();

        if (query.trim() && !found.length && lookup?.query !== query.trim()) {
          lookUp(query.trim());
        } else if (results[active]) {
          activate(results[active], { copyOnly: event.shiftKey });
        }

        break;
      case "Tab":
        cycleFocus(event, closeButton);
        break;
      default:
        break;
    }
  }

  onMount(() => {
    tick().then(() => input?.focus());

    return () => {
      if (opener instanceof HTMLElement) {
        opener.focus();
      }
    };
  });

  onDestroy(() => clearTimeout(copiedTimer));
</script>

<div
  class="command-bar__scrim"
  on:click={close}
  on:keydown={() => {}}
  role="presentation"
></div>
<div aria-label="Search" aria-modal="true" class="command-bar" role="dialog">
  <div class="command-bar__field">
    <Icon path={mdiMagnify} />
    <input
      aria-activedescendant={results[active]
        ? `command-${results[active].id}`
        : undefined}
      aria-autocomplete="list"
      aria-controls="command-results"
      aria-expanded="true"
      aria-label="Search names, addresses, amounts and transactions"
      autocomplete="off"
      bind:this={input}
      bind:value={query}
      class="command-bar__input"
      on:input={() => {
        active = 0;
      }}
      on:keydown={handleKeydown}
      placeholder="Search"
      role="combobox"
      spellcheck="false"
      type="text"
    />
    <button
      aria-label="Close search"
      bind:this={closeButton}
      class="command-bar__close"
      on:click={close}
      on:keydown={handleCloseKeydown}
      type="button"
    >
      <Icon path={mdiClose} />
    </button>
  </div>

  <ul
    aria-label="Results"
    class="command-bar__results"
    id="command-results"
    role="listbox"
  >
    {#each results as result, i (result.id)}
      {#if i === 0 || results[i - 1].group !== result.group}
        <li class="command-bar__group" role="presentation">{result.group}</li>
      {/if}
      <li
        aria-selected={i === active}
        class="command-bar__result"
        class:command-bar__result--active={i === active}
        class:command-bar__result--contact={result.group === "Contacts"}
        id={`command-${result.id}`}
        on:click={() => activate(result)}
        on:keydown={() => {}}
        on:mousemove={() => {
          active = i;
        }}
        role="option"
      >
        <span class="command-bar__text">
          <span
            class="command-bar__label"
            class:command-bar__code={result.labelIsCode}>{result.label}</span
          >
          {#if result.sub}
            <span class="command-bar__sub">{result.sub}</span>
          {/if}
          {#if result.memo && result.memoFrom}
            <!-- A stranger's memo, as History shows it: who it's from first,
              then their words, in quotes. -->
            <span class="command-bar__sub command-bar__memo"
              >{result.memoFrom} “<MemoText inline text={result.memo} />”</span
            >
          {:else if result.memo}
            <span class="command-bar__sub command-bar__memo"
              ><MemoText inline text={result.memo} /></span
            >
          {/if}
        </span>
        {#if result.detail}
          <span
            class="command-bar__detail"
            class:command-bar__code={result.detailIsCode}
            class:command-bar__detail--end={result.sub}>{result.detail}</span
          >
        {/if}
        <!-- A result copied says so here, as a copy button does. -->
        {#if copiedId === result.id}
          <span class="command-bar__hint">Copied</span>
        {:else if hintOf(result)}
          <span class="command-bar__hint">{hintOf(result)}</span>
        {/if}
      </li>
    {/each}
  </ul>

  {#if lookup && lookup.query === query.trim() && lookup.message}
    <p class="command-bar__message" role="status">{lookup.message}</p>
  {:else if query.trim() && !results.length}
    <p class="command-bar__message">
      {isAmountQuery(query, language)
        ? "No transaction of that amount on this device."
        : lookupKind(query) === "name"
          ? `Nothing on this device. Press Enter to look up ${lookupName(query)} on the network.`
          : "Nothing on this device. Press Enter to look it up on the network."}
    </p>
  {/if}

  <p class="command-bar__note">Enter open · Shift+Enter copy</p>
</div>

<style lang="postcss">
  .command-bar__scrim {
    position: fixed;
    inset: 0;
    z-index: 30;
    background: var(--calm-scrim);
  }

  .command-bar {
    position: fixed;
    top: 12vh;
    left: 50%;
    z-index: 31;
    width: min(40rem, calc(100vw - 2rem));
    max-height: 70vh;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    border-radius: 1rem;
    border: 1px solid var(--calm-line2);
    background: var(--calm-s1);
    box-shadow: 0 24px 80px rgb(0 0 0 / 0.4);
    overflow: hidden;
  }

  .command-bar__field {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    padding: 0 0.5rem 0 1rem;
    border-bottom: 1px solid var(--calm-line);
    color: var(--calm-subtle);

    & :global(.dusk-icon) {
      width: 1.125rem;
      height: 1.125rem;
      flex: 0 0 auto;
    }
  }

  .command-bar__input {
    flex: 1;
    min-width: 0;
    height: 3.25rem;
    border: 0 none;
    background: none;
    color: var(--calm-text);
    font: inherit;
    font-size: 1rem;
    outline: none;
  }

  .command-bar__close {
    all: unset;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    color: var(--calm-muted);
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--calm-focus);
    }
  }

  .command-bar__results {
    list-style: none;
    margin: 0;
    padding: 0.375rem;
    overflow-y: auto;
  }

  .command-bar__group {
    padding: 0.625rem 0.75rem 0.25rem;
    color: var(--calm-subtle);
    font-size: 0.78125rem;
  }

  .command-bar__result {
    display: flex;
    align-items: baseline;
    gap: 0.75rem;
    min-height: 44px;
    padding: 0.625rem 0.75rem;
    border-radius: 0.625rem;
    cursor: pointer;

    &--active {
      background: var(--calm-s2);
    }
  }

  .command-bar__text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .command-bar__label,
  .command-bar__sub {
    color: var(--calm-text);
    font-size: 0.90625rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* When a transaction was made, under it. */
  .command-bar__sub {
    color: var(--calm-muted);
  }

  /*
   * That line whole, a look-alike name's address and warning with it, on as
   * many lines as it needs; a memo keeps to one, its details have all of it.
   */
  .command-bar__sub:not(.command-bar__memo) {
    overflow-wrap: anywhere;
    white-space: normal;
  }

  .command-bar__detail,
  .command-bar__hint {
    color: var(--calm-muted);
    font-size: 0.8125rem;
    white-space: nowrap;
  }

  .command-bar__hint,
  .command-bar__detail--end {
    margin-left: auto;
  }

  /*
   * A contact's .dusk name goes under its name where both don't fit, so a
   * look-alike's warning and address keep the row's width; it breaks only
   * where it's longer than the row.
   */
  .command-bar__result--contact {
    flex-wrap: wrap;

    & .command-bar__detail {
      min-width: 0;
      overflow-wrap: anywhere;
      white-space: normal;
    }
  }

  .command-bar__code {
    font-family: var(--code-font-family);
    font-size: 0.8125rem;
  }

  .command-bar__message,
  .command-bar__note {
    padding: 0.75rem 1rem;
    color: var(--calm-muted);
    font-size: 0.8125rem;
  }

  /* A touch keyboard has neither. */
  @media (hover: none), (max-width: 47.99rem) {
    .command-bar__note {
      display: none;
    }
  }

  .command-bar__note {
    border-top: 1px solid var(--calm-line);
    color: var(--calm-subtle);
  }
</style>

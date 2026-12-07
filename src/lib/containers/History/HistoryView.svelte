<script>
  import { afterNavigate } from "$app/navigation";
  import {
    alikeContacts,
    contactNamesOf,
    contactsStore,
  } from "#lib/contacts/index.js";
  import withdrawalClaims from "#lib/bridge/withdrawalClaims.js";
  import { createEventDispatcher, tick } from "svelte";
  import { mdiTrayArrowDown } from "@mdi/js";
  import { Button, Icon, Select } from "@duskit/components";
  import { BalanceValue, MemoText } from "#lib/components/index.js";
  import { displayText } from "@dusk-network/app-core/text";
  import { transactionsFound } from "#lib/containers/Shell/search.js";
  import { sidePanel } from "#lib/dusk/motion/index.js";
  import { pageTitle } from "#lib/navigation/index.js";
  import {
    describeRow,
    fullDateTime,
    groupByDay,
    matchesFilters,
    shortAddress,
    strangersMemo,
    timeLabel,
  } from "#lib/activity/present.js";
  import { BALANCE_MASK } from "#lib/constants/index.js";
  import { settingsStore } from "#lib/stores/index.js";
  import nodeNetwork from "#lib/stores/nodeNetwork.js";
  import { sentAfterDontSend } from "#lib/transactions/sentAfterDontSend.js";
  import walletAccountNames, {
    profilesHere,
  } from "#lib/wallets/accountNames.js";

  import { ACTIVITY_ICONS } from "../Home/activityIcons";
  import ExportPanel from "./ExportPanel.svelte";
  import TransactionDetail from "./TransactionDetail.svelte";

  /** @type {import("#lib/activity/activitySession.js").ActivityState} */
  export let state;

  /** @type {string} */
  export let locale;

  /** The network's name, for the export's file name and known contracts. */
  export let network = "";

  /**
   * The account the history is of, how the wallet names it, and how what
   * leaves the wallet names it (`outsideName`), as an export.
   *
   * @type {{ address: string, label: string, outsideName?: string } | null}
   */
  export let account = null;

  /** That profile's shielded address, for the export. */
  export let shieldedAddress = "";

  /** @type {string | null} */
  export let selected = null;

  /** @type {import("#lib/activity/present.js").ActivityKindFilter} */
  export let kind = "all";

  /** Public, shielded or both ("all"). */
  export let privacy = "all";

  /** The last days shown ("7", "30", "90"), or all of them. */
  export let range = "all";

  /** What the search was asked, for its See all: only what it finds shows. */
  export let query = "";

  /**
   * All the history this device keeps, which a search finds in, as the
   * search does: not only the page shown. Where it's given, a transaction
   * the rows shown don't have opens from it too, as the search opens one it
   * found beyond them. Null for the rows shown.
   *
   * @type {ActivityRow[] | null}
   */
  export let searched = null;

  /**
   * Reads more of the history, older: resolves once it's shown.
   *
   * @type {() => Promise<unknown>}
   */
  export let onMore = () => Promise.resolve();

  const dispatch = createEventDispatcher();

  /**
   * A transaction of all the history kept, described: null where it isn't
   * there.
   *
   * @param {ActivityRow[] | null} kept
   * @param {string | null} hash
   */
  const describedKept = (kept, hash) => {
    const row = hash ? kept?.find((each) => each.hash === hash) : undefined;

    return row ? { presentation: describeRow(row, context), row } : null;
  };

  /** The most pages Show more reads at a press, looking for more found. */
  const MORE_PAGES = 20;

  /** Whether Show more is reading. */
  let isReadingMore = false;

  /** Whether Show more went to the history's end without finding more. */
  let isNoMoreFound = false;

  /**
   * More of the history. In a search, older pages until one has more of what
   * it finds, or there are no more: a page of nothing found would add nothing.
   */
  async function showMore() {
    const before = shown.length;

    isReadingMore = true;
    isNoMoreFound = false;

    try {
      for (let page = 0; page < MORE_PAGES; page += 1) {
        await onMore();
        await tick();

        if (!found || shown.length > before || !state.hasMore) {
          break;
        }
      }

      isNoMoreFound = Boolean(found) && shown.length === before;
    } catch {
      // What was read shows; Show more is there to try again.
    } finally {
      isReadingMore = false;
    }
  }

  /** @type {{ id: import("#lib/activity/present.js").ActivityKindFilter, label: string }[]} */
  const KINDS = [
    { id: "all", label: "All" },
    { id: "sent", label: "Sent" },
    { id: "received", label: "Received" },
    { id: "staking", label: "Staking" },
    { id: "bridge", label: "Bridge" },
  ];

  const PRIVACY = [
    { label: "Public and shielded", value: "all" },
    { label: "Public", value: "public" },
    { label: "Shielded", value: "shielded" },
  ];

  const RANGES = [
    { label: "All time", value: "all" },
    { label: "Last 7 days", value: "7" },
    { label: "Last 30 days", value: "30" },
    { label: "Last 90 days", value: "90" },
  ];

  /** @type {Record<string, string>} */
  // One not confirmed yet says so in its line, in place of Sent.
  const STATUS_WORDS = { pending: "Pending" };

  /** Whether Export's panel shows. */
  let isExportOpen = false;

  /**
   * The row to give the focus back to as the step closing its details ends:
   * going back through the browser's history takes it away.
   *
   * @type {HTMLElement | null}
   */
  let focusBack = null;

  afterNavigate(() => {
    focusBack?.focus();
    focusBack = null;
  });

  /**
   * Whether the details show, until they're gone: the list keeps their
   * room while they fade out.
   */
  let isDetailShown = false;

  /** @param {ActivityRow} row */
  function select(row) {
    dispatch("select", row.hash === selected ? null : row.hash);
  }

  // When the proved withdrawals can be claimed, as the chain says.
  $: void withdrawalClaims.load(state.rows);
  $: context = {
    claims: $withdrawalClaims,
    contactNames: contactNamesOf($contactsStore),
    // What went out after Don't send, until it's opened.
    declined: $sentAfterDontSend,
    // A failed one's fee is hidden in its line while balances are.
    hidden: $settingsStore.hideBalances,
    locale,
    // What the network's file calls its routes' accounts.
    net: $nodeNetwork,
    walletNames: $walletAccountNames,
  };
  // Contacts whose names look like another's show their address, as on Send.
  $: alike = alikeContacts($contactsStore, $profilesHere);
  // Whom a memo that came in isn't the sender's own words from: the
  // profiles here, every wallet's, and the contacts.
  $: memoAmong = {
    contacts: $contactsStore,
    profiles: [
      ...$profilesHere.map(({ address }) => ({ account: address })),
      { address: shieldedAddress },
    ],
  };
  $: since = range === "all" ? null : Date.now() - Number(range) * 86_400_000;
  // A search finds in all the history kept, not only the page shown.
  $: rows = query.trim() && searched ? searched : state.rows;
  $: described = rows.map((row) => ({
    presentation: describeRow(row, context),
    row,
  }));
  // What the search finds, by the search's own rules.
  $: found = query.trim()
    ? new Set(
        transactionsFound(query, {
          contacts: $contactsStore,
          history: rows,
          locale,
          network,
          present: context,
        }).map(({ row }) => row.hash),
      )
    : null;
  $: shown = described.filter(
    ({ presentation, row }) =>
      (!found || found.has(row.hash)) &&
      matchesFilters(presentation, row, {
        kind,
        privacy:
          /** @type {import("#lib/activity/present.js").ActivityPrivacyFilter} */ (
            privacy
          ),
        since,
      }),
  );
  $: groups = groupByDay(shown, ({ row }) => row.time, {
    full: true,
    locale,
  });
  // Among the rows shown, or among all the history kept.
  $: open =
    described.find(({ row }) => row.hash === selected) ??
    describedKept(searched, selected);
  $: if (open) {
    isDetailShown = true;
  }
  $: incomplete = shown.filter(({ row }) => row.incomplete).length;
  $: incompleteText = [
    state.error ? "Couldn't reach the network's history." : "",
    incomplete === 1
      ? "A row has no date or fee yet."
      : `${incomplete} rows have no date or fee yet.`,
  ]
    .filter(Boolean)
    .join(" ");

  /**
   * Closes the details, and gives the focus back to the row they were of.
   *
   * @param {string} hash
   */
  function closeDetail(hash) {
    dispatch("select", null);
    focusBack = document.querySelector(`.history__open[data-hash="${hash}"]`);
    focusBack?.focus();
  }
</script>

<div class="history" class:history--open={isDetailShown}>
  <section aria-labelledby="history-title" class="history__main">
    <header class="history__header">
      <h1 class="history__title" id="history-title" use:pageTitle>Activity</h1>
      <Button
        aria-expanded={isExportOpen}
        disabled={!state.rows.length}
        icon={{ path: mdiTrayArrowDown }}
        on:click={() => {
          isExportOpen = !isExportOpen;
        }}
        size="small"
        text="Export"
        variant="secondary"
      />
    </header>
    {#if isExportOpen}
      <ExportPanel
        {account}
        {network}
        onSaved={() => {
          isExportOpen = false;
        }}
        {shieldedAddress}
      />
    {/if}
    {#if incomplete}
      <p class="history__incomplete" role="status">
        {incompleteText}
      </p>
    {/if}

    <div class="history__filters">
      <div aria-label="Show" class="history__kinds" role="group">
        {#each KINDS as option (option.id)}
          <button
            aria-pressed={kind === option.id}
            class="history__kind"
            class:history__kind--on={kind === option.id}
            on:click={() => {
              kind = option.id;
              dispatch("filter", { kind });
            }}
            type="button">{option.label}</button
          >
        {/each}
      </div>
      <Select
        aria-label="Public or shielded"
        bind:value={privacy}
        className="history__select"
        on:change={() => dispatch("filter", { privacy })}
        options={PRIVACY}
      />
      <Select
        aria-label="Dates"
        bind:value={range}
        className="history__select"
        on:change={() => dispatch("filter", { range })}
        options={RANGES}
      />
    </div>

    {#if found}
      <p class="history__search" role="status">
        <span
          >{shown.length === 1
            ? "1 transaction"
            : `${shown.length} transactions`} found for “{displayText(
            query.trim(),
          ).text}”</span
        >
        <Button
          on:click={() => dispatch("filter", { q: "" })}
          size="small"
          text="Clear search"
          variant="secondary"
        />
      </p>
    {/if}

    {#if !state.loaded}
      <p class="history__empty">Loading your history…</p>
    {:else if !state.rows.length}
      <p class="history__empty">
        {state.error
          ? "Couldn't reach the network's history."
          : state.syncing
            ? "Looking for your transactions…"
            : "No transactions yet."}
      </p>
    {:else if !shown.length}
      <p class="history__empty">
        {found ? "Nothing found." : "Nothing for these filters."}
      </p>
    {:else}
      <table class="history__table">
        <thead>
          <tr>
            <th class="ledger-label" scope="col">Transaction</th>
            <th class="history__col-type ledger-label" scope="col">Type</th>
            <th class="history__col-time ledger-label" scope="col">Time</th>
            <th class="history__col-amount ledger-label" scope="col">Amount</th>
          </tr>
        </thead>
        {#each groups as group (group.key)}
          <tbody>
            <tr class="history__day">
              <th colspan="4" scope="colgroup">{group.label}</th>
            </tr>
            {#each group.items as { presentation: p, row } (row.hash)}
              {@const time = row.time}
              {@const isDeposit = Boolean(row.bridge?.to)}
              {@const alikeAt =
                p.counterparty && alike.has(p.counterparty)
                  ? `${shortAddress(p.counterparty)} · name looks like another`
                  : ""}
              <tr
                class="history__row"
                class:history__row--selected={row.hash === selected}
              >
                <td>
                  <button
                    aria-expanded={row.hash === selected}
                    aria-label={[
                      p.title,
                      alikeAt,
                      p.line.replaceAll(BALANCE_MASK, "hidden"),
                      $settingsStore.hideBalances
                        ? "amount hidden"
                        : `${p.amount.sign}${p.amount.text} DUSK`,
                      time === null
                        ? ""
                        : fullDateTime(time, locale, { seconds: true }),
                      p.privacy,
                      row.memo ? `memo ${displayText(row.memo).text}` : "",
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    class="history__open"
                    data-hash={row.hash}
                    on:click={() => select(row)}
                    type="button"
                  >
                    <span aria-hidden="true" class="history__icon"
                      ><Icon path={ACTIVITY_ICONS[p.icon]} /></span
                    >
                    <span class="history__who">
                      <span
                        class="history__name"
                        class:history__code={p.titleIsAddress}>{p.title}</span
                      >
                      {#if alikeAt}
                        <span class="history__alike">{alikeAt}</span>
                      {/if}
                      <span
                        class="history__line"
                        class:history__line--failed={p.status === "failed"}
                        >{#if p.note}<span class="history__wide">{p.line}</span
                          ><span class="history__narrow">{p.shortLine}</span
                          >{:else}{p.line}{/if}{#if !isDeposit}<span
                            class="history__phone-meta"
                            >{time === null
                              ? ""
                              : ` · ${timeLabel(time, locale)}`}{p.privacy ===
                            "Shielded"
                              ? " · Shielded"
                              : ""}</span
                          >{/if}</span
                      >
                      {#if p.note}
                        <span class="history__claim">{p.note}</span>
                      {/if}
                      {#if row.memo}
                        {@const theirs = strangersMemo(row, memoAmong)}
                        <!-- A stranger's memo is theirs: who it came from
                          first, then their words, in quotes, muted, in the
                          same size. -->
                        <span
                          class="history__memo"
                          class:history__memo--theirs={theirs}
                          >{#if theirs}<span class="history__memo-from"
                              >{theirs.from}</span
                            >“<MemoText
                              inline
                              text={theirs.memo}
                            />”{:else}<MemoText
                              inline
                              text={row.memo}
                            />{/if}</span
                        >
                      {/if}
                      {#if isDeposit}
                        <span class="history__when"
                          >{[
                            time === null ? "" : timeLabel(time, locale),
                            p.privacy === "Shielded" ? p.privacy : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}</span
                        >
                      {/if}
                    </span>
                  </button>
                </td>
                <td class="history__col-type">{p.privacy}</td>
                <td
                  class="history__col-time"
                  title={time === null
                    ? undefined
                    : fullDateTime(time, locale, { seconds: true })}
                  >{time === null ? "" : timeLabel(time, locale)}</td
                >
                <td class="history__col-amount">
                  <span
                    class="history__amount"
                    class:history__amount--muted={p.amount.muted}
                    >{p.amount.sign}<BalanceValue
                      exact={p.amount.exact}
                      value={p.amount.text}
                    />
                    <span class="history__unit">DUSK</span></span
                  >
                  {#if p.status && STATUS_WORDS[p.status]}
                    <span class="history__status history__status--{p.status}"
                      >{STATUS_WORDS[p.status]}</span
                    >
                  {/if}
                </td>
              </tr>
            {/each}
          </tbody>
        {/each}
      </table>
    {/if}

    {#if isNoMoreFound}
      <p class="history__more history__more--none" role="status">
        {state.hasMore ? "Nothing more found yet." : "Nothing more found."}
      </p>
    {/if}
    {#if state.loaded && state.hasMore}
      <div class="history__more">
        <Button
          disabled={state.syncing || isReadingMore}
          on:click={showMore}
          text={isReadingMore && found
            ? "Looking further back…"
            : state.syncing || isReadingMore
              ? "Loading…"
              : "Show more"}
          variant="secondary"
        />
      </div>
    {/if}
  </section>

  {#if open}
    <div
      class="history__detail"
      on:outroend={() => {
        isDetailShown = Boolean(open);
      }}
      transition:sidePanel={{ open: Boolean(open) }}
    >
      <TransactionDetail
        {account}
        {locale}
        {network}
        on:close={() => closeDetail(open?.row.hash ?? "")}
        {memoAmong}
        presentation={open.presentation}
        row={open.row}
      />
    </div>
  {/if}
</div>

<style lang="postcss">
  .history {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    flex: 1;
    width: 100%;

    &--open {
      grid-template-columns: minmax(0, 1fr) 26rem;
    }
  }

  .history__main {
    min-width: 0;
    padding: 2.25rem 3rem 3rem;
  }

  .history__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;

    /* Centred on the title, without making its row taller: the title sits
       where every page's does. */
    & > :global(.dusk-button) {
      margin-block: -0.4rem;
    }
  }

  .history__title {
    font-size: 1.75rem;
    font-weight: 500;
    letter-spacing: -0.01em;
    line-height: 1.15;
  }

  .history__incomplete {
    margin: 0 0 0.5rem;
    color: var(--calm-pending);
    font-size: 0.8125rem;
  }

  .history__filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin: 1.25rem 0 0.875rem;

    /* Compact, with a field's edge and surface. */
    & :global(.history__select) {
      height: 2.25rem;
      border-radius: 0.625rem;
      background-color: var(--calm-field);
      border: 1px solid var(--calm-field-edge);
      color: var(--calm-text);
      font-size: 0.84375rem;
    }
  }

  .history__kinds {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
    margin-right: 0.5rem;
  }

  .history__kind {
    all: unset;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    height: 2rem;
    padding: 0 0.875rem;
    border: 1px solid var(--calm-line2);
    border-radius: 999px;
    color: var(--calm-muted);
    font-size: 0.84375rem;
    cursor: pointer;

    &--on {
      border-color: var(--calm-pill);
      background: var(--calm-pill);
      color: var(--calm-on-pill);
      font-weight: 500;
    }

    &:focus-visible {
      outline: 2px solid var(--calm-focus);
      outline-offset: 2px;
    }
  }

  .history__empty {
    margin: 2rem 0;
    color: var(--calm-muted);
  }

  .history__table {
    width: 100%;
    border-collapse: collapse;

    & thead th {
      padding: 0 1rem 0.625rem;
      border-bottom: 1px solid var(--calm-line2);
      color: var(--calm-subtle);
      text-align: left;
    }
  }

  .history__day th {
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--calm-line);
    background: var(--calm-s1);
    color: var(--calm-muted);
    font-size: 0.78125rem;
    font-weight: 400;
    text-align: left;
  }

  .history__row {
    border-bottom: 1px solid var(--calm-line);

    & td {
      padding: 0 1rem;
      font-size: 0.875rem;
    }

    /* The row's words take the room left, and are cut to fit it. */
    & td:first-child {
      width: 100%;
      max-width: 0;
    }

    &--selected {
      background: var(--calm-s2);
    }

    &:hover {
      background: var(--calm-s1);
    }
  }

  .history__open {
    all: unset;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    min-height: 3.375rem;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--calm-focus);
      outline-offset: -2px;
      border-radius: 0.5rem;
    }
  }

  .history__icon {
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
    background: var(--calm-s2);
    flex: 0 0 auto;

    & :global(.dusk-icon) {
      width: 0.9375rem;
      height: 0.9375rem;
    }
  }

  .history__who {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .history__name {
    overflow: hidden;
    font-weight: 500;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /*
   * The warning and the address it names show whole, on as many lines as
   * the row leaves room for: never cut short.
   */
  .history__alike {
    color: var(--calm-pending);
    font-size: 0.78125rem;
    overflow-wrap: anywhere;
  }

  .history__code {
    font-family: var(--code-font-family);
    font-size: 0.8125rem;
    font-weight: 400;
  }

  /* What happened, its fee and its time, whole: the line wraps where it must. */
  .history__line {
    color: var(--calm-muted);
    font-size: 0.78125rem;
    overflow-wrap: anywhere;

    &--failed {
      color: var(--calm-danger);
    }
  }

  /* A memo of two lines at most: its details have all of it. */
  .history__memo {
    display: -webkit-box;
    overflow: hidden;
    color: var(--calm-text);
    font-size: 0.78125rem;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
  }

  .history__memo--theirs {
    color: var(--calm-muted);
    font-weight: 400;
  }

  /* Who a stranger's memo is from, on a line of its own, before it: a long
     memo never cuts it off. */
  .history__memo-from {
    display: block;
  }

  .history__search {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    margin: -0.25rem 0 0.75rem;
    color: var(--calm-muted);
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }

  .history__col-type,
  .history__col-time {
    color: var(--calm-muted);
    white-space: nowrap;
  }

  .history__col-amount {
    text-align: right;
    white-space: nowrap;
  }

  .history__table thead .history__col-amount {
    text-align: right;
  }

  .history__amount {
    display: block;
    font-weight: 500;
    font-variant-numeric: tabular-nums;

    &--muted {
      color: var(--calm-subtle);
      font-weight: 400;
    }
  }

  .history__unit {
    color: var(--calm-muted);
    font-weight: 400;
  }

  .history__status {
    display: block;
    font-size: 0.78125rem;
    font-weight: 500;

    &--pending {
      color: var(--calm-pending);
    }
  }

  .history__more {
    display: flex;
    justify-content: center;
    margin-top: 1.5rem;

    &--none {
      color: var(--calm-muted);
      font-size: 0.875rem;
    }
  }

  .history__detail {
    position: sticky;
    top: var(--header-height);
    align-self: start;
    height: calc(100vh - var(--header-height));
    overflow-y: auto;
    border-left: 1px solid var(--calm-line2);
    background: var(--calm-panel);
  }

  /*
   * Phones only: the time and privacy after the line, a claim date under
   * it, and a deposit's time under its line, which its address makes long.
   */
  .history__phone-meta,
  .history__narrow,
  .history__claim,
  .history__when {
    display: none;
  }

  .history__claim,
  .history__when {
    color: var(--calm-muted);
    font-size: 0.78125rem;
    overflow-wrap: anywhere;
  }

  /* The title as high as Staking's, at each width. */
  @media (max-width: 79.99rem) {
    .history__main {
      padding-top: 2rem;
    }
  }

  /* Narrow screens: the details over the list, as a page of their own. */
  @media (max-width: 63.99rem) {
    .history--open {
      grid-template-columns: minmax(0, 1fr);
    }

    .history__detail {
      position: fixed;
      inset: var(--header-height) 0 0;
      z-index: 11;
      max-height: none;
      border-left: 0 none;
      background: var(--calm-panel);
    }

    .history__main {
      padding: 1.75rem 1.5rem 2rem;
    }
  }

  @media (max-width: 47.99rem) {
    .history__main {
      padding: 1rem 1rem 1.5rem;
    }

    .history__col-type,
    .history__col-time {
      display: none;
    }

    .history__narrow {
      display: inline;
    }

    /* The time and privacy move to the next line together, never split. */
    .history__phone-meta {
      display: inline-block;
      white-space: pre-wrap;
    }

    /* A withdrawal's claim date on a line of its own: it doesn't fit after. */
    .history__wide {
      display: none;
    }

    .history__claim,
    .history__when {
      display: block;
    }

    .history__row td,
    .history__day th,
    .history__table thead th {
      padding-left: 0.25rem;
      padding-right: 0.25rem;
    }

    .history__kind {
      height: 2.75rem;
    }
  }

  @media (pointer: coarse) {
    .history__kind {
      height: 2.75rem;
    }
  }
</style>

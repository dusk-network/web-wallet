<script>
  import { lastReadText } from "#lib/activity/present.js";
  import { mdiEyeOffOutline, mdiEyeOutline } from "@mdi/js";
  import { Icon } from "@duskit/components";
  import { BalanceValue } from "#lib/components/index.js";
  import { BALANCE_MASK } from "#lib/constants/index.js";
  import {
    createCurrencyFormatter,
    figureWidth,
    formatDusk,
    formatDuskExact,
    luxToDusk,
  } from "#lib/dusk/currency/index.js";
  import { settingsStore } from "#lib/stores/index.js";

  /** @type {bigint} */
  export let shielded;

  /** @type {bigint} */
  export let unshielded;

  /**
   * What is staked, natively and with Sozu, which the total counts.
   *
   * @type {bigint}
   */
  export let staked = 0n;

  /** @type {string} */
  export let locale;

  /** @type {string} */
  export let fiatCurrency;

  /** @type {number | undefined} */
  export let fiatPrice = undefined;

  /**
   * Whether the balances couldn't be read the last time they were asked for:
   * what shows is what was read before, said to be so.
   */
  export let unread = false;

  /** Whether the stake the total counts couldn't be read: it's said too. */
  export let stakeUnread = false;

  /**
   * When the balances, and the stake the total counts, were last read
   * whole: said with what may be out of date. Null where that isn't known.
   *
   * @type {number | null}
   */
  export let readAt = null;

  /** @type {number | null} */
  export let stakeReadAt = null;

  /**
   * Whether the stake the total counts is being read, with nothing read
   * before to count meanwhile: it's said too.
   */
  export let stakeReading = false;

  // Everything held: what's staked too.
  $: total = shielded + unshielded + staked;
  $: totalText = formatDusk(total, locale);

  /**
   * A part's share of the total, in percent to a tenth.
   *
   * @param {bigint} part
   * @param {bigint} whole
   */
  const shareOf = (part, whole) =>
    whole ? Number((part * 1000n) / whole) / 10 : 0;

  $: publicShare = shareOf(unshielded, total);
  $: shieldedShare = shareOf(shielded, total);
  $: stakedShare = shareOf(staked, total);
  $: hideBalances = $settingsStore.hideBalances === true;
  $: toggleLabel = hideBalances ? "Show balances" : "Hide balances";
  $: fiat =
    fiatPrice === undefined
      ? ""
      : createCurrencyFormatter(
          locale,
          fiatCurrency,
          2,
        )(luxToDusk(total) * fiatPrice);

  function toggleBalances() {
    settingsStore.update((store) => ({
      ...store,
      hideBalances: !store.hideBalances,
    }));
  }
</script>

<section aria-labelledby="home-balance-label" class="home-balance">
  <div class="home-balance__label">
    <h2 class="ledger-label" id="home-balance-label">Total balance</h2>
    <!-- Named for what it does next. -->
    <button
      aria-label={toggleLabel}
      class="home-balance__toggle"
      data-tooltip-id="main-tooltip"
      data-tooltip-text={toggleLabel}
      on:click={toggleBalances}
      type="button"
    >
      <Icon path={hideBalances ? mdiEyeOffOutline : mdiEyeOutline} />
    </button>
  </div>
  <p class="home-balance__total">
    <span
      class="home-balance__amount"
      style:--figure-width={figureWidth(
        hideBalances ? BALANCE_MASK : totalText,
      )}
      ><BalanceValue
        exact={formatDuskExact(total, locale)}
        value={totalText}
      /></span
    >
    <span class="home-balance__unit">DUSK</span>
  </p>
  {#if fiat}
    <p class="home-balance__fiat">≈ <BalanceValue value={fiat} /></p>
  {/if}
  <!-- What couldn't be read, by name: what shows of it is what was read
    before. -->
  {#if unread && stakeUnread}
    <p class="home-balance__unread">
      Balance and stake couldn't be read. This total may be out of date. {lastReadText(
        readAt && stakeReadAt ? Math.min(readAt, stakeReadAt) : null,
        locale,
      )}
    </p>
  {:else if unread}
    <p class="home-balance__unread">
      Balance couldn't be read. This may be out of date. {lastReadText(
        readAt,
        locale,
      )}
    </p>
  {:else if stakeUnread}
    <p class="home-balance__unread">
      Stake couldn't be read. This total may be out of date. {lastReadText(
        stakeReadAt,
        locale,
      )}
    </p>
  {:else if stakeReading}
    <p class="home-balance__unread">Reading your stake…</p>
  {/if}
  <div
    aria-hidden="true"
    class="home-balance__bar"
    class:home-balance__bar--empty={!total}
  >
    <i class="home-balance__bar-public" style:flex-grow={publicShare}></i>
    <i class="home-balance__bar-shielded" style:flex-grow={shieldedShare}></i>
    {#if staked > 0n}
      <i class="home-balance__bar-staked" style:flex-grow={stakedShare}></i>
    {/if}
  </div>
  <p class="home-balance__legend">
    <span
      ><i class="home-balance__key home-balance__key--public"></i><span
        class="ledger-label">Public</span
      >
      <b
        ><BalanceValue
          exact={formatDuskExact(unshielded, locale)}
          value={formatDusk(unshielded, locale)}
        /></b
      ></span
    >
    <span
      ><i class="home-balance__key home-balance__key--shielded"></i><span
        class="ledger-label">Shielded</span
      >
      <b
        ><BalanceValue
          exact={formatDuskExact(shielded, locale)}
          value={formatDusk(shielded, locale)}
        /></b
      ></span
    >
    {#if staked > 0n}
      <span
        ><i class="home-balance__key home-balance__key--staked"></i><span
          class="ledger-label">Staked</span
        >
        <b
          ><BalanceValue
            exact={formatDuskExact(staked, locale)}
            value={formatDusk(staked, locale)}
          /></b
        ></span
      >
    {/if}
  </p>
</section>

<style lang="postcss">
  .home-balance__label {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    color: var(--calm-muted);
  }

  .home-balance__toggle {
    all: unset;
    display: grid;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
    color: var(--calm-subtle);
    cursor: pointer;

    & :global(.dusk-icon) {
      width: 1rem;
      height: 1rem;
    }

    &:hover {
      color: var(--calm-text);
    }

    &:focus-visible {
      outline: 2px solid var(--calm-focus);
    }
  }

  /* Phones: the eye takes a tap 44 px across, where it is, over the total. */
  @media (max-width: 47.99rem), (pointer: coarse) {
    .home-balance__toggle {
      position: relative;
      z-index: 1;
      width: 44px;
      height: 44px;
      margin: -6px;
    }
  }

  .home-balance__total {
    container-type: inline-size;
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 0.625rem;
    margin-top: 0.25rem;
    font-variant-numeric: tabular-nums;
  }

  /*
   * One number, never broken: a total too long for the line is set smaller,
   * by how wide it is in em at most (--figure-width), its DUSK free to go
   * under it.
   */
  .home-balance__amount {
    font-size: min(clamp(2.625rem, 6vw, 4rem), 100cqi / var(--figure-width, 1));
    line-height: 1.04;
    letter-spacing: -0.015em;
    white-space: nowrap;
  }

  .home-balance__unit {
    color: var(--calm-muted);
    font-size: clamp(1.125rem, 2vw, 1.5rem);
  }

  .home-balance__fiat {
    margin-top: 0.25rem;
    color: var(--calm-muted);
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
  }

  .home-balance__unread {
    margin-top: 0.5rem;
    font-size: 0.875rem;
  }

  .home-balance__bar {
    display: flex;
    gap: 3px;
    max-width: 35rem;
    height: 6px;
    margin-top: 1.125rem;
    border-radius: 3px;
    overflow: hidden;

    & i {
      display: block;
      min-width: 3px;
      border-radius: 3px;
    }
  }

  /* Nothing held: an empty bar, not a full one. */
  .home-balance__bar--empty {
    background: var(--calm-line);

    & i {
      min-width: 0;
    }
  }

  .home-balance__bar-public,
  .home-balance__key--public {
    background: var(--calm-text);
    opacity: 0.85;
  }

  .home-balance__bar-shielded,
  .home-balance__key--shielded {
    background: var(--calm-subtle);
    opacity: 0.6;
  }

  .home-balance__bar-staked,
  .home-balance__key--staked {
    background: var(--calm-subtle);
    opacity: 0.3;
  }

  .home-balance__legend {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem 1.375rem;
    margin-top: 0.625rem;
    color: var(--calm-muted);
    font-size: 0.84375rem;
    font-variant-numeric: tabular-nums;

    & span {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
    }

    & b {
      color: var(--calm-text);
      font-weight: 400;
    }
  }

  .home-balance__key {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
  }
</style>

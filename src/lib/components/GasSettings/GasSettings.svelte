<script>
  import { GAS_PRICE_BUSY } from "@dusk-network/app-core/gas";
  import { Button } from "@duskit/components";
  import { GasControls, GasFee } from "#lib/components/index.js";
  import {
    areValidGasSettings,
    highFeeText,
    networkPriceOf,
  } from "#lib/contracts/index.js";
  import { formatDuskExact } from "#lib/dusk/currency/index.js";
  import { section } from "#lib/dusk/motion/index.js";
  import { gasPriceStore, settingsStore } from "#lib/stores/index.js";
  import { onMount } from "svelte";

  /** @type {bigint} */
  export let limit;

  /** @type {bigint} */
  export let limitLower;

  /** @type {bigint} */
  export let limitUpper;

  /** @type {bigint} */
  export let price;

  /** @type {bigint} */
  export let priceLower;

  /** @type {bigint} */
  export let fee;

  /** @type {boolean} */
  let isExpanded = false;

  $: ({ language } = $settingsStore);
  // The network asks more than the default goes to: one under what it asks
  // may wait, as said, until the price is raised.
  $: ({ busy, median } = $gasPriceRule);
  $: isWaitingLonger = busy && median !== null && price < median;
  // A price far above what the network asks, as the fee editor or a custom
  // gas from Settings set it: said, as the extension says a site's.
  $: highFee = highFeeText(price, networkPriceOf($gasPriceRule), language);

  const gasPriceRule = gasPriceStore.rule;

  onMount(() => {
    const bounds = {
      gasLimitLower: limitLower,
      gasLimitUpper: limitUpper,
      gasPriceLower: priceLower,
    };

    if (!areValidGasSettings(price, limit, bounds)) {
      isExpanded = true;
    }
  });
</script>

<div class="gas-settings">
  <dl class="gas-settings__edit">
    <GasFee {fee} />
    <dd>
      <Button
        size="small"
        variant="secondary"
        on:click={() => {
          isExpanded = !isExpanded;
        }}
        text={isExpanded ? "Close" : "Edit"}
      />
    </dd>
  </dl>
  {#if isWaitingLonger}
    <p class="gas-settings__busy" role="status">{GAS_PRICE_BUSY}</p>
  {/if}
  {#if highFee}
    <p class="gas-settings__high" role="status">{highFee}</p>
  {/if}
  <!-- It opens and closes the same way. -->
  {#if isExpanded}
    <div class="gas-settings" transition:section={{ open: isExpanded }}>
      <!-- What the fee pays for: the gas that makes it. -->
      <!-- Under Edit: the most it can cost, exactly; the gas limit and price
        that make it are the fields under it. -->
      <p class="gas-settings__exact">
        <span class="gas-settings__most"
          >{formatDuskExact(fee, language)} DUSK at most</span
        >: pays only for the gas used.
      </p>
      <GasControls
        on:gasSettings
        {limit}
        {limitLower}
        {limitUpper}
        {price}
        {priceLower}
      />
      <!-- What else a review keeps folded away with the gas. -->
      <slot />
    </div>
  {/if}
</div>

<style lang="postcss">
  .gas-settings {
    display: flex;
    flex-direction: column;
    gap: 0.625em;
  }

  .gas-settings__edit {
    display: flex;
    flex-direction: row;
    justify-content: space-between;
  }

  /* The gas limit times its price, to copy, and what it is. */
  .gas-settings__exact {
    margin: 0;
    color: var(--calm-muted);
    font-size: 0.875rem;
    line-height: 1.45;
  }

  .gas-settings__busy,
  .gas-settings__high {
    margin: 0;
    color: var(--calm-pending);
    font-size: 0.875rem;
    line-height: 1.45;
  }

  .gas-settings__most {
    color: var(--calm-text);
    font-variant-numeric: tabular-nums;
    user-select: text;
  }
</style>

<script>
  import { formatFee } from "#lib/dusk/currency/index.js";
  import { settingsStore } from "#lib/stores/index.js";

  /** @type {bigint} */
  export let fee;

  $: ({ language } = $settingsStore);
</script>

<div class="gas-fee">
  <span>Fee up to</span>
  <span class="gas-fee__amount">
    <span class="gas-fee__amount-value"
      >{formatFee(fee, language, { max: true })}</span
    >
    DUSK
  </span>
</div>

<style lang="postcss">
  .gas-fee {
    display: inline-flex;
    justify-content: flex-start;
    align-items: center;
    gap: 0.5em;
    flex-wrap: wrap;

    &__amount {
      font-weight: 500;
    }
  }
</style>

<svelte:options immutable={true} />

<script>
  import { AppAnchor, CopyField } from "#lib/components/index.js";
  import { DOCUMENTATION_LINKS } from "#lib/constants/index.js";
  import { IconHeadingCard } from "#lib/containers/Cards/index.js";
  import { createNumberFormatter } from "#lib/dusk/number/index.js";
  import { settingsStore } from "#lib/stores/index.js";
  import { mdiCubeOutline } from "@mdi/js";

  /** @type {bigint} */
  export let currentBlockHeight;

  const numberFormatter = createNumberFormatter($settingsStore.language);
</script>

<IconHeadingCard icons={[mdiCubeOutline]} heading="Ready to sync">
  <p>Next, the wallet syncs with the network.</p>

  <!-- For experts: where the wallet starts, which Settings keeps too. -->
  <details class="network-sync__advanced">
    <summary>Advanced</summary>
    <div class="network-sync__advanced-content">
      <p>
        The wallet starts at this block. Restoring it from here syncs faster.
        Settings shows it too, under Advanced.
      </p>
      <CopyField
        name="Block height"
        displayValue={numberFormatter(currentBlockHeight)}
        rawValue={String(currentBlockHeight)}
      />
      <small>
        Find out more in our <AppAnchor
          className="text-link"
          href={DOCUMENTATION_LINKS.RESTORE_BLOCK_HEIGHT}
          rel="noopener noreferrer"
          target="_blank">documentation</AppAnchor
        >.
      </small>
    </div>
  </details>
</IconHeadingCard>

<style lang="postcss">
  .network-sync__advanced {
    & summary {
      padding: 0.6875em 0;
      cursor: pointer;
      font-weight: 500;
    }

    &-content {
      display: flex;
      flex-direction: column;
      gap: 0.5em;
    }
  }
</style>

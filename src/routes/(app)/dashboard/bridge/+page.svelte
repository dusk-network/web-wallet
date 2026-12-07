<svelte:options immutable={true} />

<script>
  import { onDestroy, onMount } from "svelte";
  import { toStore } from "svelte/store";
  import { page } from "$app/state";

  import { updateOperation } from "#lib/contracts/index.js";
  import { BridgeContract } from "#lib/containers/index.js";
  import { gasPriceStore } from "#lib/stores/index.js";

  onDestroy(() => {
    updateOperation("");
  });

  // The gas price as the network asks it now: read again while a form
  // shows, so its Review opens with it.
  onMount(() => gasPriceStore.keepFresh());

  const pageUrl = toStore(() => page.url);

  // A link can open the card on a route: `?route=bsc-to-dusk`.
  $: url = $pageUrl;
</script>

{#if import.meta.env.VITE_FEATURE_BRIDGE === "true" || import.meta.env.VITE_FEATURE_MIGRATE === "true"}
  <BridgeContract
    linkedRoute={url.searchParams.get("route")}
    on:operationChange={({ detail }) => updateOperation(detail)}
  />
{/if}

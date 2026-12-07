<svelte:options immutable={true} />

<script>
  import { AnchorButton } from "@duskit/components";
  import { addBasePath } from "#lib/navigation/index.js";

  /** @type {string} */
  export let href;
</script>

<AnchorButton {...$$restProps} href={addBasePath(href)} on:click />

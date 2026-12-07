<svelte:options immutable={true} />

<script>
  import { Anchor } from "@duskit/components";
  import { addBasePath } from "#lib/navigation/index.js";

  /** @type {string} */
  export let href;
</script>

<Anchor {...$$restProps} href={addBasePath(href)} on:click>
  <slot />
</Anchor>

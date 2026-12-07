<svelte:options immutable={true} />

<script>
  import { Card, Icon } from "@duskit/components";
  import { makeClassName } from "@duskit/string";

  import "./Card.css";

  /** @type {string[] | undefined} */
  export let icons = undefined;

  /** @type {string} */
  export let heading;

  /** @type {string | undefined} */
  export let className = undefined;

  /**
   * The space between what the body holds.
   *
   * @type {"default" | "medium" | "large"}
   */
  export let gap = "default";

  /** @type {boolean} */
  export let onSurface = false;
</script>

<Card
  {...$$restProps}
  className={makeClassName([`card--gap-${gap}`, className])}
  variant={onSurface ? "layer" : "surface"}
>
  <svelte:fragment slot="header">
    <div class="dusk-card__heading-container">
      <h3 class="h4">{heading}</h3>
      {#if icons && icons.length}
        <div class="dusk-card__heading-icons">
          {#each icons as iconPath (iconPath)}
            <Icon path={iconPath} />
          {/each}
        </div>
      {/if}
    </div>
  </svelte:fragment>
  <slot />
</Card>

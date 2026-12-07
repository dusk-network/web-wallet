<svelte:options immutable={true} />

<script>
  import { Card, Icon } from "@duskit/components";
  import { makeClassName } from "@duskit/string";
  import { mdiAlertOutline } from "@mdi/js";
  import "./Card.css";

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
    <div
      class="dusk-card__heading-container dusk-card__heading-container--warning-card"
    >
      <Icon path={mdiAlertOutline} />
      <h3 class="h4">{heading}</h3>
    </div>
  </svelte:fragment>
  <slot />
</Card>

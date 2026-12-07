<svelte:options immutable={true} />

<script>
  import { Card } from "@duskit/components";
  import { makeClassName } from "@duskit/string";
  import { pageTitle } from "#lib/navigation/index.js";
  import "./Card.css";

  /**
   * A card that is the page itself, as a one-column flow's is: its heading
   * is the page's title, the one heading with the page's name.
   */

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
</script>

<Card
  {...$$restProps}
  className={makeClassName([`card--gap-${gap}`, className])}
>
  <svelte:fragment slot="header">
    <div class="dusk-card__heading-container">
      <h1 class="h4" use:pageTitle>{heading}</h1>
    </div>
  </svelte:fragment>
  <slot />
</Card>

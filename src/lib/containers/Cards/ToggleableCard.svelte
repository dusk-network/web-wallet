<script>
  import { Card, Icon, Switch } from "@duskit/components";
  import { makeClassName } from "@duskit/string";
  import { createEventDispatcher } from "svelte";

  import "./Card.css";

  /** @type {string | undefined} */
  export let className = undefined;

  /** @type {string | undefined} */
  export let iconPath = undefined;

  /** @type {string} */
  export let heading;

  /**
   * The space between what the body holds.
   *
   * @type {"default" | "medium" | "large"}
   */
  export let gap = "default";

  /** @type {boolean} */
  export let onSurface = false;

  /** @type {boolean} */
  export let isToggled = false;

  const dispatch = createEventDispatcher();

  function dispatchToggleEvent() {
    dispatch("toggle", { isToggled });
  }
</script>

<Card
  {...$$restProps}
  className={makeClassName([`card--gap-${gap}`, className])}
  variant={onSurface ? "layer" : "surface"}
>
  <div slot="header" class="dusk-card__header-toggle">
    <h3 class="h4">{heading}</h3>
    <div class="dusk-card__header-controls-wrapper">
      <Switch
        aria-label={heading}
        bind:checked={isToggled}
        on:change={dispatchToggleEvent}
      />
      {#if iconPath}
        <Icon path={iconPath} />
      {/if}
    </div>
  </div>
  {#if isToggled}
    <slot />
  {/if}
</Card>

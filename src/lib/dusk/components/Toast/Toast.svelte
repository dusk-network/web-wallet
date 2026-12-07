<script>
  import { mdiAlertOutline } from "@mdi/js";
  import { flip } from "svelte/animate";
  import { Icon, NOTIFICATION_EVENT_KEY, notifier } from "@duskit/components";
  import { closeUp, messageIn, messageOut } from "#lib/dusk/motion/index.js";
  import { makeClassName } from "@duskit/string";
  import { toast, toastList, toastTimer } from "./store";
  import { onMount } from "svelte";

  /** @type {String | Undefined} */
  export let className = undefined;

  /** @type {Number} */
  export let timer = 2000;

  const classes = makeClassName(["dusk-toast", className]);

  /**
   * What Duskit's components toast, as a copy that failed, shows as the
   * wallet's own toasts do.
   *
   * @param {Event} event
   */
  function toastFromDuskit(event) {
    const { detail } =
      /** @type {CustomEvent<import("@duskit/components").NotificationInput>} */ (
        event
      );

    if (detail.mode === "toast") {
      toast(
        detail.type,
        detail.text ?? detail.title ?? "",
        detail.type === "error" || detail.type === "warning"
          ? mdiAlertOutline
          : undefined,
      );
    }
  }

  onMount(() => {
    $toastTimer = timer;
    notifier.addEventListener(NOTIFICATION_EVENT_KEY, toastFromDuskit);

    return () =>
      notifier.removeEventListener(NOTIFICATION_EVENT_KEY, toastFromDuskit);
  });
</script>

<!-- A message fades in where it stays and fades out in place; the others
  close up. -->
<ul {...$$restProps} class={classes}>
  {#each $toastList as { id, icon, message, type } (id)}
    <li
      in:messageIn|global
      out:messageOut|global
      animate:flip={closeUp()}
      class="dusk-toast__item"
    >
      {#if icon}
        <span
          class={`dusk-toast__item-icon-wrapper dusk-toast__item-icon-wrapper--${type}`}
        >
          <Icon className="dusk-toast__item-icon" path={icon} size="default" />
        </span>
      {/if}
      <span class="dusk-toast__item-message">
        {message}
      </span>
    </li>
  {/each}
</ul>

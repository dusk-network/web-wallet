<svelte:options immutable={true} />

<script>
  import { mdiCheckDecagramOutline } from "@mdi/js";

  import { makeClassName } from "@duskit/string";
  import { Icon, Suspense } from "@duskit/components";
  import { ErrorAlert } from "$lib/dusk/components";

  import { AppAnchorButton } from "..";

  /** @type {string|undefined} */
  export let className = undefined;

  /** What it waits for: the hash of what it sent. */
  /** @type {Promise<string>} */
  export let operation;

  /**
   * The hash `operation` resolved with: Suspense's slot doesn't carry its
   * type.
   *
   * @param {unknown} result
   */
  const hashOf = (result) => /** @type {string} */ (result);

  /** @type {string} */
  export let errorMessage = "Operation failed";

  /**
   * What an error means, in a sentence that says what to do, and the
   * heading over it where it isn't `errorMessage`: none by default.
   *
   * @type {((error: Error) => { heading?: string, icon?: string, sentence: string }) | undefined}
   */
  export let describeError = undefined;

  /** @type {Function|undefined} */
  export let onBeforeLeave = undefined;

  /** What it waits for, in words shown with the throbber. */
  export let pendingMessage = "Loading…";

  /** @type {string} */
  export let successMessage = "Operation completed";

  function handleGoHomeClick() {
    onBeforeLeave && onBeforeLeave();
  }

  $: classes = makeClassName(["operation-result", className]);
</script>

<Suspense className={classes} gap="large" {pendingMessage} waitFor={operation}>
  <svelte:fragment slot="success-content" let:result>
    <!-- Without a message, what's shown says it all. -->
    {#if successMessage}
      <Icon path={mdiCheckDecagramOutline} size="large" />
      <b>{successMessage}</b>
    {/if}
    <slot name="success-content" result={hashOf(result)} />
    <AppAnchorButton
      href="/dashboard"
      on:click={handleGoHomeClick}
      variant="secondary"
      text="Home"
    />
  </svelte:fragment>
  <svelte:fragment slot="error-content" let:error>
    {@const described = describeError?.(error)}
    <ErrorAlert
      className="dusk-suspense__error"
      description={described?.sentence}
      {error}
      icon={described?.icon}
      summary={described?.heading ?? errorMessage}
    />
    <slot name="error-actions" {error} />
    <AppAnchorButton
      href="/dashboard"
      on:click={handleGoHomeClick}
      text="Home"
      variant="secondary"
    />
  </svelte:fragment>
</Suspense>

<style lang="postcss">
  :global {
    .operation-result {
      padding: 1.5em 0;

      .dusk-anchor-button,
      .dusk-button {
        width: 100%;
      }
    }

    /* A phone on its side: what follows the result above the fold. */
    @media (max-height: 30rem) {
      .operation-result {
        padding: 0.5em 0;
      }
    }
  }
</style>

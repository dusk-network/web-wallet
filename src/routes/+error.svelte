<svelte:options immutable={true} />

<script>
  import { page } from "$app/state";
  import { AppAnchorButton } from "#lib/components/index.js";
  import { WelcomeShell } from "#lib/containers/Shell/index.js";

  const { error, status } = page;
</script>

<WelcomeShell>
  <section class="error-message">
    <h2>Error - {status}</h2>
    <p>{error?.message ?? ""}</p>
    <AppAnchorButton
      className="error-message__home"
      data-sveltekit-replacestate
      href="/"
      text="Home"
    />
  </section>
</WelcomeShell>

<style lang="postcss">
  .error-message {
    display: flex;
    flex: 1;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 0.5em;
    width: 100%;
  }

  :global(.error-message__home) {
    margin-top: 0.5em;
  }
</style>

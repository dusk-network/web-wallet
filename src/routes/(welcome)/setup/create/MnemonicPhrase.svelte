<script>
  /**
   * The recovery words, to write down: hidden the moment the page is
   * (onPageHidden), until Show words. On a phone (touchOnly), they show only
   * while Hold to show words is held, under them, never at rest: its app
   * switcher can keep a picture of the page as it's left.
   */
  import { onMount } from "svelte";
  import { randomUUID } from "@duskit/string";

  import { Button } from "@duskit/components";
  import { Words } from "#lib/dusk/components/index.js";
  import { HoldToShow } from "#lib/components/index.js";
  import { WarningCard } from "#lib/containers/Cards/index.js";
  import onPageHidden from "#lib/security/onPageHidden.js";
  import { touchOnly } from "#lib/security/touchOnly.js";
  import { generateMnemonic } from "#lib/wallet/index.js";

  /** @type {string[]} */
  export let mnemonicPhrase;

  /** What each word shows as while they're hidden. */
  const HIDDEN_WORD = "•••••";

  /** Whether the words are hidden, as the page was: until Show words. */
  let isHidden = false;

  /** Whether Hold to show words is held, on a phone. */
  let isHeld = false;

  /** The words', which Hold to show words shows. */
  const wordsId = `${randomUUID()}-words`;

  if (mnemonicPhrase.length === 0) {
    mnemonicPhrase = generateMnemonic().split(" ");
  }

  onMount(() =>
    onPageHidden(() => {
      isHidden = true;
    }),
  );

  $: isMasked = $touchOnly ? !isHeld : isHidden;
  $: shown = isMasked ? mnemonicPhrase.map(() => HIDDEN_WORD) : mnemonicPhrase;
</script>

<WarningCard heading="Keep it safe">
  <p class="mnemonic-card__notice">
    Please make sure to write your phrase down and save it in a secure location.
    Make sure no one can see your screen.
  </p>
  <Words id={wordsId} words={shown} />
  {#if $touchOnly}
    <HoldToShow
      bind:held={isHeld}
      className="mnemonic-card__show"
      controls={wordsId}
    />
  {:else if isHidden}
    <Button
      className="mnemonic-card__show"
      on:click={() => {
        isHidden = false;
      }}
      text="Show words"
      variant="secondary"
    />
  {/if}
</WarningCard>

<style lang="postcss">
  .mnemonic-card__notice {
    margin-bottom: 0.5em;
  }

  :global(.mnemonic-card__show) {
    margin-top: 0.5em;
  }
</style>

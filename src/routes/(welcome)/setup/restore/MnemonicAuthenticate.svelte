<script>
  import { MnemonicInput } from "#lib/components/index.js";
  import { IconHeadingCard } from "#lib/containers/Cards/index.js";

  /** @type {boolean} */
  export let isValid = false;

  /** @type {string[]} */
  export let enteredMnemonicPhrase = [];

  // The words the boxes start with: the phrase typed to unlock, if any.
  const initialWords = enteredMnemonicPhrase;

  /** @type {string} */
  let mnemonic = enteredMnemonicPhrase.join(" ").trim();

  $: enteredMnemonicPhrase = mnemonic ? mnemonic.split(" ") : [];
</script>

<IconHeadingCard gap="medium" heading="Recovery phrase">
  <MnemonicInput bind:isValid bind:mnemonic {initialWords} />
</IconHeadingCard>

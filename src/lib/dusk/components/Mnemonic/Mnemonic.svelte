<script>
  import { mdiAlertOutline, mdiContentPaste, mdiRedoVariant } from "@mdi/js";
  import { wordlist as enDictionary } from "@scure/bip39/wordlists/english.js";

  import { Button, Textbox } from "@duskit/components";
  import { Words } from "#lib/dusk/components/index.js";
  import { makeClassName } from "@duskit/string";
  import { findFirstNMatches } from "#lib/dusk/array/index.js";
  import { toast } from "#lib/dusk/components/Toast/store.js";

  /** @type {MnemonicType} */
  export let type;

  /** @type {string|undefined} */
  export let className = undefined;

  /** @type {number} */
  export let wordLimit = 12;

  /** @type {string[]} */
  export let mnemonicPhrase = [];

  /** @type {string[]} */
  export let enteredMnemonicPhrase = [];

  /** @type {number} */
  let currentIndex = 0;

  /** @type {string} */
  let currentInput = "";

  /** @type {Textbox<"text">} */
  let textboxElement;

  let enteredWordIndex = Array(wordLimit).fill("");

  const isPrefilledValidation =
    type === "validate" && enteredMnemonicPhrase.some((word) => word !== "");

  if (type === "authenticate" || enteredMnemonicPhrase.length === 0) {
    enteredMnemonicPhrase = Array.from(
      { length: wordLimit },
      (_, index) => enteredMnemonicPhrase[index] ?? "",
    );
  }

  if (type === "authenticate") {
    currentIndex = enteredMnemonicPhrase.indexOf("");
    if (currentIndex === -1) currentIndex = wordLimit;
    enteredWordIndex = enteredMnemonicPhrase.map((word, index) =>
      word ? String(index) : "",
    );
  }

  /**
   * @param {string} word
   * @param {string} index
   */
  function updateEnteredPhrase(word, index) {
    enteredMnemonicPhrase[currentIndex] = word;
    enteredWordIndex[currentIndex] = index;
    currentInput = "";
    currentIndex++;

    // enteredMnemonicPhrase = enteredMnemonicPhrase.slice();
    // enteredWordIndex = enteredWordIndex.slice();

    if (type === "authenticate") {
      focusWordTextboxInput();
    }
  }

  /**
   * Prevents non-alphabetical characters from being entered
   * and auto-selects the first suggestion on Enter
   * if there is only one word available
   * @param {KeyboardEvent} event
   * @param {string} index
   */
  function handleKeyDownOnAuthenticateTextbox(event, index) {
    const isAlphabetical = /^[a-zA-Z]+$/;

    if (!isAlphabetical.test(event.key)) {
      event.preventDefault();
      toast(
        "error",
        "Only alphabetical characters are allowed",
        mdiAlertOutline,
      );
      return;
    }

    if (event.key === "Enter" && suggestions[0] === currentInput) {
      updateEnteredPhrase(suggestions[0], index);
    }
  }

  // @ts-ignore
  function handleWordButtonClick(event, index) {
    updateEnteredPhrase(event.currentTarget.dataset.value, index);
  }

  function focusWordTextboxInput() {
    textboxElement?.focus();
  }

  function undoLastWord() {
    if (currentIndex === 0) {
      return;
    }

    currentIndex--;
    enteredMnemonicPhrase[currentIndex] = "";
    enteredWordIndex[currentIndex] = "";
  }

  const pasteMnemonic = () => {
    navigator.clipboard
      .readText()
      .then((data) => {
        const sanitizedData = data.replace(/[^a-zA-Z\s]/g, "").toLowerCase();
        const words = sanitizedData.trim().split(/\s+/);

        if (words.length !== 12) {
          throw Error("Recovery phrase is not valid");
        }

        currentIndex = 0;
        words.forEach((word) => {
          updateEnteredPhrase(word, currentIndex.toString());
        });
      })
      .catch((err) => {
        if (err.name === "NotAllowedError") {
          toast("error", "Clipboard access denied", mdiAlertOutline);
        } else {
          toast("error", err.message, mdiAlertOutline);
        }
      });
  };

  const shouldShowPaste =
    "clipboard" in navigator &&
    typeof navigator.clipboard.readText === "function";

  $: classes = makeClassName(["dusk-mnemonic", className]);
  $: suggestions =
    currentInput &&
    findFirstNMatches(enDictionary, currentInput.toLowerCase(), 3);

  /**
   * HACK: Workaround for Svelte 5 reactivity changes.
   * The original code mutates array elements directly by index (e.g., arr[i] = val).
   * While Svelte 4 detected this automatically, Svelte 5 relies on strict reference
   * equality (`===`) under the hood, even in legacy mode. Since mutating by index
   * doesn't change the array's memory address, the UI fails to update.
   * Calling `.slice()` forces the creation of a new array reference, triggering the re-render.
   * This is a temporary band-aid for poorly structured state management and should be
   * removed once the component is properly rewritten using Svelte 5 runes.
   */
  $: {
    enteredMnemonicPhrase = enteredMnemonicPhrase.slice();
    enteredWordIndex = enteredWordIndex.slice();
  }
</script>

<div {...$$restProps} class={classes}>
  {#if !isPrefilledValidation}
    <div class="dusk-mnemonic__actions-wrapper">
      {#if type === "authenticate" && shouldShowPaste}
        <Button
          icon={{ path: mdiContentPaste }}
          text="Paste recovery phrase"
          variant="secondary"
          on:click={pasteMnemonic}
        />
      {/if}
      <Button
        disabled={!currentIndex}
        on:click={undoLastWord}
        icon={{ path: mdiRedoVariant }}
        text="Undo"
        variant="secondary"
      />
    </div>
  {/if}

  <Words words={enteredMnemonicPhrase} />

  {#if !isPrefilledValidation}
    <div
      class={type === "authenticate"
        ? "dusk-mnemonic__authenticate-actions-wrapper"
        : "dusk-mnemonic__validate-actions-wrapper"}
    >
      {#if type === "authenticate" && enteredWordIndex.includes("")}
        <Textbox
          placeholder={`Enter word ${currentIndex + 1}`}
          bind:this={textboxElement}
          on:keydown={(e) =>
            handleKeyDownOnAuthenticateTextbox(e, currentIndex.toString())}
          maxlength={8}
          type="text"
          bind:value={currentInput}
        />
        {#if suggestions.length}
          <div class="dusk-mnemonic__suggestions-wrapper">
            {#each suggestions as suggestion, index (`${suggestion}-${index}`)}
              <Button
                variant="secondary"
                text={suggestion}
                data-value={suggestion}
                on:click={handleWordButtonClick}
                tabindex={0}
              />
            {/each}
          </div>
        {/if}
      {:else}
        {#each mnemonicPhrase as word, index (`${word}-${index}`)}
          <Button
            variant="secondary"
            text={word}
            data-value={word}
            disabled={enteredWordIndex.includes(index.toString())}
            on:click={(e) => handleWordButtonClick(e, index.toString())}
          />
        {/each}
      {/if}
    </div>
  {/if}
</div>

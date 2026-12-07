<script>
  import { getContext } from "svelte";
  import { Button, Stepper } from "@duskit/components";
  import { CONFIRM_DELAY } from "#lib/dusk/motion/index.js";
  import { mdiArrowLeft, mdiArrowRight } from "@mdi/js";

  import { AppAnchorButton } from "#lib/components/index.js";

  /** @type {Number} */
  export let step;
  export let key;

  /** @type {Boolean} */
  export let showStepper = false;
  export let showNavigation = true;

  export let hideBackButton = false;

  /** @type {WizardButtonProps | Undefined} */
  export let backButton = undefined;

  /** @type {WizardButtonProps | Undefined} */
  export let nextButton = undefined;

  const wizardStore = getContext(key);

  $: ({ stepsCount, currentStep } = $wizardStore);

  /**
   * Temporary measure to have a DOM event
   * that bubbles up and can be listened from
   * any parent.
   *
   * @param {Event} evt
   */
  function dispatchStepChange(evt) {
    const stepChangeEvent = new CustomEvent("wizardstepchange", {
      bubbles: true,
      detail: { step: currentStep, stepsCount },
    });

    // @ts-ignore
    evt.currentTarget?.closest(".dusk-wizard")?.dispatchEvent(stepChangeEvent);
  }

  /** @param {Event} evt */
  function handleBack(evt) {
    backButton?.action?.();
    wizardStore.decrementStep();
    dispatchStepChange(evt);
  }

  /** @param {Event} evt */
  function handleNext(evt) {
    nextButton?.action?.();
    wizardStore.incrementStep();
    dispatchStepChange(evt);
  }

  /**
   * Moves on as the Next button does, unless it is disabled or a link.
   *
   * @param {Event} evt An event on an element of the step.
   */
  export function next(evt) {
    if (
      step === currentStep &&
      !nextButton?.isAnchor &&
      !getButtonProps(nextButton, "Next", mdiArrowRight, true).disabled
    ) {
      handleNext(evt);
    }
  }

  /**
   * Moves back as the Back button does, for what takes its place on the step.
   *
   * @param {Event} evt An event on an element of the step.
   */
  export function back(evt) {
    if (step === currentStep) {
      handleBack(evt);
    }
  }

  /**
   * Returns the icon for the wizard button
   * It can be:
   * – The default icon for the
   * wizard button ("back" or "next"), based on the button,
   * if no icon is provided
   * – No icon at all, if the icon prop is set to "null"
   * - A custom icon, provided by the user
   * @param {WizardButtonProps | Undefined} buttonProps
   * @param {String} defaultIconPath
   * @param {Boolean} isNextButton
   * @returns {IconProp | Undefined}
   */
  function getButtonIcon(buttonProps, defaultIconPath, isNextButton) {
    if (buttonProps?.icon === null) {
      return undefined;
    }

    return (
      buttonProps?.icon ?? {
        path: defaultIconPath,
        position: isNextButton ? "after" : "before",
      }
    );
  }

  /**
   * Returns the common props for the wizard buttons: Next primary, as a
   * flow's way on is in the wallet, and Back secondary.
   * @param {WizardButtonProps | Undefined} wizardButtonProps
   * @param {String} defaultLabel
   * @param {String} defaultIconPath
   */
  function getButtonProps(
    wizardButtonProps,
    defaultLabel,
    defaultIconPath,
    isNextButton = false,
  ) {
    const stepCondition = isNextButton
      ? currentStep + 1 === stepsCount
      : currentStep === 0;

    return {
      disabled: wizardButtonProps?.disabled ?? stepCondition,
      icon: getButtonIcon(wizardButtonProps, defaultIconPath, isNextButton),
      text: wizardButtonProps?.label ?? defaultLabel,
      variant:
        wizardButtonProps?.variant ?? (isNextButton ? "primary" : "secondary"),
    };
  }
</script>

{#if step === currentStep}
  <slot name="heading" />
  {#if showStepper}
    <Stepper steps={stepsCount} activeStep={currentStep} />
  {/if}
  <slot />

  {#if showNavigation}
    <slot name="navigation">
      <div class="dusk-wizard__step-navigation">
        {#if !hideBackButton}
          {#if backButton?.isAnchor}
            <AppAnchorButton
              {...getButtonProps(backButton, "Back", mdiArrowLeft)}
              href={backButton?.href ?? "#"}
              on:click={dispatchStepChange}
            />
          {:else}
            <Button
              {...getButtonProps(backButton, "Back", mdiArrowLeft)}
              on:click={handleBack}
            />
          {/if}
        {/if}

        {#if nextButton?.isAnchor}
          <AppAnchorButton
            {...getButtonProps(nextButton, "Next", mdiArrowRight, true)}
            href={nextButton?.href ?? "#"}
            on:click={dispatchStepChange}
          />
        {:else}
          <Button
            {...getButtonProps(nextButton, "Next", mdiArrowRight, true)}
            confirmDelay={nextButton?.confirm ? CONFIRM_DELAY : 0}
            on:click={handleNext}
          />
        {/if}
      </div>
    </slot>
  {/if}
{/if}

type IconProp = {
  path: string;
  position?: "after" | "before";
};

type WizardButtonProps = {
  isAnchor?: boolean;
  href?: string;
  disabled?: boolean;
  icon?: IconProp | null;
  variant?: "primary" | "secondary" | "tertiary";
  label?: string;
  action?: () => void;
  /** It sends, stakes, signs or approves: see Button's `confirmDelay`. */
  confirm?: boolean;
};

type SelectOption = {
  disabled?: boolean;
  label?: string;
  value: string;
};

type MnemonicType = "authenticate" | "validate";

type ToastType = "error" | "info" | "success" | "warning";

type ToastItem = {
  icon?: string;
  id: string;
  message: string;
  type: ToastType;
};

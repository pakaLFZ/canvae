/**
 * The second row the four sibling apps share, as a JSX element. The files
 * beside this one are copied from adnotae-ui and never edited here
 * (its ADOPT.md says how).
 */
import type { DetailedHTMLProps, HTMLAttributes } from "react";
import type { AdnotaeOption } from "./adnotae-ui";

export interface SharedOptions {
  label: string;
  items: AdnotaeOption[];
  /** Whether there is something to send. */
  send: boolean | null;
}

interface OptionsProps extends DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> {
  shown: SharedOptions | null;
  "onadnotae-option"?: (event: CustomEvent<{ name: string; value: string | number }>) => void;
  "onadnotae-press"?: (event: CustomEvent<{ name: string }>) => void;
  "onadnotae-send-now"?: () => void;
  "onadnotae-finish"?: () => void;
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "adnotae-options": OptionsProps;
    }
  }
}

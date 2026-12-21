import type { RefColor } from "@/bindings";

/**
 * The ten list colours as static Tailwind classes (they must appear literally for the scanner), bound to the
 * `--liste-<c>` / `--liste-<c>-fond` tokens: light and dark come from the token values (design/README.md « Status badge »).
 * `mark` is the `check` drawn on a dot, in the colour's `-fond` (the current swatch of the #44 colour popover).
 */
export const LIST_PALETTE: Record<RefColor, { dot: string; badge: string; mark: string }> = {
  bordeaux: {
    dot: "bg-liste-bordeaux",
    badge: "border-liste-bordeaux bg-liste-bordeaux-fond text-liste-bordeaux",
    mark: "text-liste-bordeaux-fond",
  },
  rouille: {
    dot: "bg-liste-rouille",
    badge: "border-liste-rouille bg-liste-rouille-fond text-liste-rouille",
    mark: "text-liste-rouille-fond",
  },
  ocre: {
    dot: "bg-liste-ocre",
    badge: "border-liste-ocre bg-liste-ocre-fond text-liste-ocre",
    mark: "text-liste-ocre-fond",
  },
  olive: {
    dot: "bg-liste-olive",
    badge: "border-liste-olive bg-liste-olive-fond text-liste-olive",
    mark: "text-liste-olive-fond",
  },
  sauge: {
    dot: "bg-liste-sauge",
    badge: "border-liste-sauge bg-liste-sauge-fond text-liste-sauge",
    mark: "text-liste-sauge-fond",
  },
  pin: {
    dot: "bg-liste-pin",
    badge: "border-liste-pin bg-liste-pin-fond text-liste-pin",
    mark: "text-liste-pin-fond",
  },
  ardoise: {
    dot: "bg-liste-ardoise",
    badge: "border-liste-ardoise bg-liste-ardoise-fond text-liste-ardoise",
    mark: "text-liste-ardoise-fond",
  },
  indigo: {
    dot: "bg-liste-indigo",
    badge: "border-liste-indigo bg-liste-indigo-fond text-liste-indigo",
    mark: "text-liste-indigo-fond",
  },
  prune: {
    dot: "bg-liste-prune",
    badge: "border-liste-prune bg-liste-prune-fond text-liste-prune",
    mark: "text-liste-prune-fond",
  },
  taupe: {
    dot: "bg-liste-taupe",
    badge: "border-liste-taupe bg-liste-taupe-fond text-liste-taupe",
    mark: "text-liste-taupe-fond",
  },
};

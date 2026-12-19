import type { RefColor } from "@/bindings";

/**
 * The ten list colours as static Tailwind classes (they must appear literally for the scanner), bound to the
 * `--liste-<c>` / `--liste-<c>-fond` tokens: light and dark come from the token values (design/README.md « Status badge »).
 */
export const LIST_PALETTE: Record<RefColor, { dot: string; badge: string }> = {
  bordeaux: { dot: "bg-liste-bordeaux", badge: "border-liste-bordeaux bg-liste-bordeaux-fond text-liste-bordeaux" },
  rouille: { dot: "bg-liste-rouille", badge: "border-liste-rouille bg-liste-rouille-fond text-liste-rouille" },
  ocre: { dot: "bg-liste-ocre", badge: "border-liste-ocre bg-liste-ocre-fond text-liste-ocre" },
  olive: { dot: "bg-liste-olive", badge: "border-liste-olive bg-liste-olive-fond text-liste-olive" },
  sauge: { dot: "bg-liste-sauge", badge: "border-liste-sauge bg-liste-sauge-fond text-liste-sauge" },
  pin: { dot: "bg-liste-pin", badge: "border-liste-pin bg-liste-pin-fond text-liste-pin" },
  ardoise: { dot: "bg-liste-ardoise", badge: "border-liste-ardoise bg-liste-ardoise-fond text-liste-ardoise" },
  indigo: { dot: "bg-liste-indigo", badge: "border-liste-indigo bg-liste-indigo-fond text-liste-indigo" },
  prune: { dot: "bg-liste-prune", badge: "border-liste-prune bg-liste-prune-fond text-liste-prune" },
  taupe: { dot: "bg-liste-taupe", badge: "border-liste-taupe bg-liste-taupe-fond text-liste-taupe" },
};

import { createLucideIcon } from "lucide-react";

/** A matter (SPEC §8.1): `brand/glyphs/matter.svg`, drawn on the Lucide grid. A test keeps the two in step. */
export const MatterIcon = createLucideIcon("matter", [
  [
    "path",
    {
      d: "M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z",
      key: "folder",
    },
  ],
  ["path", { d: "M12 10v7", key: "post" }],
  ["path", { d: "M7 14.5V10h10v4.5", key: "beam" }],
  ["path", { d: "M5.5 14.5h3", key: "left-pan" }],
  ["path", { d: "M15.5 14.5h3", key: "right-pan" }],
]);

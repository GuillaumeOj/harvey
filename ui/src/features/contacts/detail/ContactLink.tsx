import { Link } from "@tanstack/react-router";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import type { ContactEntity } from "../keys";
import { ENTITY } from "./entity";

/** The name of a person or a company, which leads to its page. */
export function ContactLink({ entity, id, name }: { entity: ContactEntity; id: string; name: string }) {
  return (
    <Link
      to={ENTITY[entity].page}
      params={{ id }}
      className={cn(
        "corps min-w-0 rounded-(--rayon-petit) wrap-anywhere text-primary underline hover:decoration-2",
        FOCUS_RING,
      )}
    >
      {name}
    </Link>
  );
}

import { useNavigate, useRouter } from "@tanstack/react-router";
import { focusMainHeading } from "@/app/shell/focusHeading";
import { ENTITY } from "../detail/entity";
import type { RecordRef } from "../keys";

/**
 * Goes to the page of a record, once a modal has closed: the page being left may ask first, and the shell focuses the
 * new page's heading.
 */
export function useOpenRecord(): (ref: RecordRef) => void {
  const navigate = useNavigate();
  const router = useRouter();
  return ({ entity, id }) => {
    const from = router.state.location.pathname;
    const to = { to: ENTITY[entity].page, params: { id } } as const;
    // Already there: nothing navigates, so nothing would take the focus.
    if (router.buildLocation(to).pathname === from) focusMainHeading();
    else void navigate(to);
  };
}

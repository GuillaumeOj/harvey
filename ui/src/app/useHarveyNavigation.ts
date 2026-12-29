import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";
import type { HarveyEntity, NavigationTarget } from "@/bindings";
import { appErrorOf } from "@/lib/errors";
import { commands, events, listenWhileActive, unwrap } from "@/lib/ipc";
import { isModalOpen, onModalsClosed } from "./shortcuts";

/** Where each entity of a `harvey://` link is shown; a new entity does not compile until it has a route. */
const ENTITY_ROUTES = {
  person: "/personnes/$id",
  company: "/societes/$id",
  client: "/clients/$id",
  matter: "/dossiers/$id",
} as const satisfies Record<HarveyEntity, string>;

/**
 * Shows the page a `harvey://` link asked for (#48). Rust keeps the target: it is taken when the listener is live
 * (cold start, onboarding, a rebuilt window), on each `navigation_requested` and when the last modal closes. Never
 * behind an open modal, which could throw away what the user typed. Mounted once, in `AppShell`.
 */
export function useHarveyNavigation(): void {
  const navigate = useNavigate();
  const goTo = useEffectEvent(({ entity, id }: NavigationTarget) => {
    void navigate({ to: ENTITY_ROUTES[entity], params: { id } });
  });

  useEffect(() => {
    // Taken but not shown yet: a modal opened while Rust was answering.
    let held: NavigationTarget | null = null;

    const show = () => {
      if (!held || isModalOpen()) return;
      goTo(held);
      held = null;
    };

    const take = async () => {
      if (isModalOpen()) return;
      try {
        held = (await unwrap(commands.navigationTake())) ?? held;
      } catch (error) {
        console.warn(`navigation_take: ${appErrorOf(error)?.kind ?? "internal"}`);
      }
      show();
    };

    const retake = () => void take();
    const offModals = onModalsClosed(retake);
    const offEvent = listenWhileActive(events.navigationRequested, "navigation-requested", retake, retake);
    return () => {
      offModals();
      offEvent();
    };
  }, []);
}

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { commands, type LoginItemStatus } from "@/bindings";
import { useAnnounce } from "@/components/ui-kit/announce";
import { useSavedFeedback } from "@/components/ui-kit/SavedFeedback";
import { t } from "@/i18n";
import { formatAppError } from "@/lib/errors";
import { type IpcError, unwrap } from "@/lib/ipc";
import { useWindowReturn } from "@/lib/query/useWindowReturn";
import { showsErrorBlock } from "../loading";

export const LOGIN_ITEM_KEY = ["login_item_status"] as const;
/** A change quicker than this shows nothing (ux §2.1). */
export const BUSY_VISIBLE_AFTER_MS = 300;

export type LoginItemError =
  /** A call failed, or ended in another state than asked. */
  | { kind: "failed"; message: string }
  /** Turning on ended in `not_found`. */
  | { kind: "not_found"; message: string };

const isOff = (status: LoginItemStatus) => status === "not_registered" || status === "not_found";

const read = () => unwrap(commands.loginItemStatus());

/**
 * For every read of the status: macOS owns the value, so none is kept from an earlier visit. `fetchQuery` needs them
 * too: query-core keeps the largest `gcTime` it was ever given, and its default is 5 minutes.
 */
const STATUS_QUERY = { queryKey: LOGIN_ITEM_KEY, queryFn: read, gcTime: 0, staleTime: 0 };

/**
 * The login item of this Mac: the status, read again each time the window comes back (the user approves it in System
 * Settings), and the change, never optimistic.
 */
export function useLoginItem() {
  const client = useQueryClient();
  const announce = useAnnounce();
  const { saved, showSaved, clearSaved } = useSavedFeedback();
  const query = useQuery<LoginItemStatus, IpcError>({
    ...STATUS_QUERY,
    throwOnError: (error, q) => showsErrorBlock(error) && q.state.data === undefined,
  });
  /** A change is running; `slow` once it has lasted long enough to show. */
  const [pending, setPending] = useState<"busy" | "slow" | null>(null);
  const [error, setError] = useState<LoginItemError | null>(null);
  const busyRef = useRef(false);
  const slowTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mounted = useRef(true);
  /** The last status taken into account: what a new one is compared with. */
  const seen = useRef<LoginItemStatus | undefined>(undefined);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(slowTimer.current);
    };
  }, []);

  const announceApproval = () =>
    announce(`${t("settings.startup.approval.title")}. ${t("settings.startup.approval.body")}`);

  // A status that changes outside a change of the switch, whoever read it: the focus read, or another refetch (the
  // window invalidates every query after a maintenance or on « Réessayer »). `setEnabled` reports its own result.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on a new status only.
  useEffect(() => {
    const next = query.data;
    if (busyRef.current || next === undefined) return;
    const previous = seen.current;
    seen.current = next;
    if (previous === undefined || next === previous) return;
    setError(null);
    clearSaved();
    if (next === "requires_approval") announceApproval();
    else if (next === "enabled") announce(t("settings.startup.announce.enabled"));
    else if (isOff(next) && !isOff(previous)) announce(t("settings.startup.announce.disabled"));
  }, [query.data]);

  useWindowReturn(() => {
    if (busyRef.current || query.data === undefined) return;
    // A change that starts meanwhile cancels this read, so it cannot overwrite the result. A failed one keeps the
    // last state and says nothing.
    client.fetchQuery(STATUS_QUERY).catch(() => {});
  });

  const setEnabled = async (enabled: boolean) => {
    const previous = seen.current;
    if (busyRef.current || previous === undefined || previous === "unavailable") return;
    busyRef.current = true;
    setPending("busy");
    setError(null);
    clearSaved();
    slowTimer.current = setTimeout(() => setPending("slow"), BUSY_VISIBLE_AFTER_MS);
    await client.cancelQueries({ queryKey: LOGIN_ITEM_KEY });

    let next: LoginItemStatus;
    let failure: string | null = null;
    try {
      next = await unwrap(commands.loginItemSet(enabled));
    } catch (e) {
      failure = formatAppError(e);
      next = await read().catch(() => previous);
    }
    if (mounted.current) await client.cancelQueries({ queryKey: LOGIN_ITEM_KEY });
    // The section was left: writing would rebuild the query with the default `gcTime`. A section opened again reads.
    if (!mounted.current) return void client.invalidateQueries({ queryKey: LOGIN_ITEM_KEY });
    client.setQueryData(LOGIN_ITEM_KEY, next);

    clearTimeout(slowTimer.current);
    busyRef.current = false;
    seen.current = next;
    setPending(null);

    const asked = enabled ? next === "enabled" : isOff(next);
    if (next === "requires_approval" && previous !== next) announceApproval();
    if (failure !== null) {
      setError({ kind: "failed", message: failure });
    } else if (asked) {
      showSaved();
      announce(t("settings.saved_announce", { label: t("settings.startup.login.label") }));
    } else if (enabled && next === "not_found") {
      setError({ kind: "not_found", message: t("settings.startup.not_found") });
      announce(t("settings.startup.not_found"));
    } else if (next !== "unavailable" && !(enabled && next === "requires_approval")) {
      setError({ kind: "failed", message: t("error.login_item_failed") });
    }
  };

  const openSettings = () =>
    unwrap(commands.loginItemOpenSettings()).catch((e: unknown) => {
      if (mounted.current) setError({ kind: "failed", message: formatAppError(e) });
    });

  return {
    status: query.data,
    busy: pending !== null,
    slow: pending === "slow",
    saved,
    error,
    setEnabled,
    openSettings,
  };
}

import { formatAppError } from "@/lib/errors";
import { toast } from "./store";

/** The failure of an action that has no form or notice of its own. */
export const toastError = (error: unknown): void => void toast.error(formatAppError(error));

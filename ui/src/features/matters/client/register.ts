import { registerClientTab } from "../../clients";
import { ClientMattersTab } from "./ClientMattersTab";

export function registerClientMattersTab(): () => void {
  return registerClientTab({ id: "dossiers", component: ClientMattersTab });
}

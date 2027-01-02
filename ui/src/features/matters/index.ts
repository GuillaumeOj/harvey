/** Matters (#73). Importing the feature registers its quick-create modal and its `@` search source. */
import { registerMentionSource } from "@/components/editor/mentions/provider";
import { registerClientMattersTab } from "./client/register";
import { registerMatterModal } from "./create/register";
import { registerPinButton } from "./detail/PinButton";
import { registerPartiesTab } from "./detail/partiesTab";
import { registerSummaryTab } from "./detail/summary";
import { registerDuplicateMatter } from "./duplicate/register";
import { matterMentionSource } from "./mentions";

registerMentionSource(matterMentionSource);
registerMatterModal();
registerSummaryTab();
registerPartiesTab();
registerPinButton();
registerClientMattersTab();
registerDuplicateMatter();

/** Persons and companies (#58). Importing the feature registers its quick-create modals and `@` search sources. */
import { registerMentionSource } from "@/components/editor/mentions/provider";
import { registerContactModals } from "./create/register";
import { companyMentionSource, personMentionSource } from "./mentions";

registerMentionSource(personMentionSource);
registerMentionSource(companyMentionSource);
registerContactModals();

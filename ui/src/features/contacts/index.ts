/** Persons and companies (#58). Importing the feature registers its `@` search sources. */
import { registerMentionSource } from "@/components/editor/mentions/provider";
import { companyMentionSource, personMentionSource } from "./mentions";

registerMentionSource(personMentionSource);
registerMentionSource(companyMentionSource);

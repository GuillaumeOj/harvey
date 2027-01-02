/** Matters (#73). Importing the feature registers its `@` search source. */
import { registerMentionSource } from "@/components/editor/mentions/provider";
import { matterMentionSource } from "./mentions";

registerMentionSource(matterMentionSource);

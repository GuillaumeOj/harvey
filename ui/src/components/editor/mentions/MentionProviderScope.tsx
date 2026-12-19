import { createContext, type ReactNode, useContext } from "react";
import { defaultMentionProvider, type MentionProvider } from "./provider";

const MentionProviderContext = createContext<MentionProvider | null>(null);

/**
 * Injects the provider the editors below use; without a scope they use the default provider. The resolution cache key
 * leaves the provider out (api-contract §4): in tests and stories, give each provider its own `QueryClient`.
 */
export function MentionProviderScope({ provider, children }: { provider: MentionProvider; children: ReactNode }) {
  return <MentionProviderContext.Provider value={provider}>{children}</MentionProviderContext.Provider>;
}

export function useMentionProvider(): MentionProvider {
  return useContext(MentionProviderContext) ?? defaultMentionProvider;
}

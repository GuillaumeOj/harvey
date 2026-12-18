import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { SETTINGS_WINDOW_COMMANDS, SettingsCommandsProvider } from "@/lib/settings";

/** Renders `ui` under the settings window's providers, with a client that does not retry. */
export function renderSettings(
  ui: ReactElement,
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  const wrap = (children: ReactElement) => (
    <QueryClientProvider client={client}>
      <SettingsCommandsProvider commands={SETTINGS_WINDOW_COMMANDS}>{children}</SettingsCommandsProvider>
    </QueryClientProvider>
  );
  const view = render(wrap(ui));
  return { client, ...view, rerender: (next: ReactElement) => view.rerender(wrap(next)) };
}

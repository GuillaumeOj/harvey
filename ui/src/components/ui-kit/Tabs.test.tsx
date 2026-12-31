import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { useState } from "react";
import { expect, it } from "vitest";
import { TabList, TabPanel } from "./Tabs";

const TABS = [
  { id: "a", label: "Un" },
  { id: "b", label: "Deux" },
  { id: "c", label: "Trois" },
] as const;

function Example() {
  const [tab, setTab] = useState<"a" | "b" | "c">("a");
  return (
    <main>
      <TabList label="Sections" idPrefix="x" tabs={TABS} value={tab} onChange={setTab} />
      <TabPanel idPrefix="x" value={tab} focusable>
        {tab}
      </TabPanel>
    </main>
  );
}

it("is one stop: the arrows wrap, Home and End jump, each shows its panel", async () => {
  const user = userEvent.setup();
  render(<Example />);
  const shows = (label: string, content: string) => {
    expect(screen.getByRole("tab", { name: label })).toHaveFocus();
    expect(screen.getByRole("tab", { name: label })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: label })).toHaveTextContent(content);
  };
  await user.tab();
  shows("Un", "a");
  await user.keyboard("{ArrowLeft}");
  shows("Trois", "c");
  await user.keyboard("{ArrowRight}");
  shows("Un", "a");
  await user.keyboard("{End}");
  shows("Trois", "c");
  await user.keyboard("{Home}");
  shows("Un", "a");
  await user.keyboard("{Meta>}{ArrowRight}{/Meta}x");
  shows("Un", "a");
  await user.click(screen.getByRole("tab", { name: "Deux" }));
  shows("Deux", "b");
  await user.tab();
  expect(screen.getByRole("tabpanel")).toHaveFocus();
  expect((await axe.run(document.body, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
});

import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderInRouter } from "../testing";
import { CardFooter, DashboardCard, spanClasses } from "./DashboardCard";
import { KpiBand, KpiTile } from "./KpiBand";
import { StatusChip, StatusChips } from "./StatusChips";
import { StripCell, StripFigure, StripNote, TimeStrip } from "./TimeStrip";

describe("DashboardCard", () => {
  it("draws the loading bars by width and hides « Voir tout » while loading", async () => {
    const { container } = await renderInRouter(
      <>
        <DashboardCard title="Un" state="loading" seeAll={{ to: "/agenda" }} />
        <DashboardCard title="Deux" state="loading" wide />
      </>,
    );
    const [one, two] = screen.getAllByRole("group");
    expect(one?.querySelectorAll("[aria-hidden]")).toHaveLength(3);
    expect(two?.querySelectorAll("[aria-hidden]")).toHaveLength(4);
    expect(within(container).queryByRole("link")).toBeNull();
  });

  it("keeps « Voir tout » in the empty state, with its accessible name", async () => {
    await renderInRouter(<DashboardCard title="Agenda" state="empty" emptyText="Rien." seeAll={{ to: "/agenda" }} />);
    expect(screen.getByText("Rien.")).toHaveClass("min-h-14");
    expect(screen.getByRole("link", { name: "Voir tout\u00a0: Agenda" })).toHaveTextContent("Voir tout");
  });

  it("draws the accent only with content, and the footer", async () => {
    await renderInRouter(
      <>
        <DashboardCard title="A" state="content" warning>
          <CardFooter>
            <button type="button">Action</button>
          </CardFooter>
        </DashboardCard>
        <DashboardCard title="B" state="error" warning />
      </>,
    );
    expect(screen.getByRole("group", { name: "Attention A" })).toHaveClass("bg-statut-attention-fond");
    expect(screen.getByRole("button", { name: "Action" }).parentElement).toHaveClass("mt-auto");
    expect(screen.getByRole("group", { name: "B" })).not.toHaveClass("bg-statut-attention-fond");
  });

  it("maps spans to static classes", () => {
    expect(spanClasses()).toBe("@min-[30rem]:col-span-1 @min-[68rem]:col-span-1");
    expect(spanClasses({ wide: 3, regular: 2 })).toBe("@min-[30rem]:col-span-2 @min-[68rem]:col-span-3");
  });
});

describe("KpiBand and KpiTile", () => {
  it("renders the heading row, the month and the link, and the tiles in a list", async () => {
    await renderInRouter(
      <KpiBand
        title="Mois en cours"
        month="décembre 2026"
        link={{ to: "/facturation", label: "Facturation", name: "Voir la facturation" }}
        state="content"
      >
        <KpiTile label="Facturé" figure="7 450 €" progress={62} context="62 % de 12 000 €" />
        <KpiTile label="Atteint" figure="12 960 €" progress={108} context="Objectif atteint · 108 %" />
        <KpiTile label="En retard" figure="3 200 €" accent="warning" />
        <KpiTile label="Heures" figure="96 h" />
      </KpiBand>,
    );
    const band = screen.getByRole("group", { name: "Mois en cours" });
    expect(within(band).getByText("décembre 2026")).toBeInTheDocument();
    expect(within(band).getByRole("link", { name: "Voir la facturation" })).toHaveAttribute("href", "/facturation");
    const tiles = within(band).getAllByRole("listitem");
    expect(tiles).toHaveLength(4);
    const bar = (tile: HTMLElement) => tile.querySelector<HTMLElement>("[aria-hidden='true']");
    expect(bar(tiles[0] as HTMLElement)).toHaveClass("min-w-10", "flex-1");
    expect(bar(tiles[0] as HTMLElement)?.firstElementChild).toHaveStyle({ width: "62%" });
    expect(bar(tiles[1] as HTMLElement)).toHaveClass("basis-full");
    expect(bar(tiles[1] as HTMLElement)?.firstElementChild).toHaveStyle({ width: "100%" });
    expect(tiles[2]).toHaveClass("bg-statut-attention-fond");
    expect(within(tiles[2] as HTMLElement).getByRole("img", { name: "Attention" })).toBeInTheDocument();
    expect(tiles[3]?.children).toHaveLength(2);
  });

  it("draws six tile skeletons without the month while loading, and an empty row", async () => {
    const { rerender } = await renderInRouter(<KpiBand title="Mois" month="décembre 2026" state="loading" />);
    expect(screen.getByRole("group", { name: "Mois" })).toHaveAttribute("aria-busy", "true");
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(screen.queryByText("décembre 2026")).toBeNull();
    rerender(<KpiBand title="Mois" state="empty" emptyText="Rien ce mois" />);
    expect(screen.getByText("Rien ce mois")).toBeInTheDocument();
  });
});

describe("TimeStrip and StripCell", () => {
  it("renders the hidden heading, the cell heading, its control and figure", async () => {
    await renderInRouter(
      <TimeStrip>
        <StripCell label="Chronomètre" control={<button type="button">Arrêter</button>}>
          <StripFigure figure="00:42:07" secondary="2024-017" mono />
        </StripCell>
        <StripCell label="Non facturé" busy>
          <StripNote>Tout est facturé</StripNote>
        </StripCell>
      </TimeStrip>,
    );
    const strip = screen.getByRole("group", { name: "Temps" });
    expect(within(strip).getByRole("heading", { level: 3, name: "Chronomètre" })).toBeInTheDocument();
    expect(within(strip).getByRole("button", { name: "Arrêter" })).toBeInTheDocument();
    expect(within(strip).getByText("00:42:07")).toHaveClass("font-mono");
    expect(within(strip).getByText("Tout est facturé").closest("[aria-busy]")).not.toBeNull();
  });
});

describe("StatusChips and StatusChip", () => {
  it("renders a link, a button and a plain chip, and a warning in words", async () => {
    const onPress = vi.fn();
    await renderInRouter(
      <StatusChips>
        <StatusChip tone="ok" label="Sauvegarde" value="aujourd’hui 08:12" onPress={onPress} />
        <StatusChip tone="warning" label="Agenda" value="2 événements non synchronisés" to="/agenda" />
        <StatusChip tone="neutral" label="Validations Claude" value="3 en attente" />
      </StatusChips>,
    );
    const row = screen.getByRole("group", { name: "État" });
    await userEvent.click(within(row).getByRole("button", { name: /Sauvegarde/ }));
    expect(onPress).toHaveBeenCalledOnce();
    const link = within(row).getByRole("link", { name: /Agenda/ });
    expect(link).toHaveAttribute("href", "/agenda");
    expect(link).toHaveClass("bg-statut-attention-fond");
    expect(within(link).getByRole("img", { name: "Attention" })).toBeInTheDocument();
    const plain = within(row).getByText("Validations Claude").closest("span.rounded-full");
    expect(plain?.tagName).toBe("SPAN");
  });
});

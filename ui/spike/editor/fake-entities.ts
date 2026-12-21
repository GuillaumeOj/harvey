// Fictional people, companies and matters for the `@` menu (spec §2.6). No real names.
export type MentionEntity = "person" | "company" | "matter";

export type FakeEntity = { entity: MentionEntity; id: string; label: string };

// UUIDv7 text: `mention_resolve` and the Rust parser accept no other version.
const id = (n: number) => `0b7e5c1a-0000-7000-8000-${n.toString(16).padStart(12, "0")}`;

export const FAKE_ENTITIES: readonly FakeEntity[] = [
  { entity: "person", id: id(1), label: "Camille Fictive" },
  { entity: "person", id: id(2), label: "Dominique Exemple" },
  { entity: "person", id: id(3), label: "Alexis Témoin" },
  { entity: "person", id: id(4), label: "Morgane Inventée" },
  { entity: "company", id: id(11), label: "Société Alpha Fictive" },
  { entity: "company", id: id(12), label: "Orpheline SAS" },
  { entity: "company", id: id(13), label: "Cabinet Exemple & Associés" },
  { entity: "matter", id: id(21), label: "Lambert c/ Orpheline" },
  { entity: "matter", id: id(22), label: "Succession Marchal" },
  { entity: "matter", id: id(23), label: "Bail commercial Alpha" },
];

export const ENTITY_LABELS: Record<MentionEntity, string> = {
  person: "Personnes",
  company: "Sociétés",
  matter: "Dossiers",
};

/**
 * `data-*` attributes of the mention and date chips that the internal paste variant (`blocknote/html`) must keep, so a
 * copy inside Harvey keeps its chips; external HTML never creates one. Registered through
 * `createHarveySchema({ internalAttributes })`. They are the props of the two inline specs (`camelToDataKebab`).
 */
export const MENTION_INTERNAL_ATTRIBUTES = ["data-entity", "data-id", "data-label", "data-date"] as const;

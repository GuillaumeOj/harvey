/** A canonical lowercase UUIDv7 (RFC variant): the only ids `mention_resolve` accepts. Pure: no React, no IPC. */
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isMentionId = (id: string): boolean => UUID_V7.test(id);

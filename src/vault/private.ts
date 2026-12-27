/** Clones land here. Nothing in this folder is ever sent to Claude or to the web search. */
export const PRIVATE = "Hybrid's Private Folder";
export const isPrivate = (path: string) => `${path.toLowerCase()}/`.startsWith(`${PRIVATE.toLowerCase()}/`);

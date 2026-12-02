/** The Forme look switch (templates/ui.json), fixed at build time by vite.config.ts. */
declare const __FORME__: boolean;
export const FORME: boolean = typeof __FORME__ === "boolean" && __FORME__;

export function applyLook(title: string) {
  if (!FORME) return;
  document.documentElement.classList.add("forme");
  document.title = title;
}

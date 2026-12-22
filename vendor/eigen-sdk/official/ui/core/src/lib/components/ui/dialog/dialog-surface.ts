/**
 * The dialog panel's surface (colour, radius, border, padding, shadow) and size — shared by Dialog, AlertDialog and the
 * static design-system preview. Never edge to edge (owner 2026-12-22): 16px of page stays visible on every side of a
 * phone, and a dialog taller than the screen scrolls inside itself.
 */
export const dialogSurfaceClass =
  'bg-background dark:bg-popover grid w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto gap-4 squircle border-0 p-6 shadow-2xl'

/**
 * The footer's actions, for both dialogs: a row ending in the intended action (Save, Delete); on a phone a column in
 * the same order, so the intended action is always the last one, at the bottom (owner 2026-12-22). Write Cancel first.
 */
export const dialogFooterClass =
  'flex flex-col gap-2 max-sm:[&>form]:grid sm:flex-row sm:justify-end'

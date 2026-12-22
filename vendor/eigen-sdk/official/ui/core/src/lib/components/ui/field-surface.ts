/**
 * The one look of a form field (owner 2026-12-22, signed off on design-lab/fields.html): a card fill on the
 * buttons' light and corners, a hairline instead of a dark line. Input, Textarea, NativeSelect, Select, SearchField,
 * InputGroup and the date field all read it. The shadow is a token (layout.css --field-shadow), so it follows
 * the theme, and a person whose system asks for more contrast gets the clear line back. Plain utilities on
 * purpose: a field inside another surface (the AI edge) turns them off with `bg-transparent shadow-none`.
 */
export const fieldSurface =
  'border-0 bg-card text-foreground rounded-(--button-radius) shadow-(--field-shadow) transition-[background-color,box-shadow]'

/** Focus and "something is wrong" on the field element itself. */
export const fieldStates =
  'outline-hidden focus-visible:ring-2 focus-visible:ring-ring aria-invalid:ring-2 aria-invalid:ring-destructive'

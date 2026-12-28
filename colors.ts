import type { AttributeOption } from './types'

/** The colours an option or stage may carry (the kit's tones; `gray` is how the first seeds wrote grey). */
export const OPTION_COLORS = ['grey', 'gray', 'blue', 'teal', 'green', 'yellow', 'orange', 'red', 'purple', 'pink'] as const

/**
 * What a new stage gets when nobody chose a colour, in this order: neighbours always differ. Red, orange and
 * yellow are left out on purpose: they are kept for what needs attention (overdue, due today, no next step).
 * A person may still pick them.
 */
export const AUTO_STAGE_COLORS = ['blue', 'purple', 'teal', 'pink', 'green', 'grey'] as const

/** The colours of new stages: the chosen one, else the automatic colour used least so far (`before` = the stages there already). */
export function stageColors(wanted: ReadonlyArray<string | null | undefined>, before: ReadonlyArray<Pick<AttributeOption, 'color'>> = []): Array<string | null> {
  const used = new Map<string, number>(AUTO_STAGE_COLORS.map((c) => [c, 0]))
  const count = (color: string | null) => {
    const c = color === 'gray' ? 'grey' : color
    if (c !== null && used.has(c)) used.set(c, used.get(c)! + 1)
  }
  for (const o of before) count(o.color)
  for (const w of wanted) if (w) count(w)
  return wanted.map((w) => {
    if (w !== undefined) return w
    const least = Math.min(...used.values())
    const color = AUTO_STAGE_COLORS.find((c) => used.get(c) === least)!
    count(color)
    return color
  })
}

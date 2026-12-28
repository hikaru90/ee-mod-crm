import { describe, expect, it } from 'vitest'
import { AUTO_STAGE_COLORS, stageColors } from './colors'

describe('the colours new stages get', () => {
  it('differ from stage to stage and never use the colours kept for what needs attention', () => {
    const six = stageColors(Array(6).fill(undefined))
    expect(new Set(six).size).toBe(6)
    const many = stageColors(Array(30).fill(undefined))
    for (const c of ['red', 'orange', 'yellow']) expect(many).not.toContain(c)
    many.forEach((c, i) => expect(c).not.toBe(many[i + 1]))
  })

  it('keep a chosen colour (also none) and give the others what is used least', () => {
    expect(stageColors(['blue', undefined, 'red', null, undefined])).toEqual(['blue', 'purple', 'red', null, 'teal'])
    expect(stageColors([undefined], AUTO_STAGE_COLORS.filter((c) => c !== 'pink').map((color) => ({ color })))).toEqual(['pink'])
    expect(stageColors([undefined], [{ color: 'gray' }, { color: null }])).toEqual(['blue'])
  })
})

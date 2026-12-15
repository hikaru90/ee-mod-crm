import { describe, expect, it } from 'vitest'
import { shell } from './published/shell'
import { CRM_EVENTS } from './types'

describe('published/shell.ts', () => {
  it('declares exactly the events the module emits, each under crm', () => {
    expect(Object.keys(shell.events).sort()).toEqual([...CRM_EVENTS].sort())
    for (const e of Object.values(shell.events)) expect(e).toEqual({ module: 'crm', payload: null })
  })
})

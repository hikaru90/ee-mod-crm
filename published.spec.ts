import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { shell } from './published/shell'
import { CRM_EVENTS } from './types'

describe('published/shell.ts', () => {
  it('declares exactly the events the module emits, each under crm', () => {
    expect(Object.keys(shell.events).sort()).toEqual([...CRM_EVENTS].sort())
    for (const e of Object.values(shell.events)) expect(e).toEqual({ module: 'crm', payload: null })
  })

  it('its sidebar entry is the page the module mounts (release.json)', () => {
    const release = JSON.parse(readFileSync(path.join(import.meta.dirname, 'release.json'), 'utf8')) as { mounts: Array<{ prefix: string; kind: string }> }
    expect(release.mounts).toEqual([{ prefix: '/m/crm', kind: 'page' }])
    expect(shell.routes).toEqual({ page: '/m/crm', api: [] })
    expect(shell.icon).toBe('handshake')
  })
})

// The CRM as an official module: built by the core's scripts/module-build into modules-dist/crm/<version>/
// and loaded by the core's module host. Its tables are its own (migrations/, schema mod_crm, reached
// through ctx.data.db()). It imports only the SDK. Its pages (routes/: /m/crm, a record, the fields) draw
// the core's records UI (the kit's table, board, toolbar and record page) and are clients of its tools
// only (ui/page-server.ts). Its tick anchors records to the company brain (anchor.ts), then syncs People
// with Contacts and Email's audience (sync.ts).
import { defineOfficialModule, type OfficialModuleContext } from 'eigen-sdk/official'
import { PgCrmStore } from './db-store'
import { bindCrm, crmDeps, ensureSeeded, startTick } from './live'
import { crmManifest } from './manifest'
import { createCrmTools } from './tools'

let stopTick: (() => void) | null = null

export default defineOfficialModule({
  manifest: crmManifest,
  tools: (ctx: OfficialModuleContext) => {
    bindCrm(ctx)
    return createCrmTools(crmDeps)
  },
  start: async (ctx: OfficialModuleContext) => {
    bindCrm(ctx)
    // The standard objects (People, Companies, Deals) exist from the moment the module is on.
    await ensureSeeded(new PgCrmStore(ctx.data.db()))
    stopTick?.()
    stopTick = startTick(ctx)
  },
  stop: () => {
    stopTick?.()
    stopTick = null
  },
  lifecycle: {
    // A member left: their personal views go, list shares drop them, member values naming them end
    // (history keeps the id; the directory shows it as a former member). A failure blocks the removal.
    memberRemoved: async (ctx: OfficialModuleContext, { memberId }) => {
      bindCrm(ctx)
      await new PgCrmStore(ctx.data.db()).forgetMember(memberId, new Date())
    },
  },
})

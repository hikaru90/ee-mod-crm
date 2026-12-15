// Published by the crm module (plan/phase-module-repos.md): its shell contribution — routes, icon,
// blurb and events (contracts/sdk/official/shell.ts). Imports nothing; the SDK carries a byte copy in
// contracts/sdk/official/published/crm/ (published.spec), and the core reads it from there.
// No page yet: the kernel renders the CRM's table, board and record page over its tools (next step),
// so routes and icon are null until then.
export const shell = {
  module: 'crm',
  routes: null,
  icon: null,
  blurb: 'People, companies and deals with your own fields, pipelines and saved views — kept current by who your team talks to.',
  events: {
    'crm.record_created': {
      module: 'crm',
      payload: null
    },
    'crm.record_updated': {
      module: 'crm',
      payload: null
    },
    'crm.stage_changed': {
      module: 'crm',
      payload: null
    },
    'crm.list_entry_added': {
      module: 'crm',
      payload: null
    }
  }
} as const

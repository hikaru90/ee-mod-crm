// Published by the business-ledger module: its shell contribution — routes, icon, blurb and events
// (contracts/sdk/official/shell.ts). Imports nothing; the SDK carries a byte copy in
// contracts/sdk/official/published/business-ledger/ (published.spec), and the core reads it from there.
export const shell = {
  module: 'business-ledger',
  routes: {
    page: '/m/business-ledger',
    api: ['/api/m/business-ledger'],
  },
  icon: 'book-open-text',
  blurb: 'Write invoices, take in the ones you receive, mark them as paid and filed — with every document kept the way the tax office asks.',
  events: {},
} as const

import type { OfficialModuleManifestFull } from 'eigen-sdk/official'
import { CRM_MODULE_ID, CRM_TOOL_NAMES, CRM_WRITE_TOOLS } from './types'

/**
 * The CRM (id crm): Attio's model — objects, attributes, records, lists and views — on the company's
 * own data, ranked by what the interaction ledger observed. A paid feature (the plan's `crm`); off
 * until a company switches it on. Every write an agent makes waits on the company's approval mode.
 */
export const crmManifest: OfficialModuleManifestFull = {
  id: CRM_MODULE_ID,
  name: 'CRM',
  version: '0.2.0',
  description: 'People, companies and deals with your own fields, pipelines and saved views — kept current by who your team talks to.',
  tools: [...CRM_TOOL_NAMES],
  approvalGated: [...CRM_WRITE_TOOLS],
  permissions: { roles: ['admin', 'member', 'agent'] },
}

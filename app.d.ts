// The module repo's App namespace, as the core declares it in src/app.d.ts (the parts a module sees).
// - App.Error: a module page's `error(status, { message, agent })` sends the agent half of the error
//   report (eigen-sdk/official pageErrorReport → PageAgentReport). The core checks its App.Error accepts
//   it (_SdkConformanceAppError in src/lib/module-host/official-sdk.ts).
// - App.Locals: a route typed with SvelteKit's own RequestEvent (not the SDK's ModuleRequestEvent) reads
//   `locals.user` as the SDK's ModuleLocals. The core checks its App.Locals stays assignable to it
//   (_SdkConformanceLocals).
import type { ModuleLocals } from 'eigen-sdk/official/ui/types'

declare global {
  namespace App {
    interface Error {
      agent?: import('eigen-sdk/official').PageAgentReport
    }
    // Declaration merging into SvelteKit's App.Locals needs an interface; it adds exactly ModuleLocals.
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface Locals extends ModuleLocals {}
  }
}
export {}

import { InMemoryCrmStore } from './memory-store'
import { describeCrmStore } from './store-contract'

describeCrmStore('in memory', async () => new InMemoryCrmStore())

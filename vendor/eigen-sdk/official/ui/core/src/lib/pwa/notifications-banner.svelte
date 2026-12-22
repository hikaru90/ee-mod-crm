<script lang="ts">
  import BellRing from '@lucide/svelte/icons/bell-ring'
  import X from '@lucide/svelte/icons/x'
  import { onMount } from 'svelte'
  import ErrorNotice from '../components/error-notice.svelte'
  import { Button } from '../components/ui/button'
  import type { ShownError } from '../errors/agent-report'
  import { m } from '../paraglide/messages.js'
  import { postSubscribe, shownPushFailure, subscribeToPush } from '../push/client'
  import {
    pushPromptDismissKey,
    pushPromptState,
    readPushEnvironment,
    type PushEnvironment,
    type PushPromptState,
  } from './push-prompt'

  /**
   * "Turn on notifications on this device": turn push on here, or — in an
   * iPhone browser tab, where push only exists for the installed app — how to
   * install it. Hidden once on, where unsupported, or after "Not now" (per
   * device, per state, and apart for the installed app — see
   * pushPromptDismissKey — so a later state still shows).
   *
   * - sidebar: in Messages (the installed app opens there)
   * - floating: everywhere else in the app shell, with standaloneOnly — the
   *   home-screen app has its own permission and subscription on iPhone/iPad,
   *   so it must offer this itself (bug 87f5b9f8)
   * - inline: Settings → Account → Notifications, no "Not now"
   * While notifications are blocked, sidebar and floating stay away: the bell
   * says so (notification-bell.svelte, owner 2026-12-22; was a bar on every page).
   *
   * The permission prompt only ever comes from the person's tap on "Turn on"
   * (iOS refuses it otherwise): `enable` asks for it before anything else.
   */
  type Props = {
    variant?: 'sidebar' | 'floating' | 'inline'
    /** Only in the installed app (display-mode standalone). */
    standaloneOnly?: boolean
    readEnv?: () => Promise<PushEnvironment>
    enable?: () => Promise<void>
    onenabled?: () => void
  }

  let {
    variant = 'sidebar',
    standaloneOnly = false,
    readEnv = readPushEnvironment,
    enable = async () => postSubscribe(await subscribeToPush()),
    onenabled,
  }: Props = $props()

  let promptState = $state<PushPromptState | null>(null)
  let standalone = $state(false)
  let busy = $state(false)
  let error = $state<ShownError | null>(null)
  let dismissed = $state(false)

  function readDismissed(s: PushPromptState): boolean {
    if (variant === 'inline') return false
    try {
      return localStorage.getItem(pushPromptDismissKey(s, standalone)) === '1'
    } catch {
      return false
    }
  }

  function dismiss() {
    dismissed = true
    if (!promptState) return
    try {
      localStorage.setItem(pushPromptDismissKey(promptState, standalone), '1')
    } catch (err) {
      console.error('[pwa] could not remember the dismissed banner', err)
    }
  }

  async function refresh() {
    const env = await readEnv()
    standalone = env.standalone
    promptState = pushPromptState(env)
  }

  async function turnOn() {
    busy = true
    error = null
    try {
      await enable()
      promptState = 'on'
      onenabled?.()
    } catch (err) {
      error = shownPushFailure(err)
      await refresh().catch((e) =>
        console.error('[pwa] could not re-read the notification state', e),
      )
    } finally {
      busy = false
    }
  }

  onMount(() => {
    refresh()
      .then(() => {
        if (promptState) dismissed = readDismissed(promptState)
      })
      .catch((err) => console.error('[pwa] could not read the notification state', err))
  })

  const offered = $derived(
    promptState === 'ask' ||
      promptState === 'install-first' ||
      (variant === 'inline' && promptState === 'denied'),
  )
  const visible = $derived(!dismissed && (!standaloneOnly || standalone) && offered)
</script>

{#if visible}
  <div
    class={[
      'flex gap-2.5 rounded-lg border border-border bg-background p-3 type-body',
      variant === 'sidebar' && 'mx-2 mt-3 shadow-xs',
      variant === 'floating' &&
        'fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-50 mx-auto max-w-sm shadow-lg',
    ]}
    role={variant === 'floating' ? 'region' : undefined}
    aria-label={variant === 'floating' ? m.pwa_banner_region() : undefined}
    data-testid="push-banner"
    data-state={promptState}
  >
    <BellRing class="size-4 shrink-0 text-primary" aria-hidden="true" />
    <div class="min-w-0 flex-1">
      {#if promptState === 'ask'}
        <p class="font-medium">{m.pwa_banner_ask_title()}</p>
        <p class="mt-0.5 text-muted-foreground">
          {variant === 'sidebar' ? m.pwa_banner_ask_sidebar() : m.pwa_banner_ask_floating()}
        </p>
        <Button
          class="mt-2"
          disabled={busy}
          onclick={turnOn}
          data-testid="push-banner-enable"
        >
          {busy ? m.pwa_banner_turning_on() : m.pwa_banner_turn_on()}
        </Button>
      {:else if promptState === 'install-first'}
        <p class="font-medium">{m.pwa_banner_install_first_title()}</p>
        <p class="mt-0.5 text-muted-foreground">
          {#each m.pwa_banner_install_first_body({ action: '\u0001' }).split('\u0001') as part, i (i)}{#if i > 0}<span
                class="font-medium text-foreground">{m.pwa_banner_add_to_home_screen()}</span
              >{/if}{part}{/each}
        </p>
      {:else if promptState === 'denied'}
        <p class="font-medium">{m.pwa_banner_blocked_title()}</p>
        <p class="mt-0.5 text-muted-foreground">
          {standalone ? m.pwa_banner_allow_app() : m.pwa_banner_allow_site()}
        </p>
      {/if}
      {#if error}
        <ErrorNotice
          class="mt-2"
          testid="push-banner-error"
          error={error.error}
          agent={error.agent}
          attempted="Turning on notifications on this device"
        />
      {/if}
    </div>
    {#if variant !== 'inline'}
      <Button
        variant="ghost"
        size="icon-xs"
        class="-mt-1 -mr-1 shrink-0 text-muted-foreground"
        aria-label={m.pwa_banner_not_now()}
        title={m.pwa_banner_not_now()}
        data-testid="push-banner-dismiss"
        onclick={dismiss}><X aria-hidden="true" /></Button
      >
    {/if}
  </div>
{/if}

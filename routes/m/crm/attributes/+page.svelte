<script lang="ts">
  /* eslint-disable svelte/no-navigation-without-resolve -- links are built with resolve() plus the query string */
  import ArrowDown from '@lucide/svelte/icons/arrow-down'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import { Button, Checkbox, docTitle, enhance, ErrorNotice, Input, Label, NativeSelect, PageFrame, PageHeader, RECORD_COLORS, RECORD_TONE, resolve, Textarea, type PageProps, Heading, PillTabs } from 'eigen-sdk/official/ui'
  import { ATTENTION_OBJECT } from '../../../../attention'
  import { stageColors } from '../../../../colors'
  import PlanGate from '../../../../components/plan-gate.svelte'
  import { toneOf } from '../../../../ui/mapper'
  import { m } from '../../../../ui/words'
  import type { AttributeWire } from '../../../../ui/wire'
  import type { actions, load } from './+page.server'

  /**
   * The fields of an object or of a list: add one (any type, with its choices or stages, its currency
   * or its relation), rename it, make it required, archive or restore it, and edit a select's choices or
   * a status's stages. Each form is one crm.attribute_* tool; who may change what is the tool's rule
   * (an object's fields: admins; a list's: its creator or an admin).
   */
  let { data, form }: PageProps<typeof load, typeof actions> = $props()

  const crm = $derived(data.crm)
  const failure = $derived(form && 'error' in form ? form : null)
  const ATTEMPTED: Record<string, () => string> = {
    attributeCreate: () => m.crm_attempted_field_create(),
    attributeUpdate: () => m.crm_attempted_field_update(),
    attributeArchive: () => m.crm_attempted_field_archive(),
  }
  const TYPES = ['text', 'number', 'currency', 'date', 'checkbox', 'select', 'status', 'member', 'relation', 'email', 'phone', 'url', 'domain'] as const

  let type = $state<(typeof TYPES)[number]>('text')
  const typeLabel = (t: string): string => {
    const labels: Record<string, () => string> = {
      text: () => m.crm_type_text(),
      number: () => m.crm_type_number(),
      currency: () => m.crm_type_currency(),
      date: () => m.crm_type_date(),
      checkbox: () => m.crm_type_checkbox(),
      select: () => m.crm_type_select(),
      status: () => m.crm_type_status(),
      member: () => m.crm_type_member(),
      relation: () => m.crm_type_relation(),
      email: () => m.crm_type_email(),
      phone: () => m.crm_type_phone(),
      url: () => m.crm_type_url(),
      domain: () => m.crm_type_domain(),
      ai: () => m.crm_type_ai(),
    }
    return labels[t]?.() ?? t
  }
  const colorLabel = (c: string): string => {
    const labels: Record<string, () => string> = {
      grey: () => m.crm_color_grey(),
      blue: () => m.crm_color_blue(),
      teal: () => m.crm_color_teal(),
      green: () => m.crm_color_green(),
      yellow: () => m.crm_color_yellow(),
      orange: () => m.crm_color_orange(),
      red: () => m.crm_color_red(),
      purple: () => m.crm_color_purple(),
      pink: () => m.crm_color_pink(),
    }
    return labels[c]?.() ?? c
  }
  /** Where a closed stage means something: the stages of a deal (its status hint, attention.ts). */
  const closable = (a: AttributeWire) => !crm?.list && crm?.object.slug === ATTENTION_OBJECT && a.type === 'status'
  const hasOptions = (a: AttributeWire) => a.type === 'select' || a.type === 'status'
  const backHref = $derived(crm ? `${resolve('/m/crm')}?${crm.list ? `list=${encodeURIComponent(crm.list.slug)}` : `object=${encodeURIComponent(crm.object.slug)}`}` : resolve('/m/crm'))
  /** Counts the add form's resets (SvelteKit resets it after a field was added): its ticks start empty again. */
  let formResets = $state(0)
</script>

<svelte:head><title>{docTitle(m.crm_fields_title())}</title></svelte:head>

<PageFrame testid="crm-fields">
  {#if data.gate}
    <PageHeader title={m.crm_fields_title()} part="crm" />
    <PlanGate message={data.gate.message} />
  {:else if crm}
    <a class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" href={backHref}>
      <ArrowLeft class="size-3" aria-hidden="true" />{crm.list ? crm.list.title : crm.object.plural}
    </a>
    <PageHeader
      title={crm.list ? m.crm_fields_of_list({ list: crm.list.title }) : m.crm_fields_of({ plural: crm.object.plural })}
      part="crm"
      description={crm.list ? m.crm_fields_list_intro() : m.crm_fields_intro()}
    />

    {#if !crm.list}
      <PillTabs
        class="mt-4"
        label={m.crm_nav_records()}
        tabs={crm.objects.map((o) => ({ id: o.slug, label: o.plural, href: `${resolve('/m/crm/attributes')}?object=${encodeURIComponent(o.slug)}` }))}
        current={crm.object.slug}
        resolved
      />
    {/if}

    {#if !crm.canChange}<p class="mt-4 text-sm text-muted-foreground">{crm.list ? m.crm_fields_list_readonly() : m.crm_fields_readonly()}</p>{/if}
    {#if failure}
      <ErrorNotice class="mt-4 text-xs" error={failure.error} agent={failure.agent ?? null} attempted={ATTEMPTED[failure.action]?.() ?? m.crm_attempted_field_update()} />
    {/if}

    <ul class="mt-6 flex max-w-3xl flex-col gap-3" data-testid="crm-fields-list">
      {#each crm.attributes as a (a.id)}
        <li class={['rounded-xl border border-border bg-card p-4', a.archived && 'opacity-70']} data-testid="crm-field" data-attribute={a.slug}>
          <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <span class="font-medium">{a.title}</span>
            <span class="text-xs text-muted-foreground">{typeLabel(a.type)}{a.multi ? ` · ${m.crm_field_several()}` : ''}{a.unique ? ` · ${m.crm_field_unique()}` : ''}{a.required ? ` · ${m.crm_field_required()}` : ''}{a.currency ? ` · ${a.currency}` : ''}{a.relation?.object ? ` · → ${a.relation.object}` : ''}</span>
            <code class="text-xs text-muted-foreground">{a.slug}</code>
            {#if a.archived}<span class="text-xs text-muted-foreground">{m.crm_field_archived()}</span>{/if}
          </div>

          {#if crm.canChange}
            <form method="post" action="?/attributeUpdate" use:enhance class="mt-3 flex flex-wrap items-end gap-2">
              <input type="hidden" name="attributeId" value={a.id} />
              <input type="hidden" name="op" value="field" />
              <div class="flex flex-col gap-1">
                <Label for={`title-${a.id}`} class="text-xs">{m.crm_field_title()}</Label>
                <Input id={`title-${a.id}`} name="title" value={a.title} required maxlength={100} dictation={false} class="h-8 w-56" />
              </div>
              <div class="flex h-8 items-center gap-2">
                <Checkbox id={`required-${a.id}`} name="required" checked={a.required} />
                <Label for={`required-${a.id}`}>{m.crm_field_required()}</Label>
              </div>
              <Button type="submit" variant="outline">{m.crm_save()}</Button>
            </form>
            {#if !a.locked}
              <form method="post" action="?/attributeArchive" use:enhance class="mt-2">
                <input type="hidden" name="attributeId" value={a.id} />
                <input type="hidden" name="archived" value={a.archived ? 'false' : 'true'} />
                <Button type="submit" size="xs" variant="ghost" data-testid="crm-field-archive">{a.archived ? m.crm_field_restore() : m.crm_field_archive()}</Button>
              </form>
            {/if}
          {/if}

          {#if hasOptions(a)}
            <div class="mt-3 flex flex-col gap-1.5">
              <Heading level={3} class="text-muted-foreground">{a.type === 'status' ? m.crm_field_stages() : m.crm_field_options()}</Heading>
              <ol class="flex flex-col gap-1.5">
                {#each a.options as o, i (o.id)}
                  {@const prev = a.options[i - 1]}
                  {@const next = a.options[i + 1]}
                  <li class="flex flex-wrap items-center gap-2 text-sm" data-testid="crm-option">
                    <span class="size-2 shrink-0 rounded-full" style:background-color={RECORD_TONE[toneOf(o.color)]} aria-hidden="true"></span>
                    {#if crm.canChange}
                      <form method="post" action="?/attributeUpdate" use:enhance class="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="attributeId" value={a.id} />
                        <input type="hidden" name="op" value="optionUpdate" />
                        <input type="hidden" name="optionId" value={o.id} />
                        <Input name="optionTitle" value={o.title} required maxlength={100} dictation={false} class="h-7 w-44" aria-label={m.crm_option_title()} />
                        <NativeSelect name="color" size="xs" value={toneOf(o.color)} aria-label={m.crm_option_color()}>
                          {#each RECORD_COLORS as c (c)}<option value={c}>{colorLabel(c)}</option>{/each}
                        </NativeSelect>
                        {#if closable(a)}
                          <input type="hidden" name="closable" value="1" />
                          <div class="flex items-center gap-2">
                            <Checkbox id={`closed-${o.id}`} name="closed" checked={o.closed} />
                            <Label for={`closed-${o.id}`} class="text-xs">{m.crm_option_closed()}</Label>
                          </div>
                        {/if}
                        <Button type="submit" size="xs" variant="outline">{m.crm_save()}</Button>
                      </form>
                      {#each [{ other: prev, up: true }, { other: next, up: false }] as move (move.up)}
                        {#if move.other}
                          <form method="post" action="?/attributeUpdate" use:enhance>
                            <input type="hidden" name="attributeId" value={a.id} />
                            <input type="hidden" name="op" value="optionSwap" />
                            <input type="hidden" name="optionId" value={o.id} />
                            <input type="hidden" name="position" value={o.position} />
                            <input type="hidden" name="otherId" value={move.other.id} />
                            <input type="hidden" name="otherPosition" value={move.other.position} />
                            <Button type="submit" size="icon-xs" variant="ghost" aria-label={move.up ? m.crm_option_up() : m.crm_option_down()}>
                              {#if move.up}<ArrowUp aria-hidden="true" />{:else}<ArrowDown aria-hidden="true" />{/if}
                            </Button>
                          </form>
                        {/if}
                      {/each}
                      <form method="post" action="?/attributeUpdate" use:enhance>
                        <input type="hidden" name="attributeId" value={a.id} />
                        <input type="hidden" name="op" value={o.archived ? 'optionRestore' : 'optionArchive'} />
                        <input type="hidden" name="optionId" value={o.id} />
                        <Button type="submit" size="xs" variant="ghost">{o.archived ? m.crm_field_restore() : m.crm_field_archive()}</Button>
                      </form>
                    {:else}
                      <span>{o.title}</span>
                      {#if closable(a) && o.closed}<span class="text-xs text-muted-foreground">{m.crm_option_closed()}</span>{/if}
                    {/if}
                    {#if o.archived}<span class="text-xs text-muted-foreground">{m.crm_field_archived()}</span>{/if}
                  </li>
                {:else}
                  <li class="text-xs text-muted-foreground">{m.crm_options_none()}</li>
                {/each}
              </ol>
              {#if crm.canChange}
                {#key a.options.length}
                  <form method="post" action="?/attributeUpdate" use:enhance class="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="attributeId" value={a.id} />
                    <input type="hidden" name="op" value="optionAdd" />
                    <Input name="optionTitle" required maxlength={100} dictation={false} class="h-7 w-44" placeholder={a.type === 'status' ? m.crm_stage_new() : m.crm_option_new()} aria-label={m.crm_option_title()} />
                    <!-- A new stage starts on the colour used least so far (colors.ts); a choice on grey. -->
                    <NativeSelect name="color" size="xs" value={a.type === 'status' ? toneOf(stageColors([undefined], a.options)[0]!) : 'grey'} aria-label={m.crm_option_color()}>
                      {#each RECORD_COLORS as c (c)}<option value={c}>{colorLabel(c)}</option>{/each}
                    </NativeSelect>
                    <Button type="submit" size="xs" variant="outline" data-testid="crm-option-add">{m.crm_add()}</Button>
                  </form>
                {/key}
              {/if}
            </div>
          {/if}
        </li>
      {:else}
        <li class="text-sm text-muted-foreground">{m.crm_fields_none()}</li>
      {/each}
    </ul>

    {#if crm.canChange}
      <section class="mt-8 max-w-3xl rounded-xl border border-border p-4" data-testid="crm-field-new">
        <Heading level={3} as="h2">{m.crm_field_new()}</Heading>
        <form method="post" action="?/attributeCreate" use:enhance onreset={() => (formResets += 1)} class="mt-3 flex flex-col gap-3">
          {#if crm.list}<input type="hidden" name="list" value={crm.list.slug} />{:else}<input type="hidden" name="object" value={crm.object.slug} />{/if}
          <div class="flex flex-wrap gap-3">
            <div class="flex flex-col gap-1">
              <Label for="new-title" class="text-xs">{m.crm_field_title()}</Label>
              <Input id="new-title" name="title" required maxlength={100} dictation={false} class="h-8 w-56" data-testid="crm-field-new-title" />
            </div>
            <div class="flex flex-col gap-1">
              <Label for="new-type" class="text-xs">{m.crm_field_type()}</Label>
              <NativeSelect id="new-type" name="type" bind:value={type} data-testid="crm-field-new-type">
                {#each TYPES.filter((t) => !crm.list || t !== 'relation') as t (t)}<option value={t}>{typeLabel(t)}</option>{/each}
              </NativeSelect>
            </div>
          </div>
          {#key formResets}
            <div class="flex flex-wrap items-center gap-4">
              {#if ['select', 'member', 'email', 'phone', 'url', 'domain'].includes(type)}
                <div class="flex items-center gap-2"><Checkbox id="new-multi" name="multi" /><Label for="new-multi">{m.crm_field_several()}</Label></div>
              {/if}
              {#if !crm.list && ['text', 'number', 'email', 'phone', 'url', 'domain'].includes(type)}
                <div class="flex items-center gap-2"><Checkbox id="new-unique" name="unique" /><Label for="new-unique">{m.crm_field_unique()}</Label></div>
              {/if}
              <div class="flex items-center gap-2"><Checkbox id="new-required" name="required" /><Label for="new-required">{m.crm_field_required()}</Label></div>
            </div>
          {/key}
          {#if type === 'select' || type === 'status'}
            <div class="flex flex-col gap-1">
              <Label for="new-options" class="text-xs">{type === 'status' ? m.crm_field_stages() : m.crm_field_options()}</Label>
              <Textarea id="new-options" name="options" rows={4} required={type === 'status'} placeholder={m.crm_field_options_placeholder()} />
              <p class="text-xs text-muted-foreground">{m.crm_field_options_help()}</p>
            </div>
          {:else if type === 'currency'}
            <div class="flex flex-col gap-1">
              <Label for="new-currency" class="text-xs">{m.crm_field_currency()}</Label>
              <Input id="new-currency" name="currency" required value="EUR" maxlength={3} dictation={false} class="h-8 w-24 uppercase" />
            </div>
          {:else if type === 'relation'}
            <div class="flex flex-wrap gap-3">
              <div class="flex flex-col gap-1">
                <Label for="new-rel-object" class="text-xs">{m.crm_field_relation_object()}</Label>
                <NativeSelect id="new-rel-object" name="relationObject">
                  {#each crm.objects as o (o.id)}<option value={o.slug}>{o.plural}</option>{/each}
                </NativeSelect>
              </div>
              <div class="flex flex-col gap-1">
                <Label for="new-rel-inverse" class="text-xs">{m.crm_field_relation_inverse()}</Label>
                <Input id="new-rel-inverse" name="inverseTitle" required maxlength={100} dictation={false} class="h-8 w-56" />
              </div>
              <div class="flex flex-col gap-1">
                <Label for="new-rel-card" class="text-xs">{m.crm_field_relation_cardinality()}</Label>
                <NativeSelect id="new-rel-card" name="cardinality">
                  <option value="many_to_one">{m.crm_card_many_to_one()}</option>
                  <option value="one_to_many">{m.crm_card_one_to_many()}</option>
                  <option value="one_to_one">{m.crm_card_one_to_one()}</option>
                  <option value="many_to_many">{m.crm_card_many_to_many()}</option>
                </NativeSelect>
              </div>
            </div>
          {/if}
          <Button type="submit" class="self-start" data-testid="crm-field-new-submit">{m.crm_field_add()}</Button>
        </form>
      </section>
    {/if}
  {/if}
</PageFrame>

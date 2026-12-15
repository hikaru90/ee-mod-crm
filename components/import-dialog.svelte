<script lang="ts">
  import { Button, Dialog, ErrorNotice, Label } from 'eigen-sdk/official/ui'
  import { columnCount, parseCsv, type CsvSeparator } from '../csv'
  import { post, shownOf, type Shown } from '../ui/client'
  import { m } from '../ui/words'
  import type { AttributeWire, ImportWire, ListWire, ObjectWire } from '../ui/wire'

  /**
   * "Import CSV" (crm.import_csv): pick a file, say what each column holds (never guessed from its
   * header), check it (the tool's dry run: what would be created, updated, and which rows fail and
   * why), then import. Rows whose address or domain a record holds already update that record.
   */
  let {
    open = $bindable(false),
    object,
    attributes,
    list = null,
    onDone,
  }: { open?: boolean; object: ObjectWire; attributes: AttributeWire[]; list?: ListWire | null; onDone: (result: ImportWire) => void } = $props()

  const BYTES_MAX = 5_000_000
  const SEPARATORS: Array<{ value: CsvSeparator; label: () => string }> = [
    { value: ',', label: () => m.crm_import_sep_comma() },
    { value: ';', label: () => m.crm_import_sep_semicolon() },
    { value: '\t', label: () => m.crm_import_sep_tab() },
  ]

  const writable = $derived(attributes.filter((a) => a.on === 'record' && !a.computed && !a.archived && a.type !== 'ai'))

  let csv = $state<string | null>(null)
  let fileName = $state('')
  let separator = $state<CsvSeparator>(',')
  let headerRow = $state(true)
  let intoList = $state(true)
  let mapping = $state<Array<string | null>>([])
  let checked = $state<ImportWire | null>(null)
  let busy = $state(false)
  let shown = $state<Shown | null>(null)

  /** The file read with the chosen separator, or why it cannot be read (an unclosed quote). */
  const parsed = $derived.by((): { rows: string[][]; error: string | null } => {
    if (csv === null) return { rows: [], error: null }
    try {
      return { rows: parseCsv(csv, separator), error: null }
    } catch (err) {
      return { rows: [], error: err instanceof Error ? err.message : String(err) }
    }
  })
  const rows = $derived(parsed.rows)
  const width = $derived(columnCount(rows))
  const headers = $derived(Array.from({ length: width }, (_, i) => (headerRow ? (rows[0]?.[i] ?? '') : '') || m.crm_import_column({ n: i + 1 })))
  const sample = $derived(headerRow ? rows[1] : rows[0])
  const bodyRows = $derived(Math.max(0, rows.length - (headerRow ? 1 : 0)))

  function reset(): void {
    csv = null
    fileName = ''
    separator = ','
    headerRow = true
    intoList = true
    mapping = []
    checked = null
    shown = null
  }

  async function pick(e: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const file = e.currentTarget.files?.[0]
    checked = null
    shown = null
    if (!file) return
    if (file.size > BYTES_MAX) {
      shown = { error: m.crm_import_too_big(), agent: null, attempted: m.crm_attempted_import(), planLimit: false }
      return
    }
    fileName = file.name
    csv = await file.text()
    mapping = []
  }

  function setSeparator(s: CsvSeparator): void {
    separator = s
    checked = null
    mapping = Array.from({ length: width }, (_, i) => mapping[i] ?? null)
  }

  function map(i: number, slug: string): void {
    const next = Array.from({ length: width }, (_, k) => mapping[k] ?? null)
    next[i] = slug === '' ? null : slug
    mapping = next
    checked = null
  }

  const input = (dryRun: boolean) => ({
    object: object.slug,
    csv,
    separator,
    headerRow,
    mapping: Array.from({ length: width }, (_, i) => mapping[i] ?? null),
    ...(list && intoList ? { list: list.id } : {}),
    dryRun,
  })

  async function run(dryRun: boolean): Promise<void> {
    busy = true
    shown = null
    try {
      const out = await post<ImportWire>('importCsv', { input: input(dryRun) })
      if (dryRun) checked = out
      else {
        open = false
        reset()
        onDone(out)
      }
    } catch (err) {
      shown = shownOf(err, m.crm_attempted_import())
    } finally {
      busy = false
    }
  }

  const anyMapped = $derived(mapping.some((x) => x !== null))
  const select = 'h-8 rounded-md border border-input bg-background px-2 text-sm'
</script>

<Dialog.Root bind:open onOpenChange={(o) => !o && reset()}>
  <Dialog.Content class="max-h-[90vh] max-w-2xl overflow-y-auto" data-testid="crm-import">
    <Dialog.Header>
      <Dialog.Title>{m.crm_import_title({ plural: object.plural })}</Dialog.Title>
      <Dialog.Description>{m.crm_import_intro()}</Dialog.Description>
    </Dialog.Header>

    <div class="mt-2 flex flex-col gap-4">
      <div class="flex flex-wrap items-end gap-3">
        <div class="flex flex-col gap-1.5">
          <Label for="crm-import-file">{m.crm_import_file()}</Label>
          <input id="crm-import-file" type="file" accept=".csv,text/csv" class="text-sm" onchange={pick} data-testid="crm-import-file" />
        </div>
        <div class="flex flex-col gap-1.5">
          <Label for="crm-import-sep">{m.crm_import_separator()}</Label>
          <select id="crm-import-sep" class={select} value={separator} onchange={(e) => setSeparator(e.currentTarget.value as CsvSeparator)}>
            {#each SEPARATORS as s (s.value)}<option value={s.value}>{s.label()}</option>{/each}
          </select>
        </div>
        <label class="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" class="size-4" checked={headerRow} onchange={(e) => ((headerRow = e.currentTarget.checked), (checked = null))} />
          {m.crm_import_header_row()}
        </label>
      </div>

      {#if parsed.error}
        <ErrorNotice class="text-xs" error={m.crm_import_unreadable({ reason: parsed.error })} attempted={m.crm_attempted_import()} />
      {:else if csv !== null}
        <p class="text-xs text-muted-foreground">{m.crm_import_file_rows({ name: fileName, rows: bodyRows, columns: width })}</p>
        <div class="overflow-x-auto rounded-lg border border-border">
          <table class="w-full text-sm" data-testid="crm-import-mapping">
            <thead class="bg-muted/50 text-xs text-muted-foreground">
              <tr><th class="px-3 py-2 text-left font-medium">{m.crm_import_col_column()}</th><th class="px-3 py-2 text-left font-medium">{m.crm_import_col_sample()}</th><th class="px-3 py-2 text-left font-medium">{m.crm_import_col_field()}</th></tr>
            </thead>
            <tbody class="divide-y divide-border">
              {#each headers as h, i (i)}
                <tr>
                  <td class="max-w-[12rem] truncate px-3 py-1.5">{h}</td>
                  <td class="max-w-[14rem] truncate px-3 py-1.5 text-muted-foreground">{sample?.[i] ?? ''}</td>
                  <td class="px-3 py-1.5">
                    <select class={select} value={mapping[i] ?? ''} onchange={(e) => map(i, e.currentTarget.value)} aria-label={m.crm_import_field_for({ column: h })} data-testid="crm-import-map">
                      <option value="">{m.crm_import_skip()}</option>
                      {#each writable as a (a.id)}<option value={a.slug}>{a.title}</option>{/each}
                    </select>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        {#if list}
          <label class="flex items-center gap-2 text-sm">
            <input type="checkbox" class="size-4" checked={intoList} onchange={(e) => ((intoList = e.currentTarget.checked), (checked = null))} />
            {m.crm_import_into_list({ list: list.title })}
          </label>
        {/if}
      {/if}

      {#if checked}
        <div class="rounded-lg border border-border p-3 text-sm" data-testid="crm-import-checked">
          <p>{m.crm_import_would({ created: checked.created, updated: checked.updated, failed: checked.failed.length })}</p>
          {#if checked.failed.length}
            <ul class="mt-2 max-h-40 list-disc overflow-y-auto pl-5 text-xs text-muted-foreground">
              {#each checked.failed.slice(0, 50) as f (f.row)}<li>{m.crm_import_row_failed({ row: f.row, error: f.error })}</li>{/each}
            </ul>
          {/if}
        </div>
      {/if}

      {#if shown}<ErrorNotice class="text-xs" error={shown.error} agent={shown.agent} attempted={shown.attempted} />{/if}
    </div>

    <Dialog.Footer class="mt-4">
      <Button
        type="button"
        variant="outline"
        onclick={() => {
          open = false
          reset()
        }}>{m.crm_cancel()}</Button
      >
      <Button type="button" variant="outline" disabled={busy || csv === null || !anyMapped} onclick={() => run(true)} data-testid="crm-import-check">{m.crm_import_check()}</Button>
      <Button type="button" disabled={busy || checked === null || checked.created + checked.updated === 0} onclick={() => run(false)} data-testid="crm-import-run">{m.crm_import_run()}</Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

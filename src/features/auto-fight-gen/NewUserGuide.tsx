import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Divider,
  H4,
} from '@blueprintjs/core'

import { FC } from 'react'

import { useTranslation } from '../../i18n/i18n'

const exampleTableClass =
  'border-collapse whitespace-nowrap text-center text-sm [&_td]:border [&_td]:border-slate-400 [&_td]:px-2 [&_td]:py-1'
const exampleFill = {
  yellow: 'bg-yellow-200 text-slate-900',
  blue: 'bg-sky-200 text-slate-900',
}
export interface NewUserGuideProps {
  isOpen: boolean
  onAcknowledge: () => void
  onClose: () => void
}

export const NewUserGuide: FC<NewUserGuideProps> = ({
  isOpen,
  onAcknowledge,
  onClose,
}) => {
  const t = useTranslation()
  const guide = t.components.editor.source.XlsxImporter.newUserGuide

  const symbolRows = [
    guide.symbol_table.round,
    guide.symbol_table.ultimate,
    guide.symbol_table.down,
    guide.symbol_table.normal,
    guide.symbol_table.special,
  ]

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={guide.title}
      icon="th"
      portalClassName="z-[3110]"
      className="w-[92vw] max-w-[720px] !bg-white dark:!bg-[#383e47]"
      style={{ maxHeight: '90vh' }}
    >
      <DialogBody className="max-h-[70vh] overflow-y-auto text-slate-700 dark:text-slate-100">
        <section>
          <H4 className="mb-2">{guide.layout.title}</H4>
          <ul className="mb-3 list-disc space-y-1 pl-5 text-sm">
            <li>{guide.layout.description}</li>
            <li>{guide.layout.cell_format}</li>
            <li>
              {guide.layout.rounds} {guide.layout.merge}
              <br />
              {guide.layout.merge_rule}
            </li>
          </ul>
          <div className="flex flex-wrap items-start gap-x-6 gap-y-3 overflow-x-auto">
            <table className={exampleTableClass}>
              <caption className="mb-1 text-left">{guide.layout.example_without_rounds}</caption>
              <tbody>
                <tr>
                  <td>1圈</td>
                  <td>2↑</td>
                  <td>3↓↓</td>
                  <td>5A</td>
                  <td>6A</td>
                </tr>
                <tr>
                  <td>↑</td>
                  <td>4A</td>
                  <td>A</td>
                  <td>A</td>
                  <td>1↓</td>
                </tr>
              </tbody>
            </table>
            <div className="min-w-0 max-w-full">
              <table className={exampleTableClass}>
                <caption className="mb-1 text-left">{guide.layout.example_with_rounds}</caption>
                <tbody>
                  <tr>
                    <td>1</td>
                    <td>4A↓</td>
                    <td>5↓</td>
                    <td>1A</td>
                    <td>2A</td>
                    <td>3↓</td>
                  </tr>
                  <tr>
                    <td rowSpan={2}>2</td>
                    <td>2↑</td>
                    <td>5↑</td>
                    <td>6↑</td>
                    <td>1A4圈</td>
                    <td>3↓↓↓</td>
                  </tr>
                  <tr>
                    <td />
                    <td>3A</td>
                    <td>1↑</td>
                    <td>4A5↑</td>
                    <td>2↓↓↓</td>
                  </tr>
                </tbody>
              </table>
              <p className="mb-0 mt-1 text-xs text-slate-600 dark:text-slate-400">
                {guide.layout.merge_example_note}
              </p>
            </div>
          </div>
          <p className="mb-0 mt-1 text-[11px] leading-4 text-slate-500/50 dark:text-slate-400/80">
            {guide.layout.round_column_import_note}
          </p>
        </section>

        <Divider className="my-4" />

        <section>
          <H4 className="mb-2">{guide.enemy_color.title}</H4>
          <p className="mb-2 text-sm">{guide.enemy_color.description}</p>
          <table className={exampleTableClass}>
            <tbody>
              <tr>
                <td className={exampleFill.yellow}>1A</td>
                <td>2↑</td>
                <td className={exampleFill.blue}>3A</td>
                <td>4↓</td>
                <td>5A</td>
              </tr>
            </tbody>
          </table>
        </section>

        <Divider className="my-4" />

        <section>
          <H4 className="mb-2">{guide.symbol_table.title}</H4>
          <div className="overflow-hidden rounded-md border border-slate-300 dark:border-slate-600">
            <table className="w-full table-fixed border-collapse text-sm text-slate-700 dark:text-slate-100">
              <thead>
                <tr className="border-b border-slate-300 bg-slate-100 text-left dark:border-slate-600 dark:bg-slate-700/50">
                  <th className="w-1/4 py-1.5 pr-3 font-semibold">
                    {guide.symbol_table.header_action}
                  </th>
                  <th className="w-1/3 py-1.5 pr-3 font-semibold">
                    {guide.symbol_table.header_symbols}
                  </th>
                  <th className="py-1.5 font-semibold">
                    {guide.symbol_table.header_recommended}
                  </th>
                </tr>
              </thead>
              <tbody>
                {symbolRows.map((row) => (
                  <tr
                    key={row.action}
                    className="border-b border-slate-200 bg-white last:border-b-0 dark:border-slate-600 dark:bg-slate-800/60"
                  >
                    <td className="py-1.5 pr-3">{row.action}</td>
                    <td className="py-1.5 pr-3 font-mono">{row.symbols}</td>
                    <td className="py-1.5">
                      <code className="rounded bg-slate-200 px-1.5 py-0.5 text-slate-700 dark:bg-slate-700 dark:text-slate-100">
                        {row.recommended}
                      </code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <Divider className="my-4" />

        <section>
          <H4 className="mb-2">{guide.action_writing.title}</H4>
          <ul className="mb-0 list-disc space-y-1 pl-5 text-sm">
            <li>
              <strong>{guide.action_writing.unnumbered.title}：</strong>
              {guide.action_writing.unnumbered.description}
            </li>
            <li>
              <strong>{guide.action_writing.repeated.title}：</strong>
              {guide.action_writing.repeated.description}
            </li>
          </ul>
        </section>
      </DialogBody>
      <DialogFooter
        actions={
          <Button intent="primary" onClick={onAcknowledge}>
            {guide.acknowledge_button}
          </Button>
        }
      />
    </Dialog>
  )
}

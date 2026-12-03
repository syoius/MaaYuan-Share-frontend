import { getDefaultStore } from 'jotai'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

import translations from '../../../i18n/generated/cn'
import { rawTranslationsAtom } from '../../../i18n/i18n'
import { XlsxImporter } from './XlsxImporter'

vi.mock('../../Toaster', () => ({ AppToaster: { show: vi.fn() } }))

it('shows an updated import guide until the user acknowledges that revision', async () => {
  const oldKey = 'import.guide.skipped'
  const revisionKey = 'import.guide.acknowledgedRevision'
  const store = getDefaultStore()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

  const guide = translations.components.editor.source.XlsxImporter.newUserGuide
  const setRevision = (revision: string) => {
    const data = structuredClone(translations)
    const copy: { revision: string } = data.components.editor.source.XlsxImporter.newUserGuide
    copy.revision = revision
    store.set(rawTranslationsAtom, { language: 'cn', data })
  }
  const open = () => act(() => host.querySelector<HTMLElement>('.bp4-menu-item')!.click())
  const dialog = () => document.querySelector<HTMLElement>('.bp4-dialog')
  const acknowledge = () => act(() => {
    const button = Array.from(dialog()!.querySelectorAll('button')).find(
      (item) => item.textContent === guide.acknowledge_button,
    )
    button!.click()
  })

  try {
    localStorage.setItem(oldKey, '1')
    setRevision('previous-guide')
    await act(() => root.render(createElement(XlsxImporter, { onImport: vi.fn() })))
    const pickFile = vi.spyOn(host.querySelector('input')!, 'click').mockImplementation(() => {})

    await open()
    expect(dialog()?.textContent).toContain(guide.title)
    expect(pickFile).not.toHaveBeenCalled()
    await acknowledge()
    expect(localStorage.getItem(revisionKey)).toBe('previous-guide')
    expect(pickFile).toHaveBeenCalledTimes(1)

    await open()
    expect(pickFile).toHaveBeenCalledTimes(2)

    await act(() => setRevision(guide.revision))
    await open()
    expect(dialog()?.textContent).toContain(guide.title)
    expect(pickFile).toHaveBeenCalledTimes(2)
    await acknowledge()
    expect(localStorage.getItem(revisionKey)).toBe(guide.revision)
    await open()
    expect(pickFile).toHaveBeenCalledTimes(4)
  } finally {
    await act(() => root.unmount())
    host.remove()
    localStorage.removeItem(oldKey)
    localStorage.removeItem(revisionKey)
  }
})

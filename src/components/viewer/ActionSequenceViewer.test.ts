import { act, createElement } from 'react'
import { type Root, createRoot } from 'react-dom/client'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import { CopilotDocV1 } from '../../models/copilot.schema'
import type { Operation } from '../../models/operation'
import cn from '../../i18n/generated/cn'
import { ActionSequenceViewer } from './ActionSequenceViewer'

vi.mock('../../i18n/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../i18n/i18n')>()
  return {
    ...actual,
    useTranslation: () => ({
      components: {
        editor2: cn.components.editor2,
        viewer: {
          OperationViewer: {
            action_table_no_actions: '无动作',
            action_table_other_actions: '其他动作',
            action_table_slot_placeholder: ({ slot }: { slot: number }) =>
              `${slot}号位`,
            action_table_slot_position: ({ slot }: { slot: number }) =>
              `${slot}号位`,
            action_view_mode_flow: '动作链视图',
            action_view_mode_table: '类表格视图',
            action_slot_extra_delay: cn.components.viewer.OperationViewer.action_slot_extra_delay,
            no_actions: '没有动作',
            no_actions_defined: '未定义动作',
            round_action_count: ({ count }: { count: number }) =>
              `${count} 个动作`,
            round_title: ({ round }: { round: number }) => `第 ${round} 回合`,
          },
        },
      },
    }),
  }
})

const reactTestEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT: boolean
}

function createOperation() {
  return {
    parsedContent: {
      actions: [
        {
          doc: '第1回合·动作1 [1普]',
          type: CopilotDocV1.Type.Output,
        },
      ],
      doc: { title: '测试作业', details: '' },
      minimumRequired: 'v1.0.0',
      opers: [],
      stageName: '1-1',
    },
  } as unknown as Operation
}

describe('action sequence viewer share image mode', () => {
  let container: HTMLDivElement
  let root: Root

  beforeAll(() => {
    reactTestEnvironment.IS_REACT_ACT_ENVIRONMENT = true
  })

  afterAll(() => {
    reactTestEnvironment.IS_REACT_ACT_ENVIRONMENT = false
  })

  beforeEach(() => {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
  })

  it('adds a share image option and switches to its content', async () => {
    await act(async () => {
      root.render(
        createElement(ActionSequenceViewer, {
          operation: createOperation(),
          shareImage: createElement('img', {
            alt: '作者配置的作战编排分享图',
          }),
        }),
      )
    })

    const shareButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === '分享图',
    )
    expect(shareButton).toBeDefined()

    await act(async () => shareButton?.click())

    expect(
      container.querySelector('img[alt="作者配置的作战编排分享图"]'),
    ).not.toBeNull()
  })

  it('keeps the original options when no share image is available', async () => {
    await act(async () => {
      root.render(
        createElement(ActionSequenceViewer, {
          operation: createOperation(),
        }),
      )
    })

    expect(
      Array.from(container.querySelectorAll('button')).some(
        (button) => button.textContent === '分享图',
      ),
    ).toBe(false)
    expect(container.textContent).not.toContain('司命设置')
  })

  it('lets narrow table cells expand extra actions without grouping them', async () => {
    const operation = createOperation()
    operation.parsedContent.actions = [
      '额外:等待:1000',
      '额外:等待:1000',
      '额外:等待:2000',
      '额外:等待:1000',
      '1普',
      '额外:等待:1000',
      '1普',
    ].map((token, index) => ({
      doc: `第1回合·动作${index + 1} [${token}]`,
      type: CopilotDocV1.Type.Output,
    }))

    await act(async () =>
      root.render(createElement(ActionSequenceViewer, { operation, isOpen: true })),
    )
    const tableButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === '类表格视图',
    )
    await act(async () => tableButton?.click())

    const toggle = container.querySelector<HTMLButtonElement>('tbody button[aria-expanded]')!
    const remaining = document.getElementById(toggle.getAttribute('aria-controls')!)!
    const chips = Array.from(container.querySelectorAll('tbody .editor-round-chip'))
    expect(chips.map((chip) => chip.firstElementChild?.firstChild?.textContent)).toEqual([
      '1', '2', '3', '4', '5', '6', '7',
    ])
    expect(toggle.textContent).toBe('+4')
    expect(toggle.classList.contains('lg:hidden')).toBe(true)
    expect(remaining.classList.contains('hidden')).toBe(true)
    expect(remaining.classList.contains('lg:contents')).toBe(true)

    await act(async () => toggle.click())
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(remaining.classList.contains('hidden')).toBe(false)
    expect(remaining.querySelectorAll('.editor-round-chip')).toHaveLength(4)

    await act(async () => toggle.click())
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(remaining.classList.contains('hidden')).toBe(true)
  })

  it('keeps saved SiMing delays visible when collapsed and below the expanded action list', async () => {
    const operation = createOperation()
    operation.parsedContent.actions = undefined
    operation.parsedContent.simingActions = {
      抄作业自定义延时: {
        attackDelay: '2300',
        ultDelay: '5000',
        defenseDelay: '2000',
        slotExtraDelays: {
          '2': { attack: 3000, rounds: '2,4-6' },
          '3': { ultimate: 1 },
        },
      },
      检测回合1: { postDelay: 1500 },
      回合1行动1: { textDoc: '2普', postDelay: 2300 },
    }
    await act(async () =>
      root.render(createElement(ActionSequenceViewer, { operation, isOpen: false })),
    )
    expect(container.querySelector('table')).toBeNull()
    const summary = container.querySelector('h4')!
    expect(summary.textContent).toBe('司命设置')

    await act(async () =>
      root.render(createElement(ActionSequenceViewer, { operation, isOpen: true })),
    )

    const viewButton = (label: string) => Array.from(container.querySelectorAll('button'))
      .find((button) => button.textContent === label)
    await act(async () => viewButton('类表格视图')?.click())

    const table = container.querySelector('table')!
    expect(container.querySelector('h4')).toBe(summary)
    expect(table.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    const settings = summary.closest('section')!.textContent
    expect(summary.parentElement?.querySelector('dl')).not.toBeNull()
    expect(summary.closest('section')?.querySelector('h5')?.textContent).toBe('额外延时')
    expect(settings).toContain('普攻2.3 s')
    expect(settings).toContain('大招5 s')
    expect(settings).toContain('下拉2 s')
    expect(settings).toContain('回合前等待1.5 s')
    expect(settings).toContain('2号位普攻 +3 s生效回合 2,4-6')
    expect(settings).toContain('3号位大招 +0.001 s全部回合')

    await act(async () => viewButton('动作链视图')?.click())
    expect(container.querySelector('table')).toBeNull()
    expect(container.querySelector('h4')?.textContent).toBe('司命设置')
  })
})

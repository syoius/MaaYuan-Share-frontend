import { describe, expect, it } from 'vitest'
import { CFB, utils, write } from 'xlsx'

import {
  type ConvertOptions,
  convertXlsxToAutoFightJson,
  detectXlsxPalette,
} from './convert'

type CellValue = number | string | null
type Node = { text_doc?: string; next?: string[] }

const workbook = (rows: CellValue[][], merges: string[] = []): ArrayBuffer => {
  const sheet = utils.aoa_to_sheet(rows)
  sheet['!merges'] = merges.map((range) => utils.decode_range(range))
  const book = utils.book_new()
  utils.book_append_sheet(book, sheet, '动作')
  return write(book, { type: 'array', bookType: 'xlsx' })
}

const convert = (
  bytes: ArrayBuffer,
  options?: ConvertOptions,
): Record<string, Node> =>
  JSON.parse(convertXlsxToAutoFightJson(bytes, options))

const roundActions = (graph: Record<string, Node>, round: number) => {
  const docs: Array<string | undefined> = []
  let key = graph[`检测回合${round}`].next?.[0]
  while (key?.startsWith(`回合${round}行动`)) {
    docs.push(graph[key].text_doc)
    key = graph[key].next?.[0]
  }
  return docs
}

describe('AutoFightGen Excel import', () => {
  it("keeps a legacy table's stations and ignores its right-hand notes", () => {
    const rows = [
      ['1A', null, '2↑', null, '3A', '1A备注'],
      [1, '1A', null, '2↓'],
    ]
    const graph = convert(workbook(rows))
    expect(roundActions(graph, 1)).toEqual(['1普', '3大', '5普'])
    expect(roundActions(graph, 2)).toEqual(['2普', '4下'])
  })

  it('appends the rewind row to round five and starts round six at its actual row', () => {
    const graph = convert(
      workbook(
        [
          [1, 'A'],
          ['2回合', 'A'],
          ['第 3 回合', 'A'],
          ['回合4', 'A'],
          ['第五回合', '2↑', '5↑', '3A', '4↑', '1↑'],
          [null, '5↓', '4↑', '2↑', '3A', '1A', '回溯'],
          [6, '↑', '4A', 'A', 'A', '1↓'],
        ],
        ['A5:A6'],
      ),
    )
    expect(roundActions(graph, 5)).toEqual([
      '5大',
      '1大',
      '3普',
      '4大',
      '2大',
      '5普',
      '3大',
      '4普',
      '2大',
      '1下',
    ])
    expect(graph['回合5行动10'].next).toEqual(['抄作业战斗胜利', '检测回合6'])
    expect(roundActions(graph, 6)).toEqual(['5下', '1大', '3普', '2普', '4普'])
    expect(graph['检测回合7']).toBeUndefined()
  })

  it('expands consecutive symbols and retains sparse station columns across three merged rows', () => {
    const graph = convert(
      workbook(
        [
          [1, '1A', '2↓↓↓', '3A', '4A', '5A'],
          [null, null, null, '1↑'],
          [null, null, '1A'],
        ],
        ['A1:A3'],
      ),
    )
    expect(roundActions(graph, 1)).toEqual([
      '1普',
      '2下',
      '2下',
      '2下',
      '3普',
      '4普',
      '5普',
      '3大',
      '2普',
    ])
    expect(graph['回合1行动9'].next).toBeUndefined()
    expect(graph['检测回合2']).toBeUndefined()
  })

  it('supports sparse short tables and ignores blank and note-only rows', () => {
    expect(
      roundActions(
        convert(workbook([['1回合', null, null, null, null, '1A']])),
        1,
      ),
    ).toEqual(['5普'])
    expect(
      roundActions(convert(workbook([[1, null, null, null, null, '1A']])), 1),
    ).toEqual(['5普'])
    const graph = convert(
      workbook(
        [
          [1, null, '1A'],
          [null, null, null, null, '1↑'],
          [],
          [null, null, null, null, null, null, '分隔备注'],
          [2, null, '1↓'],
        ],
        ['A1:A2', 'G4:H4'],
      ),
    )
    expect(roundActions(graph, 1)).toEqual(['2普', '4大'])
    expect(roundActions(graph, 2)).toEqual(['2下'])
  })

  it.each([
    ['一', '二'],
    ['一回合', '二 回合'],
    ['第一回合', '第二回合'],
    ['1 回合', '回合二'],
  ])('recognizes round labels %s and %s', (first, second) => {
    const graph = convert(workbook([[first, '1A'], [second, null, '1↑']]))
    expect(roundActions(graph, 1)).toEqual(['1普'])
    expect(roundActions(graph, 2)).toEqual(['2大'])
  })

  it('recognizes Chinese tens and zero placeholders', () => {
    const rows = Array.from({ length: 99 }, (_, i) => [i + 1, '1A'])
    rows[9][0] = '第十回合'
    rows[10][0] = '十一回合'
    rows.push(['第一百回合', '1A'], ['一百零一', '1A'])
    const graph = convert(workbook(rows))
    expect(roundActions(graph, 10)).toEqual(['1普'])
    expect(roundActions(graph, 11)).toEqual(['1普'])
    expect(roundActions(graph, 101)).toEqual(['1普'])
  })

  it.each<{
    rows: CellValue[][]
    merges?: string[]
    row: number
    reason: string
  }>([
    {
      rows: [
        ['回合', '1号位'],
        [1, 'A'],
        [2, 'A'],
      ],
      row: 1,
      reason: 'round_sequence',
    },
    {
      rows: [
        [1, 'A'],
        [3, 'A'],
      ],
      row: 2,
      reason: 'round_sequence',
    },
    {
      rows: [
        [1, 'A'],
        [1, 'A'],
      ],
      row: 2,
      reason: 'round_sequence',
    },
    {
      rows: [
        [1, 'A'],
        [null, 'A'],
        [2, 'A'],
      ],
      row: 2,
      reason: 'missing_round',
    },
    {
      rows: [
        [1, 'A'],
        [null, 'A'],
        [2, 'A'],
      ],
      merges: ['A1:B2'],
      row: 1,
      reason: 'invalid_merge',
    },
    { rows: [[1, 'A'], [2]], row: 2, reason: 'empty_round' },
    { rows: [['第一回合', 'A'], ['一二', 'A']], row: 2, reason: 'round_sequence' },
  ])('reports row $row for $reason', ({ rows, merges, row, reason }) => {
    expect(() => convert(workbook(rows, merges))).toThrow(
      `Excel row ${row}: ${reason}`,
    )
  })

  it('uses per-action fills on both rows and leaves label and note colors out of the palette', () => {
    const file = workbook(
      [
        [1, '1A'],
        [null, '1↑', null, null, null, null, '回溯'],
        [2, '1A'],
      ],
      ['A1:A2'],
    )
    // SheetJS CE writes values and merges, so add actual OOXML fills to this test workbook.
    const zip = CFB.read(new Uint8Array(file), { type: 'array' })
    const updateXml = (path: string, transform: (xml: string) => string) => {
      const entry = CFB.find(zip, path)
      entry.content = Buffer.from(
        transform(Buffer.from(entry.content).toString('utf8')),
      )
      entry.size = entry.content.length
    }
    updateXml('/xl/styles.xml', (xml) => {
      const colors = ['FF0000FF', 'FFFF0000']
      const fills = colors
        .map(
          (rgb) =>
            `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/></patternFill></fill>`,
        )
        .join('')
      const xfs = colors
        .map(
          (_, i) =>
            `<xf numFmtId="0" fontId="0" fillId="${i + 2}" borderId="0" xfId="0" applyFill="1"/>`,
        )
        .join('')
      return xml
        .replace('<fills count="2">', '<fills count="4">')
        .replace('</fills>', `${fills}</fills>`)
        .replace('<cellXfs count="1">', '<cellXfs count="3">')
        .replace('</cellXfs>', `${xfs}</cellXfs>`)
    })
    updateXml('/xl/worksheets/sheet1.xml', (xml) =>
      xml.replace(
        /<c r="(A1|B2|G2)"/g,
        (_, address) => `<c r="${address}" s="${address === 'B2' ? 1 : 2}"`,
      ),
    )
    const colored = Uint8Array.from(
      CFB.write(zip, { type: 'buffer', fileType: 'zip' }),
    ).buffer
    const palette = detectXlsxPalette(colored).map(({ rgb }) => rgb)
    expect(palette).toEqual(['#FFFFFF', '#0000FF'])
    expect(
      detectXlsxPalette(colored, { defaultColorHex: '#CCCCCC' }).map(({ rgb }) => rgb),
    ).toEqual(['#CCCCCC', '#0000FF'])
    expect(roundActions(convert(colored), 1)).toEqual(['1普', '1大'])
    const mapped = convert(colored, {
      useColor: true,
      colorList: ['A', 'B'],
      paletteHexList: palette,
      colorTokenList: ['A', 'B'],
    })
    expect(roundActions(mapped, 1)).toEqual(['1普', '右侧目标', '1大'])
    expect(mapped['回合1行动3'].next).toEqual(['抄作业战斗胜利', '检测回合2'])
    expect(roundActions(mapped, 2).at(-1)).toBe('1普')
  })
})

export type ImportFormat = 'simple' | 'sheets'

export interface ParsedSubjectTopic {
  subject: string
  topic: string
  totalQuestions: number
  totalCorrect: number
  hasQuestionStats: boolean
}

export interface InvalidImportLine {
  lineNumber: number
  content: string
  reason: string
}

export interface ParsedImportResult {
  format: ImportFormat
  entries: ParsedSubjectTopic[]
  skippedHeader: boolean
  skippedMetaRows: number
  duplicateCount: number
  mergedStatsCount: number
  invalidLines: InvalidImportLine[]
}

const SIMPLE_HEADER_SUBJECT_KEYWORDS = new Set(['materia', 'disciplina', 'subject'])
const SIMPLE_HEADER_TOPIC_KEYWORDS = new Set(['topico', 'assunto', 'topic'])

export function normalizeKey(value: string): string {
  return value.trim().toLocaleLowerCase('pt-BR')
}

function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

function cleanCell(value: string | undefined): string {
  if (!value) return ''
  return value.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * RFC 4180 CSV parser supporting quoted fields with embedded delimiters,
 * escaped quotes (""), and newlines inside quoted cells.
 */
function parseCsvRows(text: string, delimiter: string): Array<{ lineNumber: number; cells: string[] }> {
  const rows: Array<{ lineNumber: number; cells: string[] }> = []
  let currentRow: string[] = []
  let currentField = ''
  let inQuotes = false
  let lineNumber = 1
  let rowStartLine = 1

  const pushRow = () => {
    currentRow.push(currentField)
    rows.push({ lineNumber: rowStartLine, cells: currentRow })
    currentRow = []
    currentField = ''
  }

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]
    const nextChar = text[i + 1]

    if (char === '"') {
      if (inQuotes && nextChar === '"') {
        currentField += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
      continue
    }

    if (!inQuotes && char === delimiter) {
      currentRow.push(currentField)
      currentField = ''
      continue
    }

    if (!inQuotes && (char === '\n' || char === '\r')) {
      if (char === '\r' && nextChar === '\n') {
        i += 1
      }
      pushRow()
      lineNumber += 1
      rowStartLine = lineNumber
      continue
    }

    if (char === '\n') {
      lineNumber += 1
    } else if (char === '\r' && nextChar !== '\n') {
      lineNumber += 1
    }

    currentField += char
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    pushRow()
  }

  return rows
}

function detectDelimiter(text: string): string {
  const sampleLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 20)

  const candidates = [',', ';', '\t']
  const countUnquoted = (line: string, delim: string): number => {
    let count = 0
    let inQuotes = false
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i]
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') i += 1
        else inQuotes = !inQuotes
      } else if (!inQuotes && char === delim) {
        count += 1
      }
    }
    return count
  }

  // Prefer delimiter that cleanly reveals a Google Sheets header ("Sessão" + "Matéria")
  for (const delim of candidates) {
    for (const line of sampleLines) {
      const norm = normalizeHeader(line)
      if (!norm.includes('sessao') || !norm.includes('materia')) continue
      const cells = parseCsvRows(line, delim)[0]?.cells.map(normalizeHeader) ?? []
      const hasSessao = cells.some((c) => c === 'sessao' || c.startsWith('sessao '))
      const hasMateria = cells.some((c) => c === 'materia' || c.startsWith('materia '))
      if (hasSessao && hasMateria) {
        return delim
      }
    }
  }

  // Otherwise choose the delimiter with the highest total count (preferring ';' on ties for simple format)
  const scores = {
    ';': sampleLines.reduce((acc, line) => acc + countUnquoted(line, ';'), 0),
    '\t': sampleLines.reduce((acc, line) => acc + countUnquoted(line, '\t'), 0),
    ',': sampleLines.reduce((acc, line) => acc + countUnquoted(line, ','), 0),
  }

  if (scores[';'] >= scores['\t'] && scores[';'] >= scores[','] && scores[';'] > 0) return ';'
  if (scores['\t'] >= scores[','] && scores['\t'] > 0) return '\t'
  if (scores[','] > 0) return ','
  return ';'
}

interface SheetsHeaderInfo {
  rowIndex: number
  sessionIdx: number
  subjectIdx: number
  topicIdx: number
  questionsIdx: number
  correctIdx: number
}

function findSheetsHeader(rows: Array<{ lineNumber: number; cells: string[] }>): SheetsHeaderInfo | null {
  const maxScanRows = Math.min(rows.length, 30)

  for (let rowIndex = 0; rowIndex < maxScanRows; rowIndex += 1) {
    const normalizedCells = rows[rowIndex].cells.map(normalizeHeader)
    const sessionIdx = normalizedCells.findIndex(
      (cell) => cell === 'sessao' || cell.startsWith('sessao '),
    )
    const subjectIdx = normalizedCells.findIndex(
      (cell) => cell === 'materia' || cell.startsWith('materia '),
    )

    if (sessionIdx === -1 || subjectIdx === -1) continue

    let topicIdx = normalizedCells.findIndex(
      (cell) => cell.includes('assunto') && cell.includes('bateria'),
    )
    if (topicIdx === -1) {
      topicIdx = normalizedCells.findIndex((cell) => cell.includes('assunto'))
    }
    if (topicIdx === -1) {
      topicIdx = normalizedCells.findIndex((cell) => cell.includes('topico'))
    }

    const questionsIdx = normalizedCells.findIndex(
      (cell) =>
        (cell === 'questoes' || cell.includes('questoes') || cell === 'total_questions') &&
        !cell.includes('%') &&
        !cell.includes('meta'),
    )

    const correctIdx = normalizedCells.findIndex(
      (cell) =>
        (cell === 'acertos' || cell.includes('acertos') || cell === 'total_correct') &&
        !cell.includes('%'),
    )

    if (topicIdx === -1) continue

    return {
      rowIndex,
      sessionIdx,
      subjectIdx,
      topicIdx,
      questionsIdx,
      correctIdx,
    }
  }

  return null
}

function isSummaryRow(cells: string[], sessionCell: string, subjectCell: string, topicCell: string): boolean {
  const summaryPattern =
    /^(total\s*\/\s*desempenho|total|subtotal|desempenho|resumo|media)(\s+(geral|acumulado|final|total|do\s+ciclo|\/.*))?$/i

  const candidates = [sessionCell, subjectCell, topicCell, ...cells.slice(0, 3)]
  return candidates.some((cell) => {
    const normalized = normalizeHeader(cell)
    if (!normalized) return false
    return (
      normalized.includes('total / desempenho') ||
      normalized.includes('total/desempenho') ||
      summaryPattern.test(normalized)
    )
  })
}

function parseNonNegativeInt(raw: string | undefined): number | null {
  const cleaned = cleanCell(raw)
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned === '--') {
    return null
  }

  // Handle Brazilian thousands separator (e.g. "1.200") and decimal comma (e.g. "30,0")
  let normalized = cleaned.replace(/\s+/g, '')
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(normalized)) {
    normalized = normalized.replace(/\./g, '').replace(',', '.')
  } else if (/^\d+,\d+$/.test(normalized)) {
    normalized = normalized.replace(',', '.')
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return null
  }

  const parsed = Number(normalized)
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null
  }

  return Math.round(parsed)
}

function parseSheetsCsv(
  rows: Array<{ lineNumber: number; cells: string[] }>,
  header: SheetsHeaderInfo,
): ParsedImportResult {
  const entries: ParsedSubjectTopic[] = []
  const entryIndexByKey = new Map<string, number>()
  const invalidLines: InvalidImportLine[] = []
  let skippedMetaRows = 0
  let duplicateCount = 0
  let mergedStatsCount = 0

  // Rows above header (e.g. "CICLO ATUAL" or blank title rows)
  for (let i = 0; i < header.rowIndex; i += 1) {
    const hasContent = rows[i].cells.some((c) => cleanCell(c).length > 0)
    if (hasContent) skippedMetaRows += 1
  }

  for (let i = header.rowIndex + 1; i < rows.length; i += 1) {
    const { cells } = rows[i]
    const session = cleanCell(cells[header.sessionIdx])
    const subject = cleanCell(cells[header.subjectIdx])
    const topic = cleanCell(cells[header.topicIdx])

    const allEmpty = cells.every((c) => cleanCell(c).length === 0)
    if (allEmpty) continue

    if (isSummaryRow(cells, session, subject, topic)) {
      skippedMetaRows += 1
      continue
    }

    // Empty/placeholder cycle rows like "66,,,,,,,,PENDENTE,"
    if (!subject || !topic) {
      skippedMetaRows += 1
      continue
    }

    const parsedQuestions =
      header.questionsIdx >= 0 ? parseNonNegativeInt(cells[header.questionsIdx]) : null
    const parsedCorrect =
      header.correctIdx >= 0 ? parseNonNegativeInt(cells[header.correctIdx]) : null

    const hasQuestionStats = parsedQuestions !== null || parsedCorrect !== null
    const totalQuestions = parsedQuestions ?? 0
    const totalCorrect =
      totalQuestions > 0 ? Math.min(parsedCorrect ?? 0, totalQuestions) : 0

    const pairKey = `${normalizeKey(subject)}::${normalizeKey(topic)}`
    const existingIndex = entryIndexByKey.get(pairKey)

    if (existingIndex !== undefined) {
      duplicateCount += 1
      if (hasQuestionStats && totalQuestions > 0) {
        const existing = entries[existingIndex]
        existing.totalQuestions += totalQuestions
        existing.totalCorrect = Math.min(
          existing.totalCorrect + totalCorrect,
          existing.totalQuestions,
        )
        existing.hasQuestionStats = true
        mergedStatsCount += 1
      }
      continue
    }

    entryIndexByKey.set(pairKey, entries.length)
    entries.push({
      subject,
      topic,
      totalQuestions,
      totalCorrect,
      hasQuestionStats: hasQuestionStats && totalQuestions > 0,
    })
  }

  return {
    format: 'sheets',
    entries,
    skippedHeader: true,
    skippedMetaRows,
    duplicateCount,
    mergedStatsCount,
    invalidLines,
  }
}

function parseSimpleCsv(rawText: string): ParsedImportResult {
  const lines = rawText.split(/\r?\n/)
  const entries: ParsedSubjectTopic[] = []
  const invalidLines: InvalidImportLine[] = []
  const seenPairs = new Set<string>()
  let skippedHeader = false
  let duplicateCount = 0
  let checkedFirstContentLine = false

  lines.forEach((rawLine, index) => {
    const trimmed = rawLine.trim()
    if (!trimmed) return

    const delimiter = trimmed.includes(';') ? ';' : trimmed.includes('\t') ? '\t' : ','
    const parts = (parseCsvRows(trimmed, delimiter)[0]?.cells ?? []).map(cleanCell)
    const subject = parts[0] ?? ''
    const topic = parts.slice(1).join(' ').trim()

    if (!checkedFirstContentLine) {
      checkedFirstContentLine = true
      if (
        SIMPLE_HEADER_SUBJECT_KEYWORDS.has(normalizeHeader(subject)) &&
        SIMPLE_HEADER_TOPIC_KEYWORDS.has(normalizeHeader(topic))
      ) {
        skippedHeader = true
        return
      }
    }

    if (parts.length < 2 || !subject || !topic) {
      invalidLines.push({
        lineNumber: index + 1,
        content: trimmed,
        reason: 'Use o formato "Matéria;Tópico" (ex: Português;Crase).',
      })
      return
    }

    const pairKey = `${normalizeKey(subject)}::${normalizeKey(topic)}`
    if (seenPairs.has(pairKey)) {
      duplicateCount += 1
      return
    }

    seenPairs.add(pairKey)
    entries.push({
      subject,
      topic,
      totalQuestions: 0,
      totalCorrect: 0,
      hasQuestionStats: false,
    })
  })

  return {
    format: 'simple',
    entries,
    skippedHeader,
    skippedMetaRows: 0,
    duplicateCount,
    mergedStatsCount: 0,
    invalidLines,
  }
}

export function parseSubjectTopicCsv(rawText: string): ParsedImportResult {
  const cleaned = rawText.replace(/^\uFEFF/, '')
  if (!cleaned.trim()) {
    return {
      format: 'simple',
      entries: [],
      skippedHeader: false,
      skippedMetaRows: 0,
      duplicateCount: 0,
      mergedStatsCount: 0,
      invalidLines: [],
    }
  }

  const delimiter = detectDelimiter(cleaned)
  const rows = parseCsvRows(cleaned, delimiter)
  const sheetsHeader = findSheetsHeader(rows)

  if (sheetsHeader) {
    return parseSheetsCsv(rows, sheetsHeader)
  }

  return parseSimpleCsv(cleaned)
}

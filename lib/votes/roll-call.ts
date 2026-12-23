/**
 * Roll-call row reader.
 *
 * Pre-eSCRIBE (Word-format, 2011 to mid-2018) minutes print each roll call
 * as a table whose columns are read top to bottom. A column does not hold
 * one side only: when the side's last name is reached the minutes print
 * that side's count in brackets and may then start a new side in the SAME
 * column, and even in the same cell:
 *
 *   |Yeas:        |Nays:                               |
 *   |M. Salih     |J. Morgan (3) RECUSED: V. Ridley    |
 *   |J. Helmer    |S. Turner                           |
 *   |M. Cassidy   |T. Park (3)                         |
 *
 * Here the Nays are van Holst, Squire and Morgan "(3)", and Ridley, Turner
 * and Park "(3)" are RECUSED. The scraper stores the column as one row
 * (`vote: "Nays:"`) with the cells as `voters`. Reading every cell of that
 * row as a Nay voter loses the two people in the fused cell (the cell is
 * not a name, so it matched nobody) and files everyone after it on the
 * wrong side.
 *
 * expandRollCallRows() walks each row as a stream of names, bracketed
 * counts and embedded side labels, and returns one clean entry per name
 * with the side it really belongs to, plus the count the minutes printed
 * for each side so the caller can check the names against it.
 */

import { classifyVoteType, type VoteType } from "./vote-type.js"

export interface RawVoteRow {
  vote: string
  voters: string[]
}

export interface RollCallEntry {
  type: VoteType
  /** The raw label that applies to this entry ("Nays:", "RECUSED:", ...). */
  label: string
  /** The name text, with any fused count and label removed. */
  name: string
  /**
   * True when this text came after a side's closing count with no new
   * side label in between. The minutes do not say which side it is on.
   */
  afterCount: boolean
}

export interface ExpandedRollCall {
  entries: RollCallEntry[]
  /** Count printed in the minutes for each side, where one was printed. */
  printedCounts: Partial<Record<VoteType, number>>
  /** A side that carried two different printed counts (unclear minutes). */
  conflictingCounts: VoteType[]
}

// Side labels as the Word-format minutes print them inside a column:
// always upper case and always followed by a colon. Deliberately case
// sensitive so ordinary words in a name or note can never match.
const EMBEDDED_TOKEN = /((?:YEAS?|NAYS?|RECUSED?|ABSENT|ABSTAIN(?:ED)?|CONFLICTS?)\s*:|\(\d+\))/
const EMBEDDED_LABEL = /^(?:YEAS?|NAYS?|RECUSED?|ABSENT|ABSTAIN(?:ED)?|CONFLICTS?)\s*:$/
const COUNT = /^\((\d+)\)$/

export function expandRollCallRows(rows: RawVoteRow[]): ExpandedRollCall {
  const entries: RollCallEntry[] = []
  const printedCounts: Partial<Record<VoteType, number>> = {}
  const conflicting = new Set<VoteType>()

  for (const row of rows) {
    let label = row.vote
    let type = classifyVoteType(label)
    let closed = false

    for (const cell of row.voters ?? []) {
      for (const rawPiece of String(cell).split(EMBEDDED_TOKEN)) {
        const piece = rawPiece.trim()
        if (!piece) continue

        if (EMBEDDED_LABEL.test(piece)) {
          label = piece
          type = classifyVoteType(piece)
          closed = false
          continue
        }

        const count = piece.match(COUNT)
        if (count) {
          const n = parseInt(count[1], 10)
          if (printedCounts[type] !== undefined && printedCounts[type] !== n) conflicting.add(type)
          printedCounts[type] = n
          closed = true
          continue
        }

        // The minutes sometimes close a side with a full stop before the
        // count ("S.E. White. (12)"); it is not part of the name.
        const name = piece.replace(/\s*\.$/, "").trim()
        if (!name) continue
        entries.push({ type, label, name, afterCount: closed })
      }
    }
  }

  return { entries, printedCounts, conflictingCounts: Array.from(conflicting) }
}

export interface ResolvedRollCall {
  /** One record per resolved person, in minutes order. */
  voters: { type: VoteType; canonicalName: string }[]
  /** Name text that did not resolve to a known councillor. */
  unresolved: string[]
  /**
   * Why the minutes cannot be read with confidence, or null when they
   * can. When set, `voters` must not be published: show no list rather
   * than a guess.
   */
  unclear: string | null
  printedCounts: Partial<Record<VoteType, number>>
}

/**
 * Resolve an expanded roll call to councillors and check it against the
 * minutes' own printed counts.
 *
 * The roll call is "unclear" when:
 *   - a known councillor is named after a side's closing count with no
 *     new side label (the minutes do not say how that person voted);
 *   - the same person is listed on two sides or twice on one side
 *     (rows that are not a side of the vote, type "other", are exempt);
 *   - a side carries two different printed counts; or
 *   - the number of people resolved on a side differs from the count the
 *     minutes print for that side (someone is missing, extra, or on the
 *     wrong side).
 */
export function resolveRollCall(
  rows: RawVoteRow[],
  resolve: (name: string) => string | null
): ResolvedRollCall {
  const { entries, printedCounts, conflictingCounts } = expandRollCallRows(rows)
  const voters: { type: VoteType; canonicalName: string }[] = []
  const unresolved: string[] = []
  const seen = new Set<string>()
  const perSide: Partial<Record<VoteType, number>> = {}
  let unclear: string | null = null

  if (conflictingCounts.length > 0) {
    unclear = `two different printed counts for ${conflictingCounts.join(", ")}`
  }

  for (const entry of entries) {
    const canonicalName = resolve(entry.name)
    if (!canonicalName) {
      unresolved.push(entry.name)
      continue
    }
    if (entry.afterCount) {
      unclear ??= `${canonicalName} is named after the ${entry.type} count with no side label`
      continue
    }
    // "other" rows are not sides of a yes/no vote (for example the
    // candidate rows of a ranked ballot, where one member is listed once
    // per round), so repeats there are expected and are left as they are.
    if (entry.type !== "other") {
      if (seen.has(canonicalName)) {
        unclear ??= `${canonicalName} is listed more than once`
        continue
      }
      seen.add(canonicalName)
    }
    voters.push({ type: entry.type, canonicalName })
    perSide[entry.type] = (perSide[entry.type] ?? 0) + 1
  }

  for (const [type, printed] of Object.entries(printedCounts) as [VoteType, number][]) {
    const got = perSide[type] ?? 0
    if (got !== printed) {
      unclear ??= `minutes print ${printed} for ${type} but ${got} could be read`
    }
  }

  return { voters, unresolved, unclear, printedCounts }
}

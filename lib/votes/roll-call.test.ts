import test, { describe } from "node:test"
import assert from "node:assert"
import { expandRollCallRows, resolveRollCall } from "./roll-call.js"
import { normalizeCouncillorName, loadRegistry } from "../councillors/index.js"

// Every `rows` value below is copied unchanged from the stored minutes of
// the meeting named in the test (data/YYYY-MM/<meeting>.json).

const registry = loadRegistry()
const resolve = (name: string) => {
  const canonical = normalizeCouncillorName(name.replace(/^(Mayor|Deputy Mayor|Councillor|Acting)\s+/i, "").trim())
  return canonical && registry[canonical] ? canonical : null
}
const side = (r: ReturnType<typeof resolveRollCall>, type: string) =>
  r.voters.filter(v => v.type === type).map(v => v.canonicalName)

describe("roll call rows: a RECUSED list that starts inside the Nays column", () => {
  // 2017-05-15 Strategic Priorities and Policy Committee, item 10 (rapid
  // transit, South Corridor). The minutes print Nays (3): van Holst,
  // Squire, Morgan and RECUSED (3): Ridley, Turner, Park.
  const rows = [
    { vote: "Yeas:", voters: ["M. Brown", "B. Armstrong", "M. Salih", "J. Helmer", "M. Cassidy", "P. Hubert", "A. Hopkins", "H.L. Usher", "J. Zaifman (9)"] },
    { vote: "Nays:", voters: ["M. van Holst", "P. Squire", "J. Morgan (3) RECUSED: V. Ridley", "S. Turner", "T. Park (3)"] },
  ]

  test("the fused cell yields both people, each on the right side", () => {
    const r = resolveRollCall(rows, resolve)
    assert.strictEqual(r.unclear, null)
    assert.deepStrictEqual(side(r, "nay"), ["M. van Holst", "P. Squire", "J. Morgan"])
    assert.deepStrictEqual(side(r, "recuse"), ["V. Ridley", "S. Turner", "T. Park"])
    assert.strictEqual(side(r, "yea").length, 9)
  })

  test("the minutes' own counts are captured for every side", () => {
    assert.deepStrictEqual(expandRollCallRows(rows).printedCounts, { yea: 9, nay: 3, recuse: 3 })
  })
})

describe("roll call rows: one recused member fused onto the last name of a side", () => {
  test("2017-05-15 SPPC item 10 part b): Squire stays a Nay, Morgan is recused", () => {
    const r = resolveRollCall(
      [
        { vote: "Yeas:", voters: ["M. Brown", "B. Armstrong", "M. Cassidy", "P. Hubert", "A. Hopkins", "V. Ridley", "S. Turner", "H.L. Usher", "T. Park", "J. Zaifman (10)"] },
        { vote: "Nays:", voters: ["M. van Holst", "M. Salih", "J. Helmer", "P. Squire (4) RECUSED: J. Morgan (1)"] },
      ],
      resolve
    )
    assert.strictEqual(r.unclear, null)
    assert.deepStrictEqual(side(r, "nay"), ["M. van Holst", "M. Salih", "J. Helmer", "P. Squire"])
    assert.deepStrictEqual(side(r, "recuse"), ["J. Morgan"])
  })

  test("2014-02-11 Council: fused onto the last Yea, no Nays column at all", () => {
    const r = resolveRollCall(
      [{ vote: "Yeas:", voters: ["J.F. Fontana", "B. Polhill", "B. Armstrong", "J.B. Swan", "S. Orser", "J.L. Baechler", "N. Branscombe", "P. Hubert", "D.G. Henderson", "P. Van Meerbergen", "D. Brown", "H.L. Usher", "J.P. Bryant", "S.E. White (14) RECUSED: M. Brown (1)"] }],
      resolve
    )
    assert.strictEqual(r.unclear, null)
    assert.strictEqual(side(r, "yea").length, 14)
    assert.ok(side(r, "yea").includes("S. White"))
    assert.ok(side(r, "yea").includes("D. Brown"), "D. Brown voted Yea")
    assert.deepStrictEqual(side(r, "recuse"), ["M. Brown"], "M. Brown, not D. Brown, is recused")
  })

  test("no space before the label, and the RECUSE spelling", () => {
    const a = expandRollCallRows([{ vote: "Yeas:", voters: ["S.E. White (11)RECUSED: N. Branscombe (1)"] }])
    assert.deepStrictEqual(a.entries.map(e => [e.type, e.name]), [["yea", "S.E. White"], ["recuse", "N. Branscombe"]])
    const b = expandRollCallRows([{ vote: "Nays:", voters: ["S. Orser (1) RECUSE: J.B. Swan (1)"] }])
    assert.deepStrictEqual(b.entries.map(e => [e.type, e.name]), [["nay", "S. Orser"], ["recuse", "J.B. Swan"]])
    const c = expandRollCallRows([{ vote: "Nays:", voters: ["D.G. HendersonRECUSED: N. Branscombe"] }])
    assert.deepStrictEqual(c.entries.map(e => [e.type, e.name]), [["nay", "D.G. Henderson"], ["recuse", "N. Branscombe"]])
  })

  test("a full stop before the closing count is not part of the name (2014-07-29 Council)", () => {
    const r = resolveRollCall([{ vote: "Yeas:", voters: ["D. Brown", "H.L. Usher", "S.E. White. (3)"] }], resolve)
    assert.strictEqual(r.unclear, null)
    assert.deepStrictEqual(side(r, "yea"), ["D. Brown", "H.L. Usher", "S. White"])
  })

  test("a NAYS list that starts inside the Yeas column (2013-01-24)", () => {
    const e = expandRollCallRows([{ vote: "Yeas:", voters: ["W.J. Armstrong (9) NAYS: J.F. Fontana", "B. Polhill"] }])
    assert.deepStrictEqual(e.entries.map(x => [x.type, x.name]), [["yea", "W.J. Armstrong"], ["nay", "J.F. Fontana"], ["nay", "B. Polhill"]])
  })
})

describe("roll call rows: unclear minutes give no list", () => {
  test("the printed count does not match the names that can be read", () => {
    // 2013 Council minutes render some rows with bare surnames; "Brown"
    // could be either of two members, so it is never guessed.
    const r = resolveRollCall([{ vote: "Yeas:", voters: ["J.F. Fontana", "Brown", "H.L. Usher (3)"] }], resolve)
    assert.match(r.unclear ?? "", /minutes print 3 for yea but 2 could be read/)
  })

  test("a member named after a side's closing count with no new label", () => {
    const r = resolveRollCall([{ vote: "Nays:", voters: ["W.J. Armstrong", "J.P. Bryant (2)", "S.E. White"] }], resolve)
    assert.match(r.unclear ?? "", /named after the nay count/)
  })

  test("the same member on two sides", () => {
    const r = resolveRollCall(
      [{ vote: "Yeas:", voters: ["M. Brown", "P. Hubert"] }, { vote: "Nays:", voters: ["P. Hubert"] }],
      resolve
    )
    assert.match(r.unclear ?? "", /listed more than once/)
  })

  test("prose swept in after the count is ignored, not treated as unclear", () => {
    const r = resolveRollCall([{ vote: "Yeas:", voters: ["M. Brown", "P. Hubert (2) The following Bills are passed"] }], resolve)
    assert.strictEqual(r.unclear, null)
    assert.deepStrictEqual(side(r, "yea"), ["M. Brown", "P. Hubert"])
  })
})

describe("roll call rows: eSCRIBE-format rows (2018 on) are read exactly as before", () => {
  test("separate Yeas/Nays/Absent/Recuse rows pass straight through", () => {
    const r = resolveRollCall(
      [
        { vote: "Yeas:", voters: ["Mayor J. Morgan", "S. Lewis", "S. Franke"] },
        { vote: "Nays:", voters: ["S. Trosow"] },
        { vote: "Absent:", voters: ["P. Van Meerbergen"] },
        { vote: "Recuse:", voters: ["S. Lehman"] },
      ],
      resolve
    )
    assert.strictEqual(r.unclear, null)
    assert.deepStrictEqual(r.voters.map(v => `${v.type}:${v.canonicalName}`), [
      "yea:J. Morgan", "yea:S. Lewis", "yea:S. Franke", "nay:S. Trosow", "absent:P. Van Meerbergen", "recuse:S. Lehman",
    ])
  })

  test("a bare '(0)' Nays row means zero nays, not an unread name", () => {
    const e = expandRollCallRows([{ vote: "Nays:", voters: ["(0)"] }])
    assert.deepStrictEqual(e.entries, [])
    assert.deepStrictEqual(e.printedCounts, { nay: 0 })
  })

  test("repeats in rows that are not a side of the vote (ranked ballots) are kept", () => {
    const r = resolveRollCall(
      [{ vote: "Susan", voters: ["S. Lewis", "S. Trosow"] }, { vote: "David", voters: ["S. Lewis"] }],
      resolve
    )
    assert.strictEqual(r.unclear, null)
    assert.strictEqual(r.voters.length, 3)
  })
})

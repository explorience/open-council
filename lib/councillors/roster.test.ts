import test, { describe } from "node:test"
import assert from "node:assert"
import fs from "fs"
import path from "path"
import { fileURLToPath } from "url"
import {
  buildCouncillorRosterSection,
  partitionRoster,
  getTermCoveringYear,
  getTermOnDate,
  getCouncilTermLabel,
} from "./roster.js"
import type { CouncillorRegistry } from "./types.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// A small synthetic registry standing in for data/councillors/registry.json,
// so these tests don't depend on (or need updating for) the real roster.
const SYNTHETIC_REGISTRY: CouncillorRegistry = {
  "J. Morgan": {
    displayName: "Josh Morgan",
    slug: "j-morgan",
    terms: [
      { start: 2014, end: 2022, role: "Councillor", ward: 7 },
      { start: 2022, end: 2026, role: "Mayor" },
    ],
  },
  "S. Lewis": {
    displayName: "Shawn Lewis",
    slug: "s-lewis",
    terms: [{ start: 2018, end: 2026, role: "Councillor", ward: 2 }],
  },
  "H. McAlister": {
    displayName: "Hadleigh McAlister",
    slug: "h-mcalister",
    terms: [{ start: 2022, end: 2026, role: "Councillor", ward: 1 }],
  },
  "E. Holder": {
    displayName: "Ed Holder",
    slug: "e-holder",
    terms: [{ start: 2018, end: 2022, role: "Mayor" }],
  },
  "M. Salih": {
    displayName: "Mo Salih",
    slug: "m-salih",
    terms: [{ start: 2018, end: 2022, role: "Councillor", ward: 3 }],
  },
}

describe("getTermCoveringYear", () => {
  test("finds the term that covers the given year", () => {
    const morgan = SYNTHETIC_REGISTRY["J. Morgan"]
    assert.deepStrictEqual(getTermCoveringYear(morgan, 2026), { start: 2022, end: 2026, role: "Mayor" })
    assert.deepStrictEqual(getTermCoveringYear(morgan, 2018), {
      start: 2014,
      end: 2022,
      role: "Councillor",
      ward: 7,
    })
  })

  test("returns null when no term covers the year", () => {
    const holder = SYNTHETIC_REGISTRY["E. Holder"]
    assert.strictEqual(getTermCoveringYear(holder, 2026), null)
  })
})

// The 2026 minutes changed council mid-year: 14 Oct 2026 is the old council,
// 17 Nov 2026 (inaugural meeting) is the new one. The registry only records
// years, so both have a term covering 2026.
describe("council handover on November 15 of an election year", () => {
  const outgoing = { displayName: "Out", slug: "out", terms: [{ start: 2022, end: 2026, role: "Councillor" as const, ward: 4 }] }
  const incoming = { displayName: "In", slug: "in", terms: [{ start: 2026, end: 2030, role: "Councillor" as const, ward: 4 }] }
  const seated = (date: string) =>
    partitionRoster({ outgoing, incoming }, new Date(`${date}T12:00:00Z`)).current.map(c => c.info.displayName)

  test("exactly one of the outgoing and incoming councillor is current on any day", () => {
    assert.deepStrictEqual(seated("2026-10-14"), ["Out"])
    assert.deepStrictEqual(seated("2026-11-14"), ["Out"])
    assert.deepStrictEqual(seated("2026-11-15"), ["In"])
    assert.deepStrictEqual(seated("2027-01-02"), ["In"])
  })

  test("a re-elected councillor who changed ward gets the ward for the date", () => {
    const moved = {
      displayName: "Moved",
      slug: "moved",
      terms: [
        { start: 2022, end: 2026, role: "Councillor" as const, ward: 7 },
        { start: 2026, end: 2030, role: "Councillor" as const, ward: 5 },
      ],
    }
    assert.strictEqual(getTermOnDate(moved, new Date("2026-10-14"))?.ward, 7)
    assert.strictEqual(getTermOnDate(moved, new Date("2026-11-17"))?.ward, 5)
  })

  test("term label", () => {
    assert.strictEqual(getCouncilTermLabel(new Date("2026-11-14")), "2022-2026")
    assert.strictEqual(getCouncilTermLabel(new Date("2026-11-15")), "2026-2030")
    assert.strictEqual(getCouncilTermLabel(new Date("2029-06-01")), "2026-2030")
  })
})

describe("the real roster matches who was sworn in on 2026-11-17", () => {
  const root = path.join(__dirname, "..", "..")
  const registry: CouncillorRegistry = JSON.parse(
    fs.readFileSync(path.join(root, "data", "councillors", "registry.json"), "utf-8")
  )
  const { current } = partitionRoster(registry, new Date("2026-12-23"))
  const slugs = current.map(c => c.info.slug).sort()

  test("the inaugural meeting's attendance list equals the current council", () => {
    const minutes = JSON.parse(
      fs.readFileSync(path.join(root, "data", "2026-11", "2026-11-17 1st Meeting of Council - Inaugural.json"), "utf-8")
    )
    assert.strictEqual(minutes.present.length, 15)
    assert.deepStrictEqual(current.map(c => c.canonicalName).sort(), [...minutes.present].sort())
  })

  test("the mayor and wards 1-14 are each held by one person", () => {
    assert.deepStrictEqual(current.map(c => c.activeTerm.ward ?? 0), Array.from({ length: 15 }, (_, i) => i))
  })

  // These run in the browser, so they carry their own copy of the list.
  for (const file of [
    "scripts/alignmentMatrix.inline.ts",
    "scripts/comparisonChart.inline.ts",
    "scripts/councillorComparisonData.ts",
    "scripts/councillorRankings.inline.ts",
    "DashboardView.tsx",
  ]) {
    test(`the hard-coded council list in ${file} matches the registry`, () => {
      const source = fs.readFileSync(path.join(root, "quartz", "components", file), "utf-8")
      const list = source.match(/CURRENT_COUNCIL = new Set\(\[([^\]]*)\]/) ?? source.match(/councillors: \[([^\]]*)\]/)
      assert.ok(list, "council list not found")
      assert.deepStrictEqual([...list[1].matchAll(/"([a-z]+(?:-[a-z]+)+)"/g)].map(m => m[1]).sort(), slugs)
    })
  }
})

describe("partitionRoster", () => {
  test("splits current vs former based on the supplied date's year, not a hardcoded year", () => {
    const { current, former } = partitionRoster(SYNTHETIC_REGISTRY, new Date("2026-08-22"))
    const currentNames = current.map(c => c.canonicalName).sort()
    const formerNames = former.map(f => f.canonicalName).sort()

    assert.deepStrictEqual(currentNames, ["H. McAlister", "J. Morgan", "S. Lewis"])
    assert.deepStrictEqual(formerNames, ["E. Holder", "M. Salih"])
  })

  test("BUG 3 regression: after an election year passes, yesterday's current councillor becomes former WITHOUT a code change - only the date argument changes", () => {
    // Simulates "today" being well after the 2022-2026 term ends, with NO
    // registry update yet (the real-world gap between an election and
    // someone updating registry.json). This is the exact staleness Bug 3
    // is about: the old hardcoded table in system-prompt.ts would keep
    // vouching for these three forever. The registry-derived version must
    // re-derive correctly the moment `asOf` (i.e. "today") moves past the
    // term's end year, using ONLY the date - the registry.json content is
    // identical to the "current" test above.
    const { current, former } = partitionRoster(SYNTHETIC_REGISTRY, new Date("2027-01-01"))
    const currentNames = current.map(c => c.canonicalName)
    assert.deepStrictEqual(currentNames, [], "nobody's term (ending 2026) covers 2027 in this synthetic registry")
    assert.ok(former.some(f => f.canonicalName === "J. Morgan"), "Morgan must now show as former once his term's end year has passed")
  })

  test("sorts current councillors Mayor-first, then by ward ascending", () => {
    const { current } = partitionRoster(SYNTHETIC_REGISTRY, new Date("2026-08-22"))
    const order = current.map(c => c.canonicalName)
    assert.deepStrictEqual(order, ["J. Morgan", "H. McAlister", "S. Lewis"])
  })
})

describe("buildCouncillorRosterSection", () => {
  test("only includes names present in the supplied registry (never invents names)", () => {
    const section = buildCouncillorRosterSection(SYNTHETIC_REGISTRY, new Date("2026-08-22"))
    // Current-council table rows carry both canonical and display names.
    for (const name of ["Josh Morgan", "Shawn Lewis", "Hadleigh McAlister"]) {
      assert.ok(section.includes(name), `expected roster section to include "${name}"`)
    }
    // Former-councillors list uses canonical (short) names only, matching
    // the original hand-typed format's convention.
    for (const name of ["E. Holder", "M. Salih"]) {
      assert.ok(section.includes(name), `expected roster section to include "${name}"`)
    }
    // Sanity: nothing outside the synthetic registry leaks in.
    assert.ok(!section.includes("Paul Van Meerbergen"))
  })

  test("current-council table and former-councillors list are both present", () => {
    const section = buildCouncillorRosterSection(SYNTHETIC_REGISTRY, new Date("2026-08-22"))
    assert.match(section, /### Current Council/)
    assert.match(section, /### Former Councillors/)
    assert.match(section, /\| J\. Morgan \| Josh Morgan \| Mayor \|/)
    assert.match(section, /\| S\. Lewis \| Shawn Lewis \| Ward 2 \|/)
  })

  test("membership shifts correctly across an election boundary using only the date argument", () => {
    const before = buildCouncillorRosterSection(SYNTHETIC_REGISTRY, new Date("2026-08-22"))
    const after = buildCouncillorRosterSection(SYNTHETIC_REGISTRY, new Date("2027-01-01"))

    // Before the term ends, Morgan is in the Current table.
    assert.match(before, /### Current Council[\s\S]*Josh Morgan[\s\S]*### Former/)
    // After it ends (per this synthetic registry's term data), Morgan has
    // moved to Former - with no code change, just a different "as of" date.
    const afterCurrentSection = after.split("### Former Councillors")[0]
    assert.ok(!afterCurrentSection.includes("Josh Morgan"), "Morgan must not still be listed as current after his term's end year")
    assert.match(after, /### Former Councillors[\s\S]*J\. Morgan/)
  })
})

describe("integration: the real data/councillors/registry.json", () => {
  test("generates a non-empty, well-formed roster from the actual registry (smoke test)", () => {
    const registryPath = path.join(__dirname, "..", "..", "data", "councillors", "registry.json")
    const registry: CouncillorRegistry = JSON.parse(fs.readFileSync(registryPath, "utf-8"))

    const section = buildCouncillorRosterSection(registry, new Date("2026-08-22"))
    const { current, former } = partitionRoster(registry, new Date("2026-08-22"))

    assert.ok(current.length > 0, "expected at least one current councillor")
    assert.ok(former.length > 0, "expected at least one former councillor")
    assert.match(section, /### Current Council/)
    assert.match(section, /### Former Councillors/)

    // Every current councillor's canonical name and display name must
    // appear verbatim in the generated section - this is the actual
    // anti-hallucination guarantee Bug 3 is about.
    for (const { canonicalName, info } of current) {
      assert.ok(section.includes(canonicalName), `missing canonical name "${canonicalName}" in generated roster`)
      assert.ok(section.includes(info.displayName), `missing display name "${info.displayName}" in generated roster`)
    }
  })
})

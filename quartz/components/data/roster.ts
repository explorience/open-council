/**
 * Committee and councillor roster — single source of truth.
 *
 * Pulled out of DashboardView.tsx (which owned these inline before the
 * Front Page v3 build) so a second component (FrontpageWall.tsx, the
 * broadsheet stats column) can show the same Meetings/Committees/
 * Councillors counts without a second, independently-drifting copy of
 * the same nine committees and fifteen councillors. Both components
 * import from here now; there is exactly one array to re-snapshot when
 * these change.
 *
 * Counts snapshotted from content/committees/*.md's `meetingCount`
 * frontmatter after the committee-mapping fix + historical vote/data
 * repair (30 Aug 2026 audit) — they WILL drift again as new meetings are
 * scraped, same as before this move.
 */

import fs from "fs";
import path from "path";

export interface Committee {
  name: string;
  slug: string;
  count?: number;
}

export interface Councillor {
  name: string;
  slug: string;
  role?: string;
}

// Fallback snapshot only (last taken 23 Dec 2026). The exported
// `committees` below replaces each count with the live `meetingCount`
// from content/committees/<slug>.md at build time, so the front page and
// the committee page it links to cannot disagree after a new scrape.
const committeeSnapshot: Committee[] = [
  {
    name: "Planning and Environment",
    slug: "planning-environment",
    count: 302,
  },
  {
    name: "Strategic Priorities and Policy",
    slug: "strategic-priorities",
    count: 285,
  },
  { name: "Corporate Services", slug: "corporate-services", count: 263 },
  {
    name: "Community and Protective Services",
    slug: "community-protective-services",
    count: 211,
  },
  { name: "Civic Works", slug: "civic-works", count: 203 },
  { name: "City Council", slug: "city-council", count: 190 },
  { name: "Audit Committee", slug: "audit", count: 72 },
  {
    name: "Infrastructure and Corporate Services",
    slug: "infrastructure-corporate-services",
    count: 33,
  },
  { name: "Budget Committee", slug: "budget", count: 22 },
];

function liveMeetingCount(slug: string): number | undefined {
  try {
    const file = path.join(
      process.cwd(),
      "content",
      "committees",
      `${slug}.md`,
    );
    const fm = fs
      .readFileSync(file, "utf-8")
      .match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const line = fm?.[1].match(/^meetingCount:\s*(\d+)\s*$/m);
    return line ? Number(line[1]) : undefined;
  } catch {
    return undefined;
  }
}

export const committees: Committee[] = committeeSnapshot.map((c) => ({
  ...c,
  count: liveMeetingCount(c.slug) ?? c.count,
}));

export const councillors: Councillor[] = [
  { name: "J. Morgan", slug: "j-morgan", role: "Mayor" },
  { name: "P. Cuddy", slug: "p-cuddy" },
  { name: "D. Ferreira", slug: "d-ferreira" },
  { name: "S. Franke", slug: "s-franke" },
  { name: "S. Hillier", slug: "s-hillier" },
  { name: "A. Hopkins", slug: "a-hopkins" },
  { name: "S. Lehman", slug: "s-lehman" },
  { name: "S. Lewis", slug: "s-lewis" },
  { name: "H. McAlister", slug: "h-mcalister" },
  { name: "E. Peloza", slug: "e-peloza" },
  { name: "J. Pribil", slug: "j-pribil" },
  { name: "C. Rahman", slug: "c-rahman" },
  { name: "S. Stevenson", slug: "s-stevenson" },
  { name: "S. Trosow", slug: "s-trosow" },
  { name: "P. Van Meerbergen", slug: "p-van-meerbergen" },
];

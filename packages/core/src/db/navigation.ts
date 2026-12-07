// Header menu (nav_items): the desktop menu and the mobile drawer.
// A handful of rows, read whole (with a primary-key lookup of each category /
// collection target) once per store request.

import { type CollectionStatus, type NavHighlight, type NavLinkType, collectionStatus, inWindow, navHref } from "../navigation.ts";
import type { NavItemInput } from "../schema/navigation.ts";
import { logStatement } from "./activityLogs.ts";
import { type Actor, type Database, nowIso, placeholders } from "./client.ts";

/** One link as the store header / drawer draws it. */
export interface NavLink {
  label: string;
  href: string;
  highlight: NavHighlight;
  desktop: boolean;
  mobile: boolean;
  external: boolean;
}

export interface NavItem {
  id: number;
  label: string;
  linkType: NavLinkType;
  target: string;
  highlight: NavHighlight;
  showDesktop: boolean;
  showMobile: boolean;
  startsAt: string | null;
  endsAt: string | null;
  visible: boolean;
  position: number;
  /** Where it goes now; null = its category/collection is gone. */
  href: string | null;
  /** Why the store hides it even when visible and in its dates (target off, scheduled, ended, deleted). */
  targetProblem: string | null;
}

interface NavRow {
  id: number;
  label: string;
  link_type: NavLinkType;
  target: string;
  highlight: NavHighlight;
  show_desktop: number;
  show_mobile: number;
  starts_at: string | null;
  ends_at: string | null;
  visible: number;
  position: number;
  category_slug: string | null;
  category_active: number | null;
  collection_slug: string | null;
  collection_active: number | null;
  collection_starts_at: string | null;
  collection_ends_at: string | null;
}

const SELECT = `SELECT n.id, n.label, n.link_type, n.target, n.highlight, n.show_desktop, n.show_mobile, n.starts_at, n.ends_at,
    n.visible, n.position,
    c.slug AS category_slug, c.active AS category_active,
    k.slug AS collection_slug, k.active AS collection_active, k.starts_at AS collection_starts_at, k.ends_at AS collection_ends_at
  FROM nav_items n
  LEFT JOIN categories c ON n.link_type = 'category' AND c.id = CAST(n.target AS INTEGER)
  LEFT JOIN collections k ON n.link_type = 'collection' AND k.id = CAST(n.target AS INTEGER)`;

const STATUS_PROBLEM: Record<Exclude<CollectionStatus, "live">, string> = {
  hidden: "Collection is hidden",
  scheduled: "Collection hasn't started",
  ended: "Collection has ended",
};

function toNavItem(r: NavRow, now: Date): NavItem {
  const slug = r.link_type === "category" ? r.category_slug : r.link_type === "collection" ? r.collection_slug : null;
  const href = navHref(r.link_type, r.target, slug);
  let targetProblem: string | null = null;
  if (!href) targetProblem = r.link_type === "category" ? "Category was deleted" : r.link_type === "collection" ? "Collection was deleted" : "Broken link";
  else if (r.link_type === "category" && r.category_active !== 1) targetProblem = "Category is inactive";
  else if (r.link_type === "collection") {
    const st = collectionStatus({ active: r.collection_active === 1, startsAt: r.collection_starts_at, endsAt: r.collection_ends_at }, now);
    if (st !== "live") targetProblem = STATUS_PROBLEM[st];
  }
  return {
    id: r.id,
    label: r.label,
    linkType: r.link_type,
    target: r.target,
    highlight: r.highlight,
    showDesktop: r.show_desktop === 1,
    showMobile: r.show_mobile === 1,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    visible: r.visible === 1,
    position: r.position,
    href,
    targetProblem,
  };
}

/** Would the store show it right now (on at least one device)? */
export const isNavItemLive = (n: NavItem, now: Date = new Date()) => n.visible && !n.targetProblem && inWindow(n.startsAt, n.endsAt, now);

/** The store menu: visible, in its dates, target live. In admin order. */
export async function getStoreNav(db: Database, now: Date = new Date()): Promise<NavLink[]> {
  const { results } = await db.prepare(`${SELECT} WHERE n.visible = 1 ORDER BY n.position, n.id LIMIT 50`).all<NavRow>();
  return results
    .map((r) => toNavItem(r, now))
    .filter((n) => isNavItemLive(n, now))
    .map((n) => ({
      label: n.label,
      href: n.href!,
      highlight: n.highlight,
      desktop: n.showDesktop,
      mobile: n.showMobile,
      external: /^https:/.test(n.href!),
    }));
}

// ---- admin ----

export async function listNavItems(db: Database, now: Date = new Date()): Promise<NavItem[]> {
  const { results } = await db.prepare(`${SELECT} ORDER BY n.position, n.id LIMIT 100`).all<NavRow>();
  return results.map((r) => toNavItem(r, now));
}

export type NavWriteResult = { ok: true; id: number } | { ok: false; error: "not_found" | "bad_target" | "too_many" };

const MAX_NAV_ITEMS = 30;

const fields = (i: NavItemInput) => [
  i.label,
  i.linkType,
  i.target,
  i.highlight,
  i.showDesktop ? 1 : 0,
  i.showMobile ? 1 : 0,
  i.startsAt,
  i.endsAt,
  i.visible ? 1 : 0,
];

/** Category / collection targets must exist when saved. */
async function targetExists(db: Database, i: NavItemInput): Promise<boolean> {
  if (i.linkType !== "category" && i.linkType !== "collection") return true;
  const table = i.linkType === "category" ? "categories" : "collections";
  return !!(await db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).bind(Number(i.target)).first());
}

const snapshot = (n: NavItem) => {
  const { href: _h, targetProblem: _t, ...rest } = n;
  return rest;
};

export async function createNavItem(db: Database, input: NavItemInput, actor: Actor): Promise<NavWriteResult> {
  if (!(await targetExists(db, input))) return { ok: false, error: "bad_target" };
  const count = await db.prepare("SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS last FROM nav_items").first<{ n: number; last: number }>();
  if ((count?.n ?? 0) >= MAX_NAV_ITEMS) return { ok: false, error: "too_many" };
  const at = nowIso();
  const [insert] = await db.batch([
    db
      .prepare(
        `INSERT INTO nav_items (label, link_type, target, highlight, show_desktop, show_mobile, starts_at, ends_at, visible, position, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .bind(...fields(input), (count?.last ?? -1) + 1, at, at),
    db
      .prepare(
        `INSERT INTO activity_logs (admin_id, action, target, before, after, at)
         VALUES (?, 'nav.create', 'nav:' || last_insert_rowid(), NULL, ?, ?)`,
      )
      .bind(actor.id, JSON.stringify(input), at),
  ]);
  return { ok: true, id: (insert!.results[0] as { id: number }).id };
}

async function getRow(db: Database, id: number): Promise<NavItem | null> {
  const r = await db.prepare(`${SELECT} WHERE n.id = ?`).bind(id).first<NavRow>();
  return r ? toNavItem(r, new Date()) : null;
}

export async function updateNavItem(db: Database, id: number, input: NavItemInput, actor: Actor): Promise<NavWriteResult> {
  const before = await getRow(db, id);
  if (!before) return { ok: false, error: "not_found" };
  if (!(await targetExists(db, input))) return { ok: false, error: "bad_target" };
  const at = nowIso();
  await db.batch([
    db
      .prepare(
        `UPDATE nav_items SET label = ?, link_type = ?, target = ?, highlight = ?, show_desktop = ?, show_mobile = ?,
           starts_at = ?, ends_at = ?, visible = ?, updated_at = ? WHERE id = ?`,
      )
      .bind(...fields(input), at, id),
    logStatement(db, actor, { action: "nav.update", target: `nav:${id}`, before: snapshot(before), after: input }, at),
  ]);
  return { ok: true, id };
}

export async function setNavItemVisible(db: Database, id: number, visible: boolean, actor: Actor): Promise<NavWriteResult> {
  const before = await getRow(db, id);
  if (!before) return { ok: false, error: "not_found" };
  const at = nowIso();
  await db.batch([
    db.prepare("UPDATE nav_items SET visible = ?, updated_at = ? WHERE id = ?").bind(visible ? 1 : 0, at, id),
    logStatement(db, actor, { action: visible ? "nav.show" : "nav.hide", target: `nav:${id}`, before: { visible: before.visible }, after: { visible } }, at),
  ]);
  return { ok: true, id };
}

export async function deleteNavItem(db: Database, id: number, actor: Actor): Promise<NavWriteResult> {
  const before = await getRow(db, id);
  if (!before) return { ok: false, error: "not_found" };
  const at = nowIso();
  await db.batch([
    db.prepare("DELETE FROM nav_items WHERE id = ?").bind(id),
    logStatement(db, actor, { action: "nav.delete", target: `nav:${id}`, before: snapshot(before) }, at),
  ]);
  return { ok: true, id };
}

/** Save the whole order (every id once). */
export async function reorderNavItems(db: Database, ids: number[], actor: Actor): Promise<{ ok: true } | { ok: false; error: "mismatch" }> {
  const { results } = await db.prepare("SELECT id FROM nav_items ORDER BY position, id").all<{ id: number }>();
  const current = results.map((r) => r.id);
  if (current.length !== ids.length || !current.every((id) => ids.includes(id))) return { ok: false, error: "mismatch" };
  const at = nowIso();
  await db.batch([
    // One UPDATE: position = index in the new list.
    db
      .prepare(`UPDATE nav_items SET position = (SELECT key FROM json_each(?) WHERE value = nav_items.id), updated_at = ? WHERE id IN (${placeholders(ids.length)})`)
      .bind(JSON.stringify(ids), at, ...ids),
    logStatement(db, actor, { action: "nav.reorder", target: "nav", before: current, after: ids }, at),
  ]);
  return { ok: true };
}

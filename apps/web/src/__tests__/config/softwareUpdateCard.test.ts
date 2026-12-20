import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import { SOFTWARE_UPDATE_PAGE_PATH } from '@marinoscar/platform-web/software-update/ui';

import {
  ADMIN_SECTIONS,
  ADMIN_HUB_PATH,
  ADMIN_HUB_TITLE,
  settingsPageTitle,
  visibleSettingsSections,
} from '../../config/adminSections';

/**
 * Issue #840 — the `Software update` card, the platform's software-update slice.
 *
 * "MANDATORY: Settings UI Pattern": the page is a card APPENDED to Operations (never a
 * tab), its permission is the exact string every read route of the packaged
 * `/api/admin/software-update` controller enforces, and its route in `App.tsx` is
 * gated on the same string. Writes (`software_update:write`) are gated inside the page.
 */
const APP_TSX = resolve(dirname(fileURLToPath(import.meta.url)), '../../App.tsx');
const API_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../api');

const PATH = '/admin/settings/software-update';

function cardsAt(path: string) {
  return ADMIN_SECTIONS.flatMap((section) => section.cards).filter((card) => card.path === path);
}

describe('ADMIN_SECTIONS — Software update card (issue #840)', () => {
  it('is declared exactly once, at the package’s path, with an icon', () => {
    const cards = cardsAt(PATH);

    expect(SOFTWARE_UPDATE_PAGE_PATH).toBe(PATH);
    expect(cards).toHaveLength(1);
    expect(cards[0].title).toBe('Software update');
    expect(cards[0].Icon).toBeDefined();
    expect(cards[0].disabled).toBeUndefined();
  });

  it('is the last Operations card (appended, not inserted)', () => {
    const operations = ADMIN_SECTIONS.find((section) => section.label === 'Operations');

    expect(operations?.cards.at(-1)?.path).toBe(PATH);
  });

  it('gates on software_update:read, the string the controller enforces and the catalog seeds', () => {
    const [card] = cardsAt(PATH);
    const controller = readFileSync(
      resolve(API_ROOT, '../../node_modules/@marinoscar/platform-api/dist/software-update/software-update.permissions.js'),
      'utf8',
    );
    const catalog = readFileSync(resolve(API_ROOT, 'prisma/catalog/permissions.json'), 'utf8');

    expect(card.permission).toBe('software_update:read');
    expect(controller).toContain("'software_update:read'");
    expect(catalog).toContain('"software_update:read"');
  });

  it('is visible to a software_update:read holder and to nobody without it', () => {
    const titles = (allowed: string) =>
      visibleSettingsSections(ADMIN_SECTIONS, (permission) => permission === allowed).flatMap((section) =>
        section.cards.map((card) => card.title),
      );

    expect(titles('software_update:read')).toContain('Software update');
    expect(titles('system_settings:read')).not.toContain('Software update');
  });

  it('titles the compact AppBar at its route', () => {
    expect(settingsPageTitle(ADMIN_SECTIONS, ADMIN_HUB_PATH, ADMIN_HUB_TITLE, PATH)).toBe('Software update');
  });

  it('has exactly one route in App.tsx, behind RequirePermission software_update:read', () => {
    const source = readFileSync(APP_TSX, 'utf8');
    const paths = [...source.matchAll(/path="([^"]+)"/g)].map((match) => match[1]);

    expect(paths.filter((path) => path === PATH)).toHaveLength(1);
    expect(source).toMatch(
      /path="\/admin\/settings\/software-update"\s+element=\{\s*<RequirePermission\s+permission="software_update:read"/,
    );
  });
});

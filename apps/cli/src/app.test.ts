import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CLI_NAME, REPO_SLUG } from '@app/shared';
import { configDirName, createCli, envPrefix, versionText } from '@marinoscar/platform-cli';
import { resetCliForTests } from '@marinoscar/platform-cli/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_CLI_OPTIONS, APP_STREAM_PATHS, APP_UPGRADE_HINT, APP_VERSIONED_MANIFESTS, readVersion } from './app.js';

// =============================================================================
// The CLI is `createCli()` with this app's identity  (issue #482, epic #478)
// =============================================================================

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGE_DIR = join(HERE, '..');
const REPO_ROOT = join(PACKAGE_DIR, '..', '..');

interface PackageJson {
  version: string;
  bin?: Record<string, string>;
  dependencies?: Record<string, string>;
}

function readPackageJson(): PackageJson {
  return JSON.parse(readFileSync(join(PACKAGE_DIR, 'package.json'), 'utf8')) as PackageJson;
}

beforeEach(() => {
  resetCliForTests();
});

describe('the version', () => {
  it('is read from package.json, the only place it lives', () => {
    expect(readVersion()).toBe(readPackageJson().version);
    expect(APP_CLI_OPTIONS.version).toBe(readPackageJson().version);
  });

  it('is a semantic version', () => {
    expect(readVersion()).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('is printed by --version beside the platform engine version', () => {
    createCli(APP_CLI_OPTIONS);

    expect(versionText()).toMatch(new RegExp(`^${readVersion().replaceAll('.', '\\.')} \\(platform \\S+\\)$`));
  });
});

describe('the identity', () => {
  it('derives the config directory and the environment prefix from CLI_NAME', () => {
    createCli(APP_CLI_OPTIONS);

    expect(configDirName()).toBe(`.${CLI_NAME}`);
    expect(envPrefix()).toBe(`${CLI_NAME.toUpperCase().replaceAll('-', '_')}_`);
  });

  it('takes CLI_NAME from identity.json, the one place a fork edits', () => {
    const manifest = JSON.parse(
      readFileSync(join(REPO_ROOT, 'packages', 'shared', 'identity.json'), 'utf8'),
    ) as { cliName: string };

    expect(CLI_NAME).toBe(manifest.cliName);
  });

  it("package.json's bin has exactly one key, and it equals CLI_NAME", () => {
    // THE ONE PLACE THE CONSTANT CANNOT REACH: npm reads package.json before any
    // code runs, so `bin` repeats the name as a literal. This is the guard
    // against that literal drifting from CLI_NAME.
    const bin = readPackageJson().bin ?? {};

    expect(Object.keys(bin)).toEqual([CLI_NAME]);
    expect(bin[CLI_NAME]).toBe('./dist/cli.js');
  });
});

describe('the command surface', () => {
  it('lists the six built-in commands', () => {
    const cli = createCli(APP_CLI_OPTIONS);

    expect(cli.program.commands.map((command) => command.name())).toEqual([
      'init',
      'login',
      'api',
      'config',
      'node',
      'deploy',
    ]);
  });

  it('keeps every deploy subcommand an operator scripts against', () => {
    const cli = createCli(APP_CLI_OPTIONS);
    const deploy = cli.program.commands.find((command) => command.name() === 'deploy');

    expect(deploy?.commands.map((command) => command.name()).sort()).toEqual(
      // `runner` (#840): the host update runner the admin Software update page hands requests to.
      ['about', 'certs', 'doctor', 'install', 'list', 'runner', 'status', 'uninstall', 'update'].sort(),
    );
  });

  it('exposes the update runner subcommands (#840)', () => {
    const cli = createCli(APP_CLI_OPTIONS);
    const deploy = cli.program.commands.find((command) => command.name() === 'deploy');
    const runner = deploy?.commands.find((command) => command.name() === 'runner');

    expect(runner?.commands.map((command) => command.name()).sort()).toEqual(
      expect.arrayContaining(['install', 'status', 'uninstall']),
    );
  });

  it('keeps every node subcommand', () => {
    const cli = createCli(APP_CLI_OPTIONS);
    const node = cli.program.commands.find((command) => command.name() === 'node');

    expect(node?.commands.map((command) => command.name()).sort()).toEqual(
      [
        'config',
        'doctor',
        'enroll',
        'heap-snapshot',
        'install-deps',
        'logs',
        'models',
        'register',
        'service',
        'set-concurrency',
        'start',
        'status',
        'stop',
      ].sort(),
    );
  });
});

describe('the deploy checks this app adds', () => {
  it('registers docker-network-devnet (the deploy end-to-end workflow relies on it) and the five voiceprint checks (#831)', () => {
    expect((APP_CLI_OPTIONS.deployChecks ?? []).map((check) => check.id)).toEqual([
      'docker-network-devnet',
      'voiceprint-model-egress',
      'api-memory-limit',
      'pgvector-extension',
      'api-ffmpeg',
      'voiceprint-model-cache',
    ]);
  });

  it('carries no port guard of its own: the platform\'s bind-port-owner decides (issue #745)', () => {
    expect((APP_CLI_OPTIONS.deployChecks ?? []).map((check) => check.id)).not.toContain('bind-port-not-promised');
  });
});

describe('the manifests the deploy version step versions', () => {
  it('leaves apps/cli out: the CLI keeps its own version', () => {
    expect(APP_CLI_OPTIONS.deploy?.versionedManifests).toEqual(APP_VERSIONED_MANIFESTS);
    expect(APP_VERSIONED_MANIFESTS).not.toContain('apps/cli/package.json');
  });

  it('starts with apps/api, the version source', () => {
    expect(APP_VERSIONED_MANIFESTS[0]).toBe('apps/api/package.json');
    expect([...APP_VERSIONED_MANIFESTS]).toEqual([
      'apps/api/package.json',
      'apps/web/package.json',
      'packages/shared/package.json',
    ]);
  });

  it('passes the engine validation: createCli builds without throwing', () => {
    expect(() => createCli(APP_CLI_OPTIONS)).not.toThrow();
  });
});

describe('the dependency on the platform engine', () => {
  it('pins @marinoscar/platform-cli to one exact version', () => {
    const range = readPackageJson().dependencies?.['@marinoscar/platform-cli'];

    expect(range).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  });

  it('does not depend on the engine\'s own libraries directly', () => {
    const dependencies = readPackageJson().dependencies ?? {};

    for (const name of ['commander', 'ink', 'ink-select-input', 'ink-spinner', 'ink-text-input']) {
      expect(dependencies, `${name} comes with @marinoscar/platform-cli`).not.toHaveProperty(name);
    }
  });
});

describe('no copy of a platform engine file', () => {
  // These are the files and folders this package carried before the CLI moved
  // onto the platform. Their return would be a second copy of the engine that
  // silently diverges from the one the package ships.
  it.each([
    'program.ts',
    'errors.ts',
    'output.ts',
    'prompt.ts',
    'config.ts',
    'api-client.ts',
    'device-auth.ts',
    'device-login.ts',
    'browser.ts',
    'request-body.ts',
    'branding.ts',
    'package-info.ts',
    'index.ts',
    'commands',
    'deploy',
    'node',
    'tui',
    'init',
  ])('src/%s does not exist', (name) => {
    expect(existsSync(join(HERE, name))).toBe(false);
  });
});

describe('the streaming routes of the shared host proxy', () => {
  it('cover the three server-sent-event families of this app, and the same ones the inner nginx streams', () => {
    expect(APP_CLI_OPTIONS.proxy?.streamPaths).toEqual(APP_STREAM_PATHS);
    expect([...APP_STREAM_PATHS].sort()).toEqual(['/api/ask/messages', '/api/note-generations', '/api/notes']);
    // A proxied prefix ending in "/" makes nginx 301 the bare URI to the slash form,
    // which broke GET /api/notes (#749).
    for (const path of APP_STREAM_PATHS) expect(path.endsWith('/')).toBe(false);

    // infra/nginx/app.d/locations/app-streams.conf is the inner nginx's copy of the same routes.
    const inner = readFileSync(join(REPO_ROOT, 'infra', 'nginx', 'app.d', 'locations', 'app-streams.conf'), 'utf8');
    expect(inner).toContain('^/api/(notes|note-generations)/[^/]+/stream$');
    expect(inner).toContain('^/api/ask/messages/[^/]+/stream$');
  });
});

describe('the start-up update notice (issue #756)', () => {
  it('is set, and tells the operator to re-run the installer from main', () => {
    const notice = APP_CLI_OPTIONS.updateNotice;

    expect(notice).toBeDefined();
    expect(notice?.upgradeHint).toBe(APP_UPGRADE_HINT);
    expect(notice?.upgradeHint).toBe(`curl -fsSL https://raw.githubusercontent.com/${REPO_SLUG}/main/install.sh | bash`);
  });

  it('reads the version from apps/cli/package.json on main of this repository', async () => {
    const fetchSpy = vi.fn(async (_url: unknown) => new Response(JSON.stringify({ version: '9.8.7' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    try {
      await expect(APP_CLI_OPTIONS.updateNotice?.latestVersion()).resolves.toBe('9.8.7');
    } finally {
      vi.unstubAllGlobals();
    }

    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
      `https://raw.githubusercontent.com/${REPO_SLUG}/main/apps/cli/package.json`,
    );
  });

  it('passes the engine validation: createCli builds with it', () => {
    expect(() => createCli(APP_CLI_OPTIONS)).not.toThrow();
  });
});

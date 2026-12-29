import type { AgentToken, CreatedAgentToken } from '@analyzr/client';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { ConnectAgent } from '../src/components/connect-agent';
import { agentToken } from './support/fixtures';
import { findToast, json, renderWithQuery, stubApi } from './support/render';

const ORIGIN = 'http://127.0.0.1:7400';
const SECRET = 'analyzr_at_Ab3dE5gHkLmNpQrStUvWxYz0123456789abcdefgh12Ab3d';
const TOKENS_PATH = '/api/v1/projects/demo/agent-tokens';

function setup(initial: AgentToken[] = []) {
  let tokens = [...initial];
  const calls = stubApi({
    [`GET ${TOKENS_PATH}`]: () => json({ items: tokens }),
    [`POST ${TOKENS_PATH}`]: (call) => {
      const body = call.body as {
        name: string;
        scopes: AgentToken['scopes'];
        expiresInDays: number;
      };
      const created: CreatedAgentToken = {
        ...agentToken({ id: 'agt_01NEW', name: body.name, scopes: body.scopes }),
        secret: SECRET,
      };
      tokens = [...tokens, created];
      return json(created, 201);
    },
    [`DELETE ${TOKENS_PATH}/agt_01OLD`]: () => {
      tokens = tokens.map((t) =>
        t.id === 'agt_01OLD' ? { ...t, revokedAt: '2026-10-07T10:00:00.000Z' } : t,
      );
      return new Response(null, { status: 204 });
    },
  });
  const user = userEvent.setup();
  renderWithQuery(<ConnectAgent project="demo" origin={ORIGIN} />);
  return { calls, user };
}

describe('ConnectAgent', () => {
  it('lists the project tokens with prefix, scopes and state', async () => {
    setup([
      agentToken({
        id: 'agt_01OLD',
        name: 'Claude Desktop',
        lastUsedAt: '2026-10-06T12:00:00.000Z',
      }),
      agentToken({ id: 'agt_01GONE', name: 'Alt', revokedAt: '2026-09-01T00:00:00.000Z' }),
      agentToken({ id: 'agt_01EXP', name: 'Abgelaufen', expiresAt: '2025-01-01T00:00:00.000Z' }),
    ]);
    const table = await screen.findByRole('table', { name: 'Agent-Tokens' });
    const rows = within(table).getAllByTestId('token-row');
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText('analyzr_at_Ab3dE5gH…')).toBeTruthy();
    expect(within(rows[0]!).getByText('Lesen')).toBeTruthy();
    expect(within(rows[0]!).getByText('Vorschlagen')).toBeTruthy();
    expect(within(rows[0]!).getByText('Aktiv')).toBeTruthy();
    expect(within(rows[0]!).getByRole('button', { name: 'Widerrufen' })).toBeTruthy();
    expect(within(rows[1]!).getByText('Widerrufen')).toBeTruthy();
    expect(within(rows[1]!).queryByRole('button')).toBeNull();
    expect(
      within(rows[2]!).getByText('Abgelaufen', { selector: '[data-slot=badge]' }),
    ).toBeTruthy();
  }, 30_000);

  it('creates a token, shows the secret once and puts it into the configurations', async () => {
    const { calls, user } = setup();
    expect(await screen.findByText('Noch kein Token für dieses Projekt.')).toBeTruthy();

    // before: placeholders, the exact Claude Code command from CONCEPT §6
    const before = screen.getAllByTestId('code-block')[0]!.textContent;
    expect(before).toBe(
      'export ANALYZR_TOKEN=\'analyzr_at_…\'\nclaude mcp add --transport http analyzr http://127.0.0.1:7400/mcp --header "Authorization: Bearer ${ANALYZR_TOKEN}"',
    );

    const name = screen.getByLabelText('Name');
    await user.clear(name);
    await user.type(name, 'Claude Code (Laptop)');
    // name and button only; rights and validity under „Erweitert“ with today's defaults (UX7)
    const advanced = screen.getByTestId('token-advanced');
    expect(advanced.hasAttribute('open')).toBe(false);
    await user.click(within(advanced).getByText('Erweitert: Rechte und Gültigkeit'));
    await user.click(screen.getByRole('checkbox', { name: /Schreiben/ }));
    await user.selectOptions(screen.getByLabelText('Gültigkeit'), '30');
    await user.click(screen.getByRole('button', { name: 'Token erstellen' }));

    const secret = await screen.findByTestId('created-secret');
    expect(within(secret).getByText(SECRET)).toBeTruthy();
    expect(within(secret).getByText(/nur dieses eine Mal angezeigt/)).toBeTruthy();
    expect(calls.find((c) => c.method === 'POST')?.body).toEqual({
      name: 'Claude Code (Laptop)',
      scopes: ['analyzr:read', 'analyzr:propose', 'analyzr:write'],
      expiresInDays: 30,
    });

    const command = screen.getAllByTestId('code-block')[0]!.textContent;
    expect(command).toBe(
      `export ANALYZR_TOKEN=${SECRET}\nclaude mcp add --transport http analyzr http://127.0.0.1:7400/mcp --header "Authorization: Bearer \${ANALYZR_TOKEN}"`,
    );

    await user.click(within(secret).getByRole('button', { name: 'Token kopieren' }));
    expect(await navigator.clipboard.readText()).toBe(SECRET);
    expect(await findToast('Token kopiert')).toBeTruthy();

    // the list is refreshed and shows the new token
    const table = await screen.findByRole('table', { name: 'Agent-Tokens' });
    expect(within(table).getByText('Claude Code (Laptop)')).toBeTruthy();
  }, 30_000);

  it('says how to start the agent as step 3, the placements once there is a chain', () => {
    setup();
    const step = screen.getByTestId('connect-start');
    expect(within(step).getByText('3. Agent starten')).toBeTruthy();
    expect(within(step).getByText('/analyzr:relations demo')).toBeTruthy();
    expect(within(step).queryByText('/analyzr:placements demo')).toBeNull();
    expect(step.textContent).toContain('Entscheiden kannst nur du.');
    // the principle once on the page, in step 1's description
    expect(screen.queryByText(/Entscheiden dürfen Agent-Tokens nie/)).toBeNull();
    cleanup();
    renderWithQuery(<ConnectAgent project="demo" origin={ORIGIN} hasChain />);
    expect(
      within(screen.getByTestId('connect-start')).getByText('/analyzr:placements demo'),
    ).toBeTruthy();
  });

  it('offers Claude Desktop configurations for the repo checkout and for Docker', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('tab', { name: 'Claude Desktop' }));

    await user.type(screen.getByLabelText('Pfad zum analyzr-Checkout'), '/Users/ich/analyzr/');
    await user.type(screen.getByLabelText('Node 24'), '/opt/homebrew/bin/node');
    const node = JSON.parse(screen.getByTestId('code-block').textContent) as {
      mcpServers: { analyzr: { command: string; args: string[]; env: Record<string, string> } };
    };
    expect(node.mcpServers.analyzr).toEqual({
      command: '/opt/homebrew/bin/node',
      args: ['/Users/ich/analyzr/apps/cli/src/main.ts', 'mcp'],
      env: { ANALYZR_URL: ORIGIN, ANALYZR_TOKEN: 'analyzr_at_…' },
    });
    expect(localStorage.getItem('analyzr.checkoutPath')).toBe('/Users/ich/analyzr/');

    await user.click(screen.getByRole('radio', { name: 'Im Docker-Container' }));
    const docker = JSON.parse(screen.getByTestId('code-block').textContent) as {
      mcpServers: { analyzr: { command: string; args: string[]; env: Record<string, string> } };
    };
    expect(docker.mcpServers.analyzr.command).toBe('docker');
    expect(docker.mcpServers.analyzr.args).toEqual([
      'exec',
      '-i',
      '-e',
      'ANALYZR_TOKEN',
      'analyzr-server-1',
      'analyzr',
      'mcp',
    ]);
    expect(docker.mcpServers.analyzr.env).toEqual({ ANALYZR_TOKEN: 'analyzr_at_…' });

    // Claude Desktop has no shell PATH: the docker binary can be given absolutely.
    await user.type(screen.getByLabelText('Docker'), '/usr/local/bin/docker');
    const absolute = JSON.parse(screen.getByTestId('code-block').textContent) as {
      mcpServers: { analyzr: { command: string } };
    };
    expect(absolute.mcpServers.analyzr.command).toBe('/usr/local/bin/docker');
    expect(localStorage.getItem('analyzr.dockerCommand')).toBe('/usr/local/bin/docker');
    expect(screen.queryByText(/--profile/)).toBeNull();
  }, 30_000);

  it('shows URL and bearer header for other MCP clients', async () => {
    const { user } = setup();
    await user.click(screen.getByRole('tab', { name: 'Andere MCP-Clients' }));
    expect(screen.getByTestId('mcp-url').textContent).toBe('http://127.0.0.1:7400/mcp');
    expect(screen.getByText('Authorization: Bearer analyzr_at_…')).toBeTruthy();
    const config = JSON.parse(screen.getByTestId('code-block').textContent) as {
      mcpServers: { analyzr: { type: string; url: string; headers: Record<string, string> } };
    };
    expect(config.mcpServers.analyzr).toEqual({
      type: 'http',
      url: 'http://127.0.0.1:7400/mcp',
      headers: { Authorization: 'Bearer ${ANALYZR_TOKEN}' },
    });
  });

  it('revokes a token after confirmation', async () => {
    const { calls, user } = setup([agentToken({ id: 'agt_01OLD', name: 'Claude Desktop' })]);
    const table = await screen.findByRole('table', { name: 'Agent-Tokens' });
    await user.click(within(table).getByRole('button', { name: 'Widerrufen' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Token „Claude Desktop“ widerrufen?')).toBeTruthy();
    // Two sentences: what stops at once, what goes and that decisions stay (UX7); the 0.2.0
    // consequences (judged models queued again, expire instead) under „Was passiert genau?“.
    expect(within(dialog).getByText(/Einwände/).textContent).toBe(
      'Clients mit diesem Token verlieren sofort den Zugriff. Seine offenen Vorschläge, Einwände und gemeldeten fehlenden Angaben werden zurückgezogen, Entscheidungen bleiben.',
    );
    const details = within(dialog).getByTestId('revoke-details');
    expect(details.hasAttribute('open')).toBe(false);
    expect(details.textContent).toContain(
      'alle Modelle, deren Paare er beurteilt oder zu denen er fehlende Angaben gemeldet hat',
    );
    expect(details.textContent).toContain('lass den Token stattdessen ablaufen');
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
    await user.click(within(dialog).getByRole('button', { name: 'Widerrufen' }));

    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE')).toBe(true));
    expect(await findToast('Token „Claude Desktop“ widerrufen')).toBeTruthy();
    await waitFor(() =>
      expect(
        within(screen.getByRole('table', { name: 'Agent-Tokens' })).getByText('Widerrufen'),
      ).toBeTruthy(),
    );
  });

  it('reports a failed creation instead of failing silently', async () => {
    stubApi({
      [`GET ${TOKENS_PATH}`]: () => json({ items: [] }),
      [`POST ${TOKENS_PATH}`]: () =>
        json(
          {
            type: 'urn:analyzr:problem:forbidden',
            title: 'Forbidden',
            status: 403,
            code: 'forbidden',
            detail: 'only the owner on an interactive client may create agent tokens',
          },
          403,
        ),
    });
    const user = userEvent.setup();
    renderWithQuery(<ConnectAgent project="demo" origin={ORIGIN} />);
    await user.click(screen.getByRole('button', { name: 'Token erstellen' }));
    // Within the toast: the live region announces the same text a second time.
    const toast = await findToast('Token nicht erstellt');
    expect(toast.textContent).toContain('only the owner on an interactive client');
    expect(screen.queryByTestId('created-secret')).toBeNull();
  });
});

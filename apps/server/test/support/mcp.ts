import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

import type { TestApp } from './app.ts';
import { listen } from './http.ts';

/** A tool's answer: its `structuredContent`, and its text (a problem's JSON when `isError`). */
export interface ToolAnswer {
  isError: boolean;
  data: Record<string, unknown> | undefined;
  text: string;
}

export interface McpCaller {
  call: (name: string, args: Record<string, unknown>) => Promise<ToolAnswer>;
  close: () => Promise<void>;
}

/**
 * The SDK client on the app's `/mcp` over real HTTP, with an agent token's secret. Its tools are
 * listed first, so it checks every `structuredContent` against the tool's output schema.
 */
export async function mcpCaller(t: TestApp, secret: string): Promise<McpCaller> {
  const server = await listen(t.app.fetch);
  const client = new Client({ name: 'analyzr-test', version: '0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${secret}` } },
    }),
  );
  await client.listTools();
  return {
    call: async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      const content = result.content as { type: string; text?: string }[];
      return {
        isError: result.isError === true,
        data: result.structuredContent as Record<string, unknown> | undefined,
        text: content.map((c) => c.text ?? '').join(''),
      };
    },
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

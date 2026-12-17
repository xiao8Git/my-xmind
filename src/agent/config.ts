export type AgentFolder = { command: string; folder: string }
export const configKinds = { json: 'MCP · JSON', codex: 'Codex · TOML', shell: '终端试读' }
export type ConfigKind = keyof typeof configKinds

const shellArg = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'"
// JSON basic strings use the same escapes as TOML for filesystem paths.
// TOML also requires DEL to be escaped.
const quoted = (value: string | string[]) => JSON.stringify(value).replaceAll('\x7f', '\\u007f')

export function agentConfig({ command, folder }: AgentFolder, kind: ConfigKind, write = false) {
  const args = ['mcp', '--folder', folder]
  if (!write) args.push('--read-only')
  switch (kind) {
    case 'json':
      return JSON.stringify({ mcpServers: { zhitu: { command, args } } }, null, 2)
    case 'codex':
      return ['[mcp_servers.zhitu]', 'command = ' + quoted(command), 'args = ' + quoted(args)].join('\n')
    case 'shell':
      if (/^[a-z]:\\/i.test(command)) {
        const ps = (s: string) => "'" + s.replaceAll("'", "''") + "'"
        return '& ' + ps(command) + ' list --folder ' + ps(folder) + ' --read-only'
      }
      return shellArg(command) + ' list --folder ' + shellArg(folder) + ' --read-only'
  }
}

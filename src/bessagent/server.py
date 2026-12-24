"""MCP server: gives the tools to Claude Desktop, Claude Code or any MCP client."""
from mcp.server.mcpserver import MCPServer

from .tools import ALL, INSTRUCTIONS

server = MCPServer("ercot-bess-agent", instructions=INSTRUCTIONS)
for tool in ALL:
    server.tool()(tool)


def main() -> None:
    server.run()


if __name__ == "__main__":
    main()

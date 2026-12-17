# sapp-mcp-hub

MCP hub between SAPP Copilot (LibreChat) and the apps of SAPP's departments.

Each department app is exposed as a connector at its own path, `/mcp/<connector>`, with MCP tools and, where the client
supports it, MCP App cards. The hub handles user identity, the MCP protocol, the app cards, audit logging and load limits.
Business rules and permissions stay in each department's app.

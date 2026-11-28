# Antigravity Agents - Find My Item

## Subagents Available

### research
- Role: Codebase Researcher
- Purpose: Explore codebase, search web, read files
- Tools: read_file, run_command, search_web, invoke_subagent
- Use when: Need broad survey or many file reads

### self
- Role: Inherits full AGY configuration
- Purpose: Run tasks in separate context with same capabilities
- Tools: All tools available

### image-generator
- Role: Generates/edits images
- Purpose: Create diagrams, widgets, visual content

## Development Guidelines

### Subagent Workflow
1. For complex research: Use `research` subagent
2. For code implementation: Use `self` subagent with branch workspace
3. For communication: Use `send_message` tool
4. Never poll - wait for subagent messages

### File Ownership
- `src/components/` - Shared UI components
- `src/services/` - Database operations
- `src/hooks/` - Custom hooks
- `src/contexts/` - React contexts
- `docs/` - Documentation
- `supabase/` - Database schema and seeds

### MCP Tools
- github-mcp-server tools available for repository operations
- search_code, search_issues, create_pull_request, etc.

## Quick Start
1. Run `npm run dev` to start development server
2. Configure `.env` with Supabase credentials
3. Apply `supabase/schema.sql` to your Supabase project
4. Use `npm run build` for production build
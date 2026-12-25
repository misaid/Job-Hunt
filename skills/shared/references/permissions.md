# Permissions

Skills read and write the data folder and drive the user's own Chrome. To stop the prompts for those, add this to `~/.claude/settings.json`:

```json
{
  "permissions": {
    "allow": [
      "Read(~/.claude/skills/**)",
      "Read(~/.jobhunt/**)",
      "Write(~/.jobhunt/**)",
      "Edit(~/.jobhunt/**)",
      "mcp__claude-in-chrome__*"
    ]
  }
}
```

The `setup` skill needs only the three `~/.jobhunt/**` entries. If `JOBHUNT_DIR` points elsewhere, use that folder in place of `~/.jobhunt`.

# Errand runner brief

```text
Operation: <what the root needs gathered, one sentence>
Commands to run (read-only): <the shell commands for this errand>
Where: <local repo paths or URLs to start from; no SSH>
Return format: <e.g. one line per repo, counts, table>
Return: commands run, then the distilled output only: per item the result with its evidence pointer (file:line, command-output excerpt, or URL), "not-found" where nothing matched, and nothing else. No raw dumps, no conclusions or recommendations beyond what the output shows.
```

- Run only the briefed commands, one per shell call. If a command fails, report it; do not substitute other commands.
- Verify: `Verify only this claim from your last report: <claim>. Return confirmed, corrected (with evidence), or not-found.`

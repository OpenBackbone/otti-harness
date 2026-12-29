# Git diff fixtures

Captured from a throwaway local git repository using git 2.x with synthetic
content, running the same commands as `src/task/git.ts`:

- `name-status.txt`: `git diff --name-status --find-renames HEAD~1 HEAD`
- `numstat.txt`: `git diff --numstat --find-renames HEAD~1 HEAD`
- `unified-zero.diff`: `git diff --unified=0 HEAD~1 HEAD`
- `skip-marker.diff`: `git diff --unified=0 HEAD~1 HEAD` after adding skip/ignore comments in `sample.ts`
- `quoted-path.diff`: `git diff --unified=0 HEAD~1 HEAD` after adding a file named `héllo.txt`
- `quoted-name-status.txt` / `quoted-numstat.txt`: the same `git diff` commands
  after renaming `old.txt` to `nêw.txt`, adding `requirementsé.txt` and
  `ta\tb.txt`, and deleting `removed.txt`
- `mixed-quoted-name-status.txt` / `mixed-quoted-numstat.txt`: the same commands
  after renaming `tab\told.txt` to `tab-new.txt`, `a"old.txt` to `a"new.txt`,
  and `dir é/old.txt` to `dir é/nêw.txt`

The repository had one initial commit and one change commit with an added file, a
modified text file, a modified binary file, a rename, and a deleted file.

# Git diff fixtures

Captured from a throwaway local git repository using git 2.x with synthetic
content, running the same commands as `src/task/git.ts`:

- `name-status.txt`: `git diff --name-status --find-renames HEAD~1 HEAD`
- `numstat.txt`: `git diff --numstat --find-renames HEAD~1 HEAD`
- `unified-zero.diff`: `git diff --unified=0 HEAD~1 HEAD`
- `skip-marker.diff`: `git diff --unified=0 HEAD~1 HEAD` after adding skip/ignore comments in `sample.ts`
- `quoted-path.diff`: `git diff --unified=0 HEAD~1 HEAD` after adding a file named `héllo.txt`

The repository had one initial commit and one change commit with an added file, a
modified text file, a modified binary file, a rename, and a deleted file.

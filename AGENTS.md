# StudySnap development workflow

After completing and successfully testing a feature, UI change, or bug fix,
automatically commit and push it to the private GitHub repository
`ankit-088/StudySnap` without asking for confirmation each time.
Follow any explicit request to hold off on a commit or push.

- Run checks relevant to the change. For UI work, verify the affected view
  and interactions. If work is incomplete or tests fail or cannot run,
  leave the changes local and explain what remains.
- Review the diff and stage only the intended changes. Exclude unrelated
  edits, credentials, personal conversations, and revision exports.
- Use a meaningful commit message describing the change. Push the current
  branch to `origin` after confirming it points to the repository above.
  Never force-push or overwrite other work.
- Verify the remote branch includes the commit. Report the checks performed,
  commit hash, and push status. If blocked, preserve local work and explain why.

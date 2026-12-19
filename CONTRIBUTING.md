# Contributing

## Local setup

```powershell
npm install
```

Run the development server with:

```powershell
npm run dev
```

## Before opening a pull request

Run all repository checks:

```powershell
npm run typecheck
npm test
npm run build
```

Keep changes focused. Put shared business rules in `src/shared/` or the
service layer instead of duplicating them in a transport adapter or React
component. Do not commit `.env`, database files, personal notes, or journals.

## Commit guidance

Use a short imperative subject and describe the behavior change in the body
when the change is not obvious. Include tests for new conflict, recurrence,
parsing, or persistence behavior.
